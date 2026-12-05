/**
 * Attio-specific upstream OAuth sign-in and consent application adapter.
 *
 * Generic OAuth 2.1 endpoints (discovery, DCR, token exchange, refresh,
 * revocation, and bearer validation) are owned by
 * `@cloudflare/workers-oauth-provider`. This module owns only Attio upstream
 * authorization, Attio token exchange/refresh, redirect URI policy, and the
 * per-client consent page.
 */

import {
  AuthorizationError,
  CimdFetchError,
  OAuthError,
  authorizationErrorRedirect,
  type ConsentDescription,
  type OAuthHelpers,
} from '@cloudflare/workers-oauth-provider';
import type { Env } from './env.js';

export const ATTIO_OAUTH_SCOPES = [
  'record_permission:read',
  'record_permission:read_write',
  'user_management:read',
  'object:read',
] as const;

export const KNOWN_MCP_CLIENT_HOSTS: readonly string[] = [
  'claude.ai',
  'www.claude.ai',
  'chatgpt.com',
  'chat.openai.com',
];

export interface AttioAuthProps {
  attioAccessToken: string;
  attioRefreshToken?: string;
  attioTokenType?: string;
  legacySession?: boolean;
}

interface UpstreamPkceState {
  codeVerifier: string;
}

export function normalizeUrl(url: string): string {
  return url.replace(/\/+$/, '');
}

export function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function base64UrlEncode(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=/g, '');
}

async function createPkcePair(): Promise<{
  codeVerifier: string;
  codeChallenge: string;
}> {
  const randomBytes = crypto.getRandomValues(new Uint8Array(32));
  const codeVerifier = base64UrlEncode(randomBytes);
  const digest = await crypto.subtle.digest(
    'SHA-256',
    new TextEncoder().encode(codeVerifier)
  );
  const codeChallenge = base64UrlEncode(new Uint8Array(digest));
  return { codeVerifier, codeChallenge };
}

/**
 * Validate redirect_uri against the Attio MCP Worker allowlist to prevent open
 * redirects. Pre-approves known MCP clients (Claude.ai, ChatGPT), loopback
 * development callbacks, and explicitly configured `ALLOWED_REDIRECT_URIS`.
 */
export function isAllowedRedirectUri(
  uri: string,
  allowedRedirectUris: string | undefined,
  canonicalBaseUrl: string
): boolean {
  const baseUrl = normalizeUrl(canonicalBaseUrl);
  if (uri === `${baseUrl}/oauth/callback`) {
    return true;
  }

  try {
    const parsed = new URL(uri);
    const { protocol, hostname, pathname } = parsed;

    if (
      protocol === 'https:' &&
      KNOWN_MCP_CLIENT_HOSTS.includes(hostname.toLowerCase())
    ) {
      return true;
    }

    if (
      (protocol === 'http:' || protocol === 'https:') &&
      (hostname === 'localhost' ||
        hostname === '127.0.0.1' ||
        hostname === '[::1]')
    ) {
      return true;
    }

    if (allowedRedirectUris) {
      const allowed = allowedRedirectUris.split(',').map((u) => u.trim());
      for (const entry of allowed) {
        if (!entry) continue;
        try {
          const allowedParsed = new URL(entry);
          if (
            protocol === allowedParsed.protocol &&
            hostname === allowedParsed.hostname &&
            pathname.startsWith(allowedParsed.pathname || '/')
          ) {
            return true;
          }
        } catch {
          if (protocol === 'https:' && hostname === entry) {
            return true;
          }
        }
      }
    }
  } catch {
    return false;
  }

  return false;
}

function renderHtmlError(
  title: string,
  message: string,
  status: number,
  extraHeaders?: Headers
): Response {
  const headers = new Headers(extraHeaders);
  headers.set('Content-Type', 'text/html; charset=utf-8');
  headers.set('Cache-Control', 'no-store');
  headers.set('X-Frame-Options', 'DENY');
  headers.set('Content-Security-Policy', "frame-ancestors 'none'");
  return new Response(
    `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8">
    <title>${escapeHtml(title)}</title>
  </head>
  <body style="font-family: system-ui, sans-serif; max-width: 560px; margin: 48px auto; padding: 20px;">
    <h1>${escapeHtml(title)}</h1>
    <p>${escapeHtml(message)}</p>
  </body>
</html>`,
    { status, headers }
  );
}

