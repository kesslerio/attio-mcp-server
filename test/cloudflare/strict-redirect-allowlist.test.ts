import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createWorkerHarness, type WorkerHarness } from './worker-harness.js';

describe('Cloudflare Worker STRICT_REDIRECT_ALLOWLIST (workerd)', () => {
  let harness: WorkerHarness;

  beforeAll(async () => {
    harness = await createWorkerHarness();
  }, 120_000);

  afterAll(async () => {
    await harness?.dispose();
  });

  async function registerClient(
    baseUrl: string,
    redirectUri: string
  ): Promise<Response> {
    return fetch(`${baseUrl}/oauth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        client_name: 'strict-redirect-test',
        redirect_uris: [redirectUri],
        grant_types: ['authorization_code'],
        response_types: ['code'],
        token_endpoint_auth_method: 'none',
      }),
    });
  }

  it('rejects built-in hosts, loopback callbacks, sibling paths, and bare hosts when STRICT_REDIRECT_ALLOWLIST=true', async () => {
    const worker = await harness.start({
      banner: "process.env.LOG_LEVEL = 'error';",
      bindings: {
        ATTIO_CLIENT_ID: 'strict-client-id',
        ATTIO_CLIENT_SECRET: 'strict-client-secret',
        STRICT_REDIRECT_ALLOWLIST: 'true',
        ALLOWED_REDIRECT_URIS: [
          'https://mcp.example.com/servers-callback',
          'https://oauth-callbacks.cloudflareaccess.com/cdn-cgi/access/outbound-oauth-callback',
          'https://dash.cloudflare.com/acc123/one/access-controls/ai-controls/mcp-server/oauth-callback/',
          'bare-host.example.com',
        ].join(','),
      },
      sessions: {},
      outboundService: () => new Response('unexpected', { status: 500 }),
    });
    const baseUrl = (await worker.ready).toString().replace(/\/+$/, '');

    // Built-in default hosts, loopback, sibling paths, port mismatches, and bare hosts must fail closed
    for (const blocked of [
      'https://claude.ai/api/mcp/auth_callback',
      'https://chatgpt.com/connector_platform_oauth_redirect',
      'http://localhost:8787/callback',
      'http://127.0.0.1:6274/oauth/callback',
      'https://mcp.example.com/servers-callback/extra',
      'https://mcp.example.com:8443/servers-callback',
      'https://bare-host.example.com/anything',
    ]) {
      const res = await registerClient(baseUrl, blocked);
      expect(res.status, blocked).toBe(400);
      const body = (await res.json()) as { error?: string };
      expect(body.error, blocked).toBe('invalid_redirect_uri');
    }

    // Exact URL matches and trailing-slash prefixes succeed
    for (const allowed of [
      'https://mcp.example.com/servers-callback',
      'https://oauth-callbacks.cloudflareaccess.com/cdn-cgi/access/outbound-oauth-callback',
      'https://dash.cloudflare.com/acc123/one/access-controls/ai-controls/mcp-server/oauth-callback/srv-999',
    ]) {
      const res = await registerClient(baseUrl, allowed);
      expect(res.status, allowed).toBe(201);
    }
  });

  it('fails closed for all external clients when STRICT_REDIRECT_ALLOWLIST=true and ALLOWED_REDIRECT_URIS is unset', async () => {
    const worker = await harness.start({
      banner: "process.env.LOG_LEVEL = 'error';",
      bindings: {
        ATTIO_CLIENT_ID: 'strict-client-id',
        ATTIO_CLIENT_SECRET: 'strict-client-secret',
        STRICT_REDIRECT_ALLOWLIST: '1',
      },
      sessions: {},
      outboundService: () => new Response('unexpected', { status: 500 }),
    });
    const baseUrl = (await worker.ready).toString().replace(/\/+$/, '');

    const res = await registerClient(
      baseUrl,
      'https://claude.ai/api/mcp/auth_callback'
    );
    expect(res.status).toBe(400);
    const body = (await res.json()) as { error?: string };
    expect(body.error).toBe('invalid_redirect_uri');
  });
});
