/**
 * Offline workerd parity suite for the consolidated Cloudflare Worker OAuth
 * provider (`@cloudflare/workers-oauth-provider`) and Attio upstream/consent
 * application adapters.
 *
 * Exercises the real bundled Worker over built `dist/` in Miniflare/workerd,
 * with only upstream Attio HTTP calls synthetic.
 */
import { createHash, randomBytes, webcrypto } from 'node:crypto';
import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Miniflare } from 'miniflare';
import { CompanyMockFactory } from '@test/utils/mock-factories/CompanyMockFactory.js';
import {
  createWorkerHarness,
  postRpc,
  type WorkerHarness,
} from './worker-harness.js';

const company = CompanyMockFactory.create({ name: 'OAuth Parity Corp' });
const attioClientId = 'attio-client-id-fixture';
const attioClientSecret = 'attio-super-secret-do-not-log';
const upstreamErrorSecret = 'upstream-secret-body-must-not-leak';

function base64Url(buffer: Buffer): string {
  return buffer
    .toString('base64')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=/g, '');
}

function createPkce(): { verifier: string; challenge: string } {
  const verifier = base64Url(randomBytes(32));
  const challenge = base64Url(createHash('sha256').update(verifier).digest());
  return { verifier, challenge };
}

function extractCookies(response: Response): string {
  const raw =
    typeof response.headers.getSetCookie === 'function'
      ? response.headers.getSetCookie()
      : [response.headers.get('set-cookie')].filter(Boolean);
  return raw
    .map((entry) => entry!.split(';')[0])
    .filter((pair) => !pair.endsWith('='))
    .join('; ');
}

function extractInputValue(html: string, name: string): string {
  const match = html.match(
    new RegExp(`name="${name}"[^>]*value="([^"]+)"`, 'i')
  );
  if (!match) {
    throw new Error(`Expected hidden input "${name}" in HTML`);
  }
  return match[1];
}