function renderConsentPage(
  details: ConsentDescription,
  handle: string,
  scopes: readonly string[]
): string {
  const clientName = escapeHtml(details.clientName);
  const provenance = details.clientDomain
    ? `Published by <strong>${escapeHtml(details.clientDomain)}</strong>.`
    : 'This client registered dynamically; verify you recognize it before continuing.';
  const loopbackWarning = details.redirectIsLoopback
    ? '<p role="alert"><strong>Warning:</strong> Access will be sent to a local application on your computer. Continue only if you initiated this sign-in.</p>'
    : '';
  const scopeInputs = scopes
    .map(
      (scope) =>
        `<label style="display: block; margin: 6px 0;"><input type="checkbox" name="scope" value="${escapeHtml(scope)}" checked> <code>${escapeHtml(scope)}</code></label>`
    )
    .join('\n');

  return `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8">
    <title>Authorize ${clientName} — Attio MCP</title>
  </head>
  <body style="font-family: system-ui, sans-serif; max-width: 560px; margin: 48px auto; padding: 20px;">
    <h1>Allow ${clientName} to access Attio?</h1>
    <p>${provenance}</p>
    <p>Authorization will redirect to <strong>${escapeHtml(details.redirectHost)}</strong>.</p>
    ${loopbackWarning}
    <form method="post" action="/oauth/authorize">
      <input type="hidden" name="handle" value="${escapeHtml(handle)}">
      <fieldset style="border: 1px solid #d0d7de; border-radius: 6px; padding: 12px 16px; margin: 16px 0;">
        <legend>Requested Attio permissions</legend>
        ${scopeInputs}
      </fieldset>
      <div style="display: flex; gap: 12px;">
        <button type="submit" name="decision" value="approve">Allow</button>
        <button type="submit" name="decision" value="deny">Deny</button>
      </div>
    </form>
  </body>
</html>`;
}

function resolveDisplayScopes(requestedScopes: readonly string[]): string[] {
  const supported = new Set<string>(ATTIO_OAUTH_SCOPES);
  const filtered = requestedScopes.filter((scope) => supported.has(scope));
  return filtered.length > 0 ? filtered : [...ATTIO_OAUTH_SCOPES];
}

function handleAuthAdapterError(error: unknown): Response {
  if (error instanceof AuthorizationError) {
    if (error.redirectTo) {
      return Response.redirect(error.redirectTo, 302);
    }
    return renderHtmlError('Authorization Error', error.description, 400);
  }
  if (error instanceof CimdFetchError) {
    return renderHtmlError(
      'Client Verification Failed',
      'Unable to verify client metadata document.',
      400
    );
  }
  throw error;
}

/**
 * GET /oauth/authorize: validate the OAuth 2.1 request via `OAUTH_PROVIDER`,
 * enforce redirect URI policy, bind a single-use consent transaction cookie,
 * and render the Attio consent page.
 */
export async function handleAuthorizeGet(
  request: Request,
  env: Env,
  oauth: OAuthHelpers,
  canonicalBaseUrl: string
): Promise<Response> {
  try {
    const authRequest = await oauth.parseAuthRequest(request);
    if (
      !isAllowedRedirectUri(
        authRequest.redirectUri,
        env.ALLOWED_REDIRECT_URIS,
        canonicalBaseUrl
      )
    ) {
      return renderHtmlError(
        'Invalid Redirect URI',
        'redirect_uri is not in the allowlist.',
        400
      );
    }

    const details = await oauth.describeConsent(authRequest);
    const consent = await oauth.beginConsent(authRequest);
    const displayScopes = resolveDisplayScopes(details.scope);
    const headers = new Headers(consent.headers);
    headers.set('Content-Type', 'text/html; charset=utf-8');

    return new Response(
      renderConsentPage(details, consent.handle, displayScopes),
      {
        status: 200,
        headers,
      }
    );
  } catch (error) {
    return handleAuthAdapterError(error);
  }
}

