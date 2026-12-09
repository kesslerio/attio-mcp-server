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

export function parseStrictRedirectAllowlist(
  value: string | undefined
): boolean {
  if (!value) return false;
  const normalized = value.trim().toLowerCase();
  return normalized === 'true' || normalized === '1';
}

/**
 * Validate redirect_uri against the Attio MCP Worker allowlist to prevent open
 * redirects. By default pre-approves known MCP clients (Claude.ai, ChatGPT),
 * loopback development callbacks, and explicitly configured
 * `ALLOWED_REDIRECT_URIS`. When `strictAllowlist` is true, built-in hosts and
 * loopback callbacks are disabled and only exact `ALLOWED_REDIRECT_URIS` URLs
 * (or trailing-slash path prefixes) plus the Worker's own `/oauth/callback`
 * are accepted.
 */
export function isAllowedRedirectUri(
  uri: string,
  allowedRedirectUris: string | undefined,
  canonicalBaseUrl: string,
  strictAllowlist = false
): boolean {
  const baseUrl = normalizeUrl(canonicalBaseUrl);
  if (uri === `${baseUrl}/oauth/callback`) {
    return true;
  }

  try {
    const parsed = new URL(uri);
    const { protocol, hostname, pathname } = parsed;

    if (!strictAllowlist) {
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
    }

    if (allowedRedirectUris) {
      const allowed = allowedRedirectUris.split(',').map((u) => u.trim());
      for (const entry of allowed) {
        if (!entry) continue;
        try {
          const allowedParsed = new URL(entry);
          if (
            protocol !== allowedParsed.protocol ||
            hostname.toLowerCase() !== allowedParsed.hostname.toLowerCase() ||
            parsed.port !== allowedParsed.port
          ) {
            continue;
          }
          if (strictAllowlist) {
            const allowedPath = allowedParsed.pathname || '/';
            if (allowedPath.endsWith('/')) {
              if (pathname.startsWith(allowedPath)) {
                return true;
              }
            } else if (pathname === allowedPath) {
              return true;
            }
          } else if (pathname.startsWith(allowedParsed.pathname || '/')) {
            return true;
          }
        } catch {
          if (
            !strictAllowlist &&
            protocol === 'https:' &&
            hostname.toLowerCase() === entry.toLowerCase()
          ) {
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
    <meta name="viewport" content="width=device-width, initial-scale=1">
    <title>${escapeHtml(title)}</title>
    <style>
      :root { color-scheme: light dark; }
      body { font-family: system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif; margin: 0; padding: 24px 16px; background: #f8fafc; color: #0f172a; }
      .card { max-width: 520px; margin: 32px auto; padding: 24px; background: #ffffff; border: 1px solid #e2e8f0; border-radius: 12px; box-shadow: 0 1px 3px rgba(15, 23, 42, 0.06); overflow-wrap: anywhere; }
      h1 { font-size: 1.25rem; margin: 0 0 12px; }
      p { margin: 0; line-height: 1.5; color: #475569; }
      @media (prefers-color-scheme: dark) {
        body { background: #0b1120; color: #f8fafc; }
        .card { background: #111827; border-color: #1f2937; }
        p { color: #cbd5e1; }
      }
    </style>
  </head>
  <body>
    <main class="card">
      <h1>${escapeHtml(title)}</h1>
      <p>${escapeHtml(message)}</p>
    </main>
  </body>
</html>`,
    { status, headers }
  );
}

export function renderConsentPage(
  details: ConsentDescription,
  handle: string,
  scopes: readonly string[]
): string {
  const clientName = escapeHtml(details.clientName);
  const provenance = details.clientDomain
    ? `Published by <strong>${escapeHtml(details.clientDomain)}</strong>.`
    : 'This client registered dynamically; verify you recognize it before continuing.';
  const loopbackWarning = details.redirectIsLoopback
    ? '<p class="alert" role="alert"><strong>Warning:</strong> Access will be sent to a local application on your computer. Continue only if you initiated this sign-in.</p>'
    : '';
  const scopeInputs = scopes
    .map(
      (scope) =>
        `<label class="scope-row"><input type="checkbox" name="scope" value="${escapeHtml(scope)}" checked> <code>${escapeHtml(scope)}</code></label>`
    )
    .join('\n');

  return `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8">
    <meta name="viewport" content="width=device-width, initial-scale=1">
    <title>Authorize ${clientName} — Attio MCP</title>
    <style>
      :root { color-scheme: light dark; }
      * { box-sizing: border-box; }
      body { font-family: system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif; margin: 0; padding: 24px 16px; background: #f8fafc; color: #0f172a; line-height: 1.5; }
      .card { max-width: 540px; margin: 24px auto; padding: 24px; background: #ffffff; border: 1px solid #e2e8f0; border-radius: 12px; box-shadow: 0 2px 8px rgba(15, 23, 42, 0.06); overflow-wrap: anywhere; }
      h1 { font-size: 1.35rem; line-height: 1.3; margin: 0 0 12px; }
      p { margin: 0 0 12px; color: #334155; }
      .alert { padding: 12px 14px; border-radius: 8px; background: #fef3c7; border: 1px solid #f59e0b; color: #78350f; }
      fieldset { border: 1px solid #cbd5e1; border-radius: 8px; padding: 12px 16px; margin: 16px 0 20px; }
      legend { font-weight: 600; font-size: 0.9rem; padding: 0 6px; }
      .scope-row { display: flex; align-items: center; gap: 10px; min-height: 36px; padding: 4px 0; cursor: pointer; }
      .scope-row input[type="checkbox"] { width: 18px; height: 18px; flex: 0 0 auto; }
      code { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 0.875rem; word-break: break-word; }
      .actions { display: flex; flex-wrap: wrap; gap: 12px; }
      button { min-height: 44px; padding: 10px 20px; border-radius: 8px; font-size: 0.95rem; font-weight: 600; cursor: pointer; flex: 1 1 140px; border: 1px solid transparent; }
      button[value="approve"] { background: #1d4ed8; color: #ffffff; }
      button[value="approve"]:hover { background: #1e40af; }
      button[value="deny"] { background: #f1f5f9; color: #0f172a; border-color: #cbd5e1; }
      button[value="deny"]:hover { background: #e2e8f0; }
      @media (prefers-color-scheme: dark) {
        body { background: #0b1120; color: #f8fafc; }
        .card { background: #111827; border-color: #1f2937; }
        p { color: #cbd5e1; }
        fieldset { border-color: #334155; }
        .alert { background: #451a03; border-color: #d97706; color: #fef3c7; }
        button[value="deny"] { background: #1f2937; color: #f8fafc; border-color: #374151; }
      }
    </style>
  </head>
  <body>
    <main class="card">
      <h1>Allow ${clientName} to access Attio?</h1>
      <p>${provenance}</p>
      <p>Authorization will redirect to <strong>${escapeHtml(details.redirectHost)}</strong>.</p>
      ${loopbackWarning}
      <form method="post" action="/oauth/authorize">
        <input type="hidden" name="handle" value="${escapeHtml(handle)}">
        <fieldset>
          <legend>Requested Attio permissions</legend>
          ${scopeInputs}
        </fieldset>
        <div class="actions">
          <button type="submit" name="decision" value="approve">Allow</button>
          <button type="submit" name="decision" value="deny">Deny</button>
        </div>
      </form>
    </main>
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
        canonicalBaseUrl,
        parseStrictRedirectAllowlist(env.STRICT_REDIRECT_ALLOWLIST)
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