describe('Cloudflare Worker consolidated OAuth provider parity (#1319)', () => {
  let harness: WorkerHarness;

  beforeAll(async () => {
    harness = await createWorkerHarness();
  }, 150_000);

  afterAll(async () => {
    await harness?.dispose();
  });

  it('retains a single generic OAuth endpoint owner and deletes retired hand-rolled handlers', async () => {
    const workerDir = resolve('examples/cloudflare-mcp-server');
    expect(existsSync(resolve(workerDir, 'src/oauth-handlers.ts'))).toBe(false);
    expect(existsSync(resolve(workerDir, 'src/oauth-utils.ts'))).toBe(false);
    expect(existsSync(resolve(workerDir, 'src/token-storage.ts'))).toBe(false);

    expect(existsSync(resolve(workerDir, 'src/attio-oauth-adapter.ts'))).toBe(
      true
    );
    expect(existsSync(resolve(workerDir, 'src/legacy-session-compat.ts'))).toBe(
      true
    );

    const workerSource = await readFile(
      resolve(workerDir, 'worker.ts'),
      'utf8'
    );
    expect(workerSource).toContain("from '@cloudflare/workers-oauth-provider'");
    expect(workerSource).toContain('new OAuthProvider');

    // Legacy compatibility adapter must never export write/mint helpers.
    const compatSource = await readFile(
      resolve(workerDir, 'src/legacy-session-compat.ts'),
      'utf8'
    );
    expect(compatSource).not.toMatch(/\b(put|storeToken|mintSession)\b/);
  });

  it('serves RFC 8414 discovery, RFC 9728 protected resource metadata, HEAD /, and health', async () => {
    const worker = await harness.start({
      banner: "process.env.LOG_LEVEL = 'error';",
      bindings: {
        ATTIO_CLIENT_ID: attioClientId,
        ATTIO_CLIENT_SECRET: attioClientSecret,
      },
      sessions: {},
      outboundService: () => new Response('unexpected', { status: 500 }),
    });
    const baseUrl = (await worker.ready).toString().replace(/\/+$/, '');

    const asMetaRes = await fetch(
      `${baseUrl}/.well-known/oauth-authorization-server`
    );
    expect(asMetaRes.status).toBe(200);
    const asMeta = (await asMetaRes.json()) as Record<string, unknown>;
    expect(asMeta).toMatchObject({
      issuer: baseUrl,
      authorization_endpoint: `${baseUrl}/oauth/authorize`,
      token_endpoint: `${baseUrl}/oauth/token`,
      registration_endpoint: `${baseUrl}/oauth/register`,
      client_id_metadata_document_supported: true,
      response_types_supported: ['code'],
      code_challenge_methods_supported: ['S256'],
      authorization_response_iss_parameter_supported: true,
    });
    expect(asMeta.scopes_supported).toEqual([
      'record_permission:read',
      'record_permission:read_write',
      'user_management:read',
      'object:read',
    ]);

    const prMetaRes = await fetch(
      `${baseUrl}/.well-known/oauth-protected-resource`
    );
    expect(prMetaRes.status).toBe(200);
    const prMeta = (await prMetaRes.json()) as Record<string, unknown>;
    expect(prMeta).toMatchObject({
      resource: baseUrl,
      authorization_servers: [baseUrl],
      bearer_methods_supported: ['header'],
    });

    const headRes = await fetch(`${baseUrl}/`, { method: 'HEAD' });
    expect(headRes.status).toBe(200);
    expect(headRes.headers.get('mcp-protocol-version')).toMatch(
      /^\d{4}-\d{2}-\d{2}$/
    );

    const healthRes = await fetch(`${baseUrl}/health`);
    expect(healthRes.status).toBe(200);
    const health = (await healthRes.json()) as Record<string, unknown>;
    expect(health).toMatchObject({
      status: 'healthy',
      has_client_id: true,
      has_client_secret: true,
      has_oauth_kv: true,
    });
  });

  it('completes DCR, Attio consent, PKCE token exchange, encrypted KV storage, MCP calls, and refresh lifecycle', async () => {
    const initialAttioToken = 'attio-access-token-initial-secret-991';
    const initialAttioRefresh = 'attio-refresh-token-initial-secret-992';
    const refreshedAttioToken = 'attio-access-token-refreshed-secret-993';
    const refreshedAttioRefresh = 'attio-refresh-token-refreshed-secret-994';

    let refreshMode: 'ok' | 'transient-503' | 'revoked-401' = 'ok';
    const seenApiAuthorizations: string[] = [];

    const worker = await harness.start({
      banner: "process.env.LOG_LEVEL = 'error';",
      bindings: {
        ATTIO_CLIENT_ID: attioClientId,
        ATTIO_CLIENT_SECRET: attioClientSecret,
      },
      sessions: {},
      outboundService: async (request) => {
        const url = new URL(request.url);

        if (
          url.hostname === 'app.attio.com' &&
          url.pathname === '/oauth/token'
        ) {
          const body = new URLSearchParams(await request.text());
          expect(body.get('client_id')).toBe(attioClientId);
          expect(body.get('client_secret')).toBe(attioClientSecret);

          if (body.get('grant_type') === 'authorization_code') {
            expect(body.get('code')).toBe('attio-upstream-code-123');
            expect(body.get('code_verifier')).toBeTruthy();
            return Response.json({
              access_token: initialAttioToken,
              refresh_token: initialAttioRefresh,
              token_type: 'Bearer',
              expires_in: 3600,
            });
          }

          if (body.get('grant_type') === 'refresh_token') {
            if (refreshMode === 'transient-503') {
              return new Response(upstreamErrorSecret, { status: 503 });
            }
            if (refreshMode === 'revoked-401') {
              return Response.json(
                { error: 'invalid_grant', detail: upstreamErrorSecret },
                { status: 401 }
              );
            }
            return Response.json({
              access_token: refreshedAttioToken,
              refresh_token: refreshedAttioRefresh,
              token_type: 'Bearer',
              expires_in: 3600,
            });
          }
        }

        if (url.hostname === 'api.attio.com') {
          seenApiAuthorizations.push(
            request.headers.get('Authorization') ?? ''
          );
          if (
            url.pathname ===
            `/v2/objects/companies/records/${company.id.record_id}`
          ) {
            return Response.json({ data: company });
          }
          if (url.pathname.endsWith('/attributes')) {
            return Response.json({ data: [] });
          }
        }

        return new Response('unexpected upstream request', { status: 500 });
      },
    });
    const baseUrl = (await worker.ready).toString().replace(/\/+$/, '');
    const clientRedirectUri = 'http://127.0.0.1:43210/callback';

    // 1. DCR rejects disallowed redirect URIs
    const badDcr = await fetch(`${baseUrl}/oauth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        client_name: 'Untrusted Client',
        redirect_uris: ['https://evil.example/callback'],
        grant_types: ['authorization_code', 'refresh_token'],
        response_types: ['code'],
        token_endpoint_auth_method: 'none',
      }),
    });
    expect(badDcr.status).toBe(400);
    expect((await badDcr.json()) as Record<string, unknown>).toMatchObject({
      error: 'invalid_redirect_uri',
    });

    // 2. DCR accepts allowed redirect URI (and XSS payload in client_name will be escaped on consent)
    const dcrRes = await fetch(`${baseUrl}/oauth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        client_name: 'Claude <script>alert(1)</script>',
        redirect_uris: [clientRedirectUri],
        grant_types: ['authorization_code', 'refresh_token'],
        response_types: ['code'],
        token_endpoint_auth_method: 'none',
      }),
    });
    expect(dcrRes.status).toBe(201);
    const client = (await dcrRes.json()) as { client_id: string };
    expect(client.client_id).toBeTruthy();

    // 3. GET /oauth/authorize returns framed-protected escaped consent page + binding cookie
    const pkce = createPkce();
    const clientState = 'client-state-xyz-123';
    const authorizeUrl = new URL(`${baseUrl}/oauth/authorize`);
    authorizeUrl.searchParams.set('response_type', 'code');
    authorizeUrl.searchParams.set('client_id', client.client_id);
    authorizeUrl.searchParams.set('redirect_uri', clientRedirectUri);
    authorizeUrl.searchParams.set(
      'scope',
      'record_permission:read object:read'
    );
    authorizeUrl.searchParams.set('state', clientState);
    authorizeUrl.searchParams.set('code_challenge', pkce.challenge);
    authorizeUrl.searchParams.set('code_challenge_method', 'S256');
    authorizeUrl.searchParams.set('resource', baseUrl);

    const consentGet = await fetch(authorizeUrl, { redirect: 'manual' });
    expect(consentGet.status).toBe(200);
    expect(consentGet.headers.get('x-frame-options')).toBe('DENY');
    expect(consentGet.headers.get('content-security-policy')).toContain(
      "frame-ancestors 'none'"
    );
    expect(consentGet.headers.get('cache-control')).toContain('no-store');
    const consentHtml = await consentGet.text();
    expect(consentHtml).not.toContain('<script>alert(1)</script>');
    expect(consentHtml).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');
    expect(consentHtml).toContain('127.0.0.1');
    expect(consentHtml).toContain('local application on your computer');
    const consentHandle = extractInputValue(consentHtml, 'handle');
    const consentCookie = extractCookies(consentGet);
    expect(consentCookie).toContain('__Host-oauth-consent-');

    // Forged POST without consent cookie is rejected
    const forgedPost = await fetch(`${baseUrl}/oauth/authorize`, {
      method: 'POST',
      redirect: 'manual',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        handle: consentHandle,
        decision: 'approve',
        scope: 'record_permission:read',
      }).toString(),
    });
    expect(forgedPost.status).toBe(400);

    // 4. POST /oauth/authorize approves consent and redirects to Attio upstream
    const consentPost = await fetch(`${baseUrl}/oauth/authorize`, {
      method: 'POST',
      redirect: 'manual',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
        Cookie: consentCookie,
      },
      body: new URLSearchParams({
        handle: consentHandle,
        decision: 'approve',
        scope: 'record_permission:read',
      }).toString(),
    });
    expect(consentPost.status).toBe(302);
    const upstreamLocation = new URL(consentPost.headers.get('location')!);
    expect(upstreamLocation.origin).toBe('https://app.attio.com');
    expect(upstreamLocation.pathname).toBe('/authorize');
    expect(upstreamLocation.searchParams.get('client_id')).toBe(attioClientId);
    expect(upstreamLocation.searchParams.get('redirect_uri')).toBe(
      `${baseUrl}/oauth/callback`
    );
    expect(upstreamLocation.searchParams.get('code_challenge_method')).toBe(
      'S256'
    );
    const upstreamState = upstreamLocation.searchParams.get('state')!;
    const upstreamCookie = extractCookies(consentPost);
    expect(upstreamCookie).toContain('__Host-oauth-upstream-');

    // Forged callback without upstream cookie is rejected
    const forgedCallback = await fetch(
      `${baseUrl}/oauth/callback?code=attio-upstream-code-123&state=${encodeURIComponent(upstreamState)}`,
      { redirect: 'manual' }
    );
    expect(forgedCallback.status).toBe(400);

    // 5. GET /oauth/callback with cookie exchanges upstream code and redirects to client with code + state + iss
    const callbackRes = await fetch(
      `${baseUrl}/oauth/callback?code=attio-upstream-code-123&state=${encodeURIComponent(upstreamState)}`,
      {
        redirect: 'manual',
        headers: { Cookie: upstreamCookie },
      }
    );
    expect(callbackRes.status).toBe(302);
    const clientCallback = new URL(callbackRes.headers.get('location')!);
    expect(clientCallback.origin + clientCallback.pathname).toBe(
      clientRedirectUri
    );
    expect(clientCallback.searchParams.get('state')).toBe(clientState);
    expect(clientCallback.searchParams.get('iss')).toBe(baseUrl);
    const mcpAuthCode = clientCallback.searchParams.get('code')!;
    expect(mcpAuthCode).toBeTruthy();

    // 6. POST /oauth/token exchanges authorization code + PKCE verifier
    const tokenRes = await fetch(`${baseUrl}/oauth/token`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        grant_type: 'authorization_code',
        client_id: client.client_id,
        code: mcpAuthCode,
        redirect_uri: clientRedirectUri,
        code_verifier: pkce.verifier,
        resource: baseUrl,
      }).toString(),
    });
    expect(tokenRes.status).toBe(200);
    const tokenBody = (await tokenRes.json()) as {
      access_token: string;
      refresh_token: string;
      token_type: string;
      expires_in: number;
    };
    expect(tokenBody.token_type.toLowerCase()).toBe('bearer');
    expect(tokenBody.access_token).toBeTruthy();
    expect(tokenBody.refresh_token).toBeTruthy();
    expect(tokenBody.access_token).not.toBe(initialAttioToken);

    // 7. Encryption check: KV must never store Attio tokens or MCP tokens in plaintext
    const kv = await worker.getKVNamespace('TOKEN_STORE');
    const listed = await kv.list();
    expect(listed.keys.length).toBeGreaterThan(0);
    for (const { name } of listed.keys) {
      const value = (await kv.get(name)) ?? '';
      expect(value).not.toContain(initialAttioToken);
      expect(value).not.toContain(initialAttioRefresh);
      expect(value).not.toContain(tokenBody.access_token);
      expect(value).not.toContain(tokenBody.refresh_token);
    }

    // 8. MCP call succeeds on /mcp using decrypted upstream Attio credential
    const mcpRes = await postRpc(worker, tokenBody.access_token, 'tools/call', {
      name: 'records_get_details',
      arguments: {
        resource_type: 'companies',
        record_id: company.id.record_id,
      },
    });
    expect(mcpRes.status).toBe(200);
    const mcpJson = (await mcpRes.json()) as {
      result?: { isError: boolean; structuredContent?: unknown };
    };
    expect(mcpJson.result).toMatchObject({
      isError: false,
      structuredContent: { data: { id: company.id } },
    });
    expect(seenApiAuthorizations).toContain(`Bearer ${initialAttioToken}`);
    expect(seenApiAuthorizations).not.toContain(
      `Bearer ${tokenBody.access_token}`
    );

    // 9. Refresh lifecycle: transient 503 preserves grant, then successful refresh rotates tokens
    refreshMode = 'transient-503';
    const transientRefresh = await fetch(`${baseUrl}/oauth/token`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        grant_type: 'refresh_token',
        client_id: client.client_id,
        refresh_token: tokenBody.refresh_token,
      }).toString(),
    });
    expect(transientRefresh.status).toBe(503);
    expect(await transientRefresh.text()).not.toContain(upstreamErrorSecret);

    refreshMode = 'ok';
    const okRefresh = await fetch(`${baseUrl}/oauth/token`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        grant_type: 'refresh_token',
        client_id: client.client_id,
        refresh_token: tokenBody.refresh_token,
      }).toString(),
    });
    expect(okRefresh.status).toBe(200);
    const refreshed = (await okRefresh.json()) as {
      access_token: string;
      refresh_token: string;
    };
    expect(refreshed.access_token).not.toBe(tokenBody.access_token);

    seenApiAuthorizations.length = 0;
    const afterRefreshMcp = await postRpc(
      worker,
      refreshed.access_token,
      'tools/call',
      {
        name: 'records_get_details',
        arguments: {
          resource_type: 'companies',
          record_id: company.id.record_id,
        },
      }
    );
    expect(afterRefreshMcp.status).toBe(200);
    expect(seenApiAuthorizations).toContain(`Bearer ${refreshedAttioToken}`);

    // 10. Upstream revocation (401) revokes the grant
    refreshMode = 'revoked-401';
    const revokedRefresh = await fetch(`${baseUrl}/oauth/token`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        grant_type: 'refresh_token',
        client_id: client.client_id,
        refresh_token: refreshed.refresh_token,
      }).toString(),
    });
    expect(revokedRefresh.status).toBe(400);
    expect(
      (await revokedRefresh.json()) as Record<string, unknown>
    ).toMatchObject({
      error: 'invalid_grant',
    });

    // Subsequent MCP call with the revoked grant's access token fails with 401
    const afterRevokeMcp = await postRpc(
      worker,
      refreshed.access_token,
      'server/discover'
    );
    expect(afterRevokeMcp.status).toBe(401);

    // 11. Replaying the already-exchanged authorization code is rejected (400 invalid_grant)
    const replayRes = await fetch(`${baseUrl}/oauth/token`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        grant_type: 'authorization_code',
        client_id: client.client_id,
        code: mcpAuthCode,
        redirect_uri: clientRedirectUri,
        code_verifier: pkce.verifier,
      }).toString(),
    });
    expect(replayRes.status).toBe(400);
    expect((await replayRes.json()) as Record<string, unknown>).toMatchObject({
      error: 'invalid_grant',
    });
  });

  it('handles denied consent, upstream denial, upstream 500, and outer Origin 403 without leaking secrets to logs', async () => {
    const capturedLogs: string[] = [];
    const originalWarn = console.warn;
    const originalError = console.error;
    const originalLog = console.log;

    const worker = await harness.start({
      banner: `
process.env.LOG_LEVEL = 'error';
globalThis.__capturedLogs = [];
for (const level of ['log', 'warn', 'error']) {
  const orig = console[level].bind(console);
  console[level] = (...args) => {
    globalThis.__capturedLogs.push(args.map((a) => (typeof a === 'string' ? a : JSON.stringify(a))).join(' '));
    orig(...args);
  };
}
`,
      bindings: {
        ATTIO_CLIENT_ID: attioClientId,
        ATTIO_CLIENT_SECRET: attioClientSecret,
        ALLOWED_ORIGINS: 'https://claude.ai',
      },
      sessions: {},
      outboundService: async () =>
        new Response(upstreamErrorSecret, { status: 500 }),
    });
    const baseUrl = (await worker.ready).toString().replace(/\/+$/, '');
    const clientRedirectUri = 'https://claude.ai/api/mcp/auth_callback';

    // Capture host-side console output emitted by Miniflare
    console.warn = (...args: unknown[]) => {
      capturedLogs.push(args.map(String).join(' '));
    };
    console.error = (...args: unknown[]) => {
      capturedLogs.push(args.map(String).join(' '));
    };
    console.log = (...args: unknown[]) => {
      capturedLogs.push(args.map(String).join(' '));
    };

    try {
      // Invalid Origin rejected with 403 on OAuth discovery, register, token, and OPTIONS
      for (const path of [
        '/.well-known/oauth-authorization-server',
        '/.well-known/oauth-protected-resource',
        '/oauth/register',
        '/oauth/token',
        '/mcp',
      ]) {
        const res = await fetch(`${baseUrl}${path}`, {
          method: path.startsWith('/.well-known') ? 'GET' : 'POST',
          headers: { Origin: 'https://evil.example' },
        });
        expect(res.status).toBe(403);
        expect(res.headers.get('access-control-allow-origin')).toBeNull();
      }

      // Register client
      const dcr = await fetch(`${baseUrl}/oauth/register`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          client_name: 'Claude Web',
          redirect_uris: [clientRedirectUri],
          grant_types: ['authorization_code'],
          response_types: ['code'],
          token_endpoint_auth_method: 'none',
        }),
      });
      expect(dcr.status).toBe(201);
      const { client_id: clientId } = (await dcr.json()) as {
        client_id: string;
      };

      // Denied consent redirects with error=access_denied, state, iss
      const pkce = createPkce();
      const authUrl = new URL(`${baseUrl}/oauth/authorize`);
      authUrl.searchParams.set('response_type', 'code');
      authUrl.searchParams.set('client_id', clientId);
      authUrl.searchParams.set('redirect_uri', clientRedirectUri);
      authUrl.searchParams.set('state', 'deny-state-1');
      authUrl.searchParams.set('code_challenge', pkce.challenge);
      authUrl.searchParams.set('code_challenge_method', 'S256');

      const consentGet = await fetch(authUrl, { redirect: 'manual' });
      const handle = extractInputValue(await consentGet.text(), 'handle');
      const consentCookie = extractCookies(consentGet);

      const denyPost = await fetch(`${baseUrl}/oauth/authorize`, {
        method: 'POST',
        redirect: 'manual',
        headers: {
          'Content-Type': 'application/x-www-form-urlencoded',
          Cookie: consentCookie,
        },
        body: new URLSearchParams({
          handle,
          decision: 'deny',
        }).toString(),
      });
      expect(denyPost.status).toBe(302);
      const denyLoc = new URL(denyPost.headers.get('location')!);
      expect(denyLoc.searchParams.get('error')).toBe('access_denied');
      expect(denyLoc.searchParams.get('state')).toBe('deny-state-1');
      expect(denyLoc.searchParams.get('iss')).toBe(baseUrl);

      // Upstream error=access_denied at /oauth/callback redirects back to client
      const consentGet2 = await fetch(authUrl, { redirect: 'manual' });
      const handle2 = extractInputValue(await consentGet2.text(), 'handle');
      const consentCookie2 = extractCookies(consentGet2);
      const approvePost2 = await fetch(`${baseUrl}/oauth/authorize`, {
        method: 'POST',
        redirect: 'manual',
        headers: {
          'Content-Type': 'application/x-www-form-urlencoded',
          Cookie: consentCookie2,
        },
        body: new URLSearchParams({
          handle: handle2,
          decision: 'approve',
          scope: 'record_permission:read',
        }).toString(),
      });
      const state2 = new URL(
        approvePost2.headers.get('location')!
      ).searchParams.get('state')!;
      const upstreamCookie2 = extractCookies(approvePost2);

      const upstreamDenied = await fetch(
        `${baseUrl}/oauth/callback?error=access_denied&state=${encodeURIComponent(state2)}`,
        {
          redirect: 'manual',
          headers: { Cookie: upstreamCookie2 },
        }
      );
      expect(upstreamDenied.status).toBe(302);
      const deniedClientLoc = new URL(upstreamDenied.headers.get('location')!);
      expect(deniedClientLoc.searchParams.get('error')).toBe('access_denied');
      expect(deniedClientLoc.searchParams.get('iss')).toBe(baseUrl);

      // Upstream 500 during code exchange returns 502 without leaking upstream body
      const consentGet3 = await fetch(authUrl, { redirect: 'manual' });
      const handle3 = extractInputValue(await consentGet3.text(), 'handle');
      const consentCookie3 = extractCookies(consentGet3);
      const approvePost3 = await fetch(`${baseUrl}/oauth/authorize`, {
        method: 'POST',
        redirect: 'manual',
        headers: {
          'Content-Type': 'application/x-www-form-urlencoded',
          Cookie: consentCookie3,
        },
        body: new URLSearchParams({
          handle: handle3,
          decision: 'approve',
          scope: 'record_permission:read',
        }).toString(),
      });
      const state3 = new URL(
        approvePost3.headers.get('location')!
      ).searchParams.get('state')!;
      const upstreamCookie3 = extractCookies(approvePost3);

      const upstreamFail = await fetch(
        `${baseUrl}/oauth/callback?code=secret-code-do-not-log&state=${encodeURIComponent(state3)}`,
        {
          redirect: 'manual',
          headers: { Cookie: upstreamCookie3 },
        }
      );
      expect(upstreamFail.status).toBe(502);
      expect(await upstreamFail.text()).not.toContain(upstreamErrorSecret);

      // Trigger invalid token 401
      const badBearer = 'secret-bearer-token-never-log';
      const invalidTokenRes = await postRpc(
        worker,
        badBearer,
        'server/discover'
      );
      expect(invalidTokenRes.status).toBe(401);

      // Assert no secrets leaked to captured logs
      const allLogs = capturedLogs.join('\n');
      expect(allLogs).not.toContain(attioClientSecret);
      expect(allLogs).not.toContain(upstreamErrorSecret);
      expect(allLogs).not.toContain('secret-code-do-not-log');
      expect(allLogs).not.toContain(badBearer);
    } finally {
      console.warn = originalWarn;
      console.error = originalError;
      console.log = originalLog;
    }
  });

  it('enforces explicit read-only compatibility lifetime for pre-consolidation KV sessions', async () => {
    const legacyBearer = 'legacy-session-compat-bearer';
    const legacyAttioToken = 'legacy-attio-token-value';
    const expiredLegacyBearer = 'legacy-session-expired-bearer';

    // 1. Within compatibility window: legacy session works read-only; expired & corrupted fail with 401
    const activeCompatWorker = await harness.start({
      banner: "process.env.LOG_LEVEL = 'error';",
      bindings: {
        LEGACY_SESSION_COMPAT_UNTIL: '2099-01-01T00:00:00Z',
      },
      sessions: { [legacyBearer]: legacyAttioToken },
      expiredSessions: { [expiredLegacyBearer]: legacyAttioToken },
      outboundService: () => new Response('unexpected', { status: 500 }),
    });

    // Seed a corrupted KV entry to verify fail-closed handling
    const activeKv = await activeCompatWorker.getKVNamespace('TOKEN_STORE');
    await activeKv.put('token:session:corrupted-bearer', '{not-valid-json');
    // Seed a wrong-key encrypted entry
    const wrongKey = await webcrypto.subtle.importKey(
      'raw',
      Buffer.from('cd'.repeat(32), 'hex'),
      'AES-GCM',
      false,
      ['encrypt']
    );
    const iv = webcrypto.getRandomValues(new Uint8Array(12));
    const ct = await webcrypto.subtle.encrypt(
      { name: 'AES-GCM', iv },
      wrongKey,
      new TextEncoder().encode(
        JSON.stringify({
          accessToken: 'wrong-key-token',
          expiresAt: Math.floor(Date.now() / 1000) + 3600,
          tokenType: 'Bearer',
        })
      )
    );
    await activeKv.put(
      'token:session:wrong-key-bearer',
      JSON.stringify({
        version: 1,
        iv: Buffer.from(iv).toString('base64'),
        ciphertext: Buffer.from(ct).toString('base64'),
      })
    );

    const allowedLegacy = await postRpc(
      activeCompatWorker,
      legacyBearer,
      'server/discover'
    );
    expect(allowedLegacy.status).toBe(200);

    const expiredLegacy = await postRpc(
      activeCompatWorker,
      expiredLegacyBearer,
      'server/discover'
    );
    expect(expiredLegacy.status).toBe(401);

    const corruptedLegacy = await postRpc(
      activeCompatWorker,
      'corrupted-bearer',
      'server/discover'
    );
    expect(corruptedLegacy.status).toBe(401);

    const wrongKeyLegacy = await postRpc(
      activeCompatWorker,
      'wrong-key-bearer',
      'server/discover'
    );
    expect(wrongKeyLegacy.status).toBe(401);

    // 2. Past compatibility cutoff: even unexpired legacy session is rejected with 401
    const sunsetWorker = await harness.start({
      banner: "process.env.LOG_LEVEL = 'error';",
      bindings: {
        LEGACY_SESSION_COMPAT_UNTIL: '2020-01-01T00:00:00Z',
      },
      sessions: { [legacyBearer]: legacyAttioToken },
      outboundService: () => new Response('unexpected', { status: 500 }),
    });

    const afterSunset = await postRpc(
      sunsetWorker,
      legacyBearer,
      'server/discover'
    );
    expect(afterSunset.status).toBe(401);
  });
});