/**
 * POST /oauth/authorize: consume the browser-bound consent decision.
 * - Deny redirects back to the client with `error=access_denied`, `state`, and `iss`.
 * - Approve creates a browser-bound upstream state and redirects to Attio OAuth.
 */
export async function handleAuthorizePost(
  request: Request,
  env: Env,
  oauth: OAuthHelpers,
  canonicalBaseUrl: string
): Promise<Response> {
  try {
    const form = await request.formData();
    const handle = String(form.get('handle') ?? '');
    const decision = String(form.get('decision') ?? '');

    if (!handle) {
      return renderHtmlError(
        'Invalid Consent Request',
        'Missing consent handle.',
        400
      );
    }

    if (decision !== 'approve') {
      const denied = await oauth.denyConsent(request, handle);
      return new Response(null, { status: 302, headers: denied.headers });
    }

    const submittedScopes = form
      .getAll('scope')
      .map(String)
      .filter((scope) => scope.length > 0);
    const approvedScopes =
      submittedScopes.length > 0 ? submittedScopes : [...ATTIO_OAUTH_SCOPES];

    const approved = await oauth.approveConsent(request, handle, {
      scope: approvedScopes,
    });

    if (!env.ATTIO_CLIENT_ID || !env.ATTIO_CLIENT_SECRET) {
      return renderHtmlError(
        'Configuration Error',
        'Upstream Attio OAuth credentials are not configured.',
        500,
        approved.headers
      );
    }

    const { codeVerifier, codeChallenge } = await createPkcePair();
    const { state, headers } = await oauth.beginUpstream(approved.request, {
      data: { codeVerifier } satisfies UpstreamPkceState,
      headers: approved.headers,
    });

    const baseUrl = normalizeUrl(canonicalBaseUrl);
    const attioAuthUrl = new URL('https://app.attio.com/authorize');
    attioAuthUrl.searchParams.set('client_id', env.ATTIO_CLIENT_ID);
    attioAuthUrl.searchParams.set('redirect_uri', `${baseUrl}/oauth/callback`);
    attioAuthUrl.searchParams.set('response_type', 'code');
    attioAuthUrl.searchParams.set('scope', approved.request.scope.join(' '));
    attioAuthUrl.searchParams.set('state', state);
    attioAuthUrl.searchParams.set('code_challenge', codeChallenge);
    attioAuthUrl.searchParams.set('code_challenge_method', 'S256');

    headers.set('Location', attioAuthUrl.toString());
    return new Response(null, { status: 302, headers });
  } catch (error) {
    return handleAuthAdapterError(error);
  }
}

/**
 * GET /oauth/callback: verify the browser-bound upstream state, exchange the
 * Attio authorization code for upstream tokens, encrypt them into provider
 * `props` via `completeAuthorization()`, and redirect back to the MCP client.
 */
export async function handleUpstreamCallback(
  request: Request,
  env: Env,
  oauth: OAuthHelpers,
  canonicalBaseUrl: string
): Promise<Response> {
  try {
    const url = new URL(request.url);
    const {
      request: original,
      data,
      headers,
    } = await oauth.finishUpstream<UpstreamPkceState>(request);

    const upstreamError = url.searchParams.get('error');
    if (upstreamError) {
      headers.set(
        'Location',
        authorizationErrorRedirect(
          original,
          'access_denied',
          'Upstream Attio authorization was denied'
        )
      );
      return new Response(null, { status: 302, headers });
    }

    const code = url.searchParams.get('code');
    if (!code) {
      headers.set(
        'Location',
        authorizationErrorRedirect(
          original,
          'server_error',
          'Missing upstream authorization code'
        )
      );
      return new Response(null, { status: 302, headers });
    }

    const baseUrl = normalizeUrl(canonicalBaseUrl);
    const tokenParams = new URLSearchParams({
      grant_type: 'authorization_code',
      client_id: env.ATTIO_CLIENT_ID,
      client_secret: env.ATTIO_CLIENT_SECRET,
      code,
      redirect_uri: `${baseUrl}/oauth/callback`,
    });
    if (data?.codeVerifier) {
      tokenParams.set('code_verifier', data.codeVerifier);
    }

    const tokenResponse = await fetch('https://app.attio.com/oauth/token', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body: tokenParams.toString(),
    });

    if (!tokenResponse.ok) {
      // Log status only — never log response body or OAuth credentials.
      console.error(
        '[Attio OAuth] Upstream token exchange failed with HTTP status:',
        tokenResponse.status
      );
      return renderHtmlError(
        'Token Exchange Failed',
        'Unable to exchange upstream authorization code for Attio tokens.',
        502,
        headers
      );
    }

    const tokens = (await tokenResponse.json()) as {
      access_token?: string;
      refresh_token?: string;
      token_type?: string;
    };

    if (
      typeof tokens.access_token !== 'string' ||
      tokens.access_token.length === 0
    ) {
      console.error(
        '[Attio OAuth] Upstream token response missing access_token'
      );
      return renderHtmlError(
        'Token Exchange Failed',
        'Upstream authorization response was incomplete.',
        502,
        headers
      );
    }

    const grantedScope =
      original.scope.length > 0 ? original.scope : [...ATTIO_OAUTH_SCOPES];
    const props: AttioAuthProps = {
      attioAccessToken: tokens.access_token,
      ...(tokens.refresh_token
        ? { attioRefreshToken: tokens.refresh_token }
        : {}),
      attioTokenType: tokens.token_type || 'Bearer',
    };

    const { redirectTo } = await oauth.completeAuthorization({
      request: original,
      userId: `attio_${crypto.randomUUID()}`,
      metadata: { provider: 'attio' },
      scope: grantedScope,
      props,
    });

    headers.set('Location', redirectTo);
    return new Response(null, { status: 302, headers });
  } catch (error) {
    return handleAuthAdapterError(error);
  }
}

/**
 * Refresh an upstream Attio token during a `refresh_token` grant exchange.
 * Throws `OAuthError('invalid_grant')` when Attio revokes the grant, or
 * `OAuthError('temporarily_unavailable')` on transient upstream errors.
 */
export async function refreshAttioToken(
  refreshToken: string,
  env: Env
): Promise<{
  accessToken: string;
  refreshToken?: string;
  tokenType?: string;
}> {
  let response: Response;
  try {
    response = await fetch('https://app.attio.com/oauth/token', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body: new URLSearchParams({
        grant_type: 'refresh_token',
        client_id: env.ATTIO_CLIENT_ID,
        client_secret: env.ATTIO_CLIENT_SECRET,
        refresh_token: refreshToken,
      }).toString(),
    });
  } catch {
    throw new OAuthError('temporarily_unavailable', {
      description: 'Upstream Attio token endpoint unreachable',
      statusCode: 503,
    });
  }

  if (response.status === 400 || response.status === 401) {
    console.warn(
      '[Attio OAuth] Upstream refresh rejected with HTTP status:',
      response.status
    );
    throw new OAuthError('invalid_grant', {
      description: 'Upstream Attio authorization is no longer valid',
      statusCode: 400,
    });
  }

  if (!response.ok) {
    console.warn(
      '[Attio OAuth] Upstream refresh transiently failed with HTTP status:',
      response.status
    );
    throw new OAuthError('temporarily_unavailable', {
      description: 'Upstream Attio token refresh temporarily unavailable',
      statusCode: 503,
    });
  }

  const data = (await response.json()) as {
    access_token?: string;
    refresh_token?: string;
    token_type?: string;
  };
  if (typeof data.access_token !== 'string' || data.access_token.length === 0) {
    throw new OAuthError('temporarily_unavailable', {
      description: 'Upstream Attio refresh response was incomplete',
      statusCode: 503,
    });
  }

  return {
    accessToken: data.access_token,
    refreshToken: data.refresh_token,
    tokenType: data.token_type,
  };
}
