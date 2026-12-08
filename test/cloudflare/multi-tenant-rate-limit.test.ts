/**
 * Offline workerd acceptance for optional hosted multi-tenant mode (#1387):
 * verifies per-tenant rate limits, per-tenant concurrency caps, body-size
 * guardrails, /ready operational readiness checks, and responsive consent UI
 * without weakening request-local tenant isolation.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createHash } from 'node:crypto';
import type { Miniflare } from 'miniflare';
import {
  createWorkerHarness,
  postRpc,
  type WorkerHarness,
} from './worker-harness.js';

function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

describe('Cloudflare Worker multi-tenant rate limits, guards & readiness (#1387)', () => {
  let harness: WorkerHarness;
  let worker: Miniflare;
  let upstreamCalls: Array<{ token: string; path: string }>;
  let holdTenantA = false;
  let tenantAStarted = deferred();
  let releaseTenantA = deferred();

  beforeAll(async () => {
    harness = await createWorkerHarness();
    worker = await harness.start({
      bindings: {
        DEPLOYMENT_MODE: 'multi-tenant',
        TENANT_RATE_LIMIT_MAX_REQUESTS: '3',
        TENANT_RATE_LIMIT_WINDOW_SECONDS: '60',
        TENANT_MAX_CONCURRENT_REQUESTS: '1',
        MAX_REQUEST_BODY_BYTES: '4096',
        ATTIO_CLIENT_ID: 'client-id-test',
        ATTIO_CLIENT_SECRET: 'client-secret-test',
      },
      sessions: {
        'bearer-tenant-a': 'attio-token-a',
        'bearer-tenant-b': 'attio-token-b',
        'bearer-tenant-c': 'attio-token-c',
      },
      outboundService: async (request) => {
        const url = new URL(request.url);
        const token = request.headers.get('Authorization') ?? '';
        upstreamCalls.push({ token, path: url.pathname });

        if (holdTenantA && token === 'Bearer attio-token-a') {
          tenantAStarted.resolve();
          await releaseTenantA.promise;
        }

        return new Response(JSON.stringify({ data: [] }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      },
    });
  }, 120_000);

  afterAll(async () => {
    await harness?.dispose();
  });

  it('reports multi-tenant deployment metadata on /health and 200 on /ready when configured', async () => {
    const healthRes = await worker.dispatchFetch('http://localhost/health');
    expect(healthRes.status).toBe(200);
    const health = (await healthRes.json()) as Record<string, unknown>;
    expect(health.deployment_mode).toBe('multi-tenant');
    expect(health.ready).toBe(true);
    expect(health.tenant_rate_limit_enabled).toBe(true);
    expect(health.tenant_rate_limit_max_requests).toBe(3);
    expect(health.tenant_rate_limit_window_seconds).toBe(60);
    expect(health.tenant_max_concurrent_requests).toBe(1);
    expect(health.max_request_body_bytes).toBe(4096);

    const readyRes = await worker.dispatchFetch('http://localhost/ready');
    expect(readyRes.status).toBe(200);
    const ready = (await readyRes.json()) as {
      ready: boolean;
      missing_checks: string[];
    };
    expect(ready.ready).toBe(true);
    expect(ready.missing_checks).toEqual([]);
  });

  it('returns 503 on /ready when required multi-tenant bindings are missing', async () => {
    const unconfigured = await harness.start({
      bindings: {
        DEPLOYMENT_MODE: 'multi-tenant',
        ATTIO_CLIENT_ID: '',
        ATTIO_CLIENT_SECRET: '',
        WORKER_URL: '',
      },
      sessions: {},
      outboundService: () => new Response('{}', { status: 200 }),
    });

    const res = await unconfigured.dispatchFetch('http://localhost/ready');
    expect(res.status).toBe(503);
    const body = (await res.json()) as {
      ready: boolean;
      missing_checks: string[];
    };
    expect(body.ready).toBe(false);
    expect(body.missing_checks).toEqual(
      expect.arrayContaining([
        'has_client_id',
        'has_client_secret',
        'has_worker_url',
      ])
    );
  });

  it('isolates noisy tenants via HTTP 429 without affecting concurrent callers', async () => {
    upstreamCalls = [];
    holdTenantA = false;

    // Tenant A uses its full 3-request budget
    for (let i = 0; i < 3; i++) {
      const res = await postRpc(worker, 'bearer-tenant-a', 'tools/list', {});
      expect(res.status).toBe(200);
      expect(res.headers.get('X-RateLimit-Limit')).toBe('3');
      expect(res.headers.get('X-RateLimit-Remaining')).toBe(String(2 - i));
    }

    // Tenant A's 4th request is rejected with HTTP 429 before MCP/upstream dispatch
    const blocked = await postRpc(worker, 'bearer-tenant-a', 'tools/list', {});
    expect(blocked.status).toBe(429);
    expect(Number(blocked.headers.get('Retry-After'))).toBeGreaterThanOrEqual(
      1
    );
    expect(blocked.headers.get('X-RateLimit-Remaining')).toBe('0');
    const blockedBody = (await blocked.json()) as {
      error?: { code?: number; message?: string };
    };
    expect(blockedBody.error?.code).toBe(-32029);

    // Tenant B remains completely unaffected with its own independent quota
    const tenantB = await postRpc(worker, 'bearer-tenant-b', 'tools/list', {});
    expect(tenantB.status).toBe(200);
    expect(tenantB.headers.get('X-RateLimit-Limit')).toBe('3');
    expect(tenantB.headers.get('X-RateLimit-Remaining')).toBe('2');
  });

  it('enforces per-tenant concurrency cap independently across tenants', async () => {
    const concurrentWorker = await harness.start({
      bindings: {
        DEPLOYMENT_MODE: 'multi-tenant',
        TENANT_RATE_LIMIT_MAX_REQUESTS: '50',
        TENANT_RATE_LIMIT_WINDOW_SECONDS: '60',
        TENANT_MAX_CONCURRENT_REQUESTS: '1',
        ATTIO_CLIENT_ID: 'client-id-test',
        ATTIO_CLIENT_SECRET: 'client-secret-test',
      },
      sessions: {
        'bearer-tenant-a': 'attio-token-a',
        'bearer-tenant-b': 'attio-token-b',
      },
      outboundService: async (request) => {
        const token = request.headers.get('Authorization') ?? '';
        if (holdTenantA && token === 'Bearer attio-token-a') {
          tenantAStarted.resolve();
          await releaseTenantA.promise;
        }
        return new Response(JSON.stringify({ data: [] }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      },
    });

    holdTenantA = true;
    tenantAStarted = deferred();
    releaseTenantA = deferred();

    const firstA = postRpc(concurrentWorker, 'bearer-tenant-a', 'tools/call', {
      name: 'lists_list',
      arguments: {},
    });

    await tenantAStarted.promise;

    // Tenant A's 2nd simultaneous call hits concurrency cap (429)
    const secondA = await postRpc(
      concurrentWorker,
      'bearer-tenant-a',
      'tools/list',
      {}
    );
    expect(secondA.status).toBe(429);

    // Tenant B still succeeds concurrently while Tenant A is held
    const concurrentB = await postRpc(
      concurrentWorker,
      'bearer-tenant-b',
      'tools/list',
      {}
    );
    expect(concurrentB.status).toBe(200);

    releaseTenantA.resolve();
    const firstARes = await firstA;
    expect(firstARes.status).toBe(200);
    holdTenantA = false;
  });

  it('rejects oversized MCP request bodies with HTTP 413 before dispatch', async () => {
    const oversizedPadding = 'x'.repeat(5000);
    const res = await postRpc(worker, 'bearer-tenant-c', 'tools/call', {
      name: 'records_search',
      arguments: { resource_type: 'companies', query: oversizedPadding },
    });
    expect(res.status).toBe(413);
    const body = (await res.json()) as { error?: { code?: number } };
    expect(body.error?.code).toBe(-32013);
  });

  it('serves responsive, XSS-safe consent page from /oauth/authorize for desktop and mobile viewports', async () => {
    const baseUrl = (await worker.ready).toString().replace(/\/+$/, '');
    const clientRedirectUri = 'http://127.0.0.1:43219/callback';

    const dcrRes = await fetch(`${baseUrl}/oauth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        client_name: '<script>alert(1)</script> Claude Desktop',
        redirect_uris: [clientRedirectUri],
        grant_types: ['authorization_code', 'refresh_token'],
        response_types: ['code'],
        token_endpoint_auth_method: 'none',
      }),
    });
    expect(dcrRes.status).toBe(201);
    const { client_id } = (await dcrRes.json()) as { client_id: string };

    const verifier =
      'consent-qa-pkce-verifier-0123456789abcdefghijklmnopqrstuvwxyz';
    const challenge = createHash('sha256').update(verifier).digest('base64url');
    const authorizeUrl = new URL(`${baseUrl}/oauth/authorize`);
    authorizeUrl.searchParams.set('response_type', 'code');
    authorizeUrl.searchParams.set('client_id', client_id);
    authorizeUrl.searchParams.set('redirect_uri', clientRedirectUri);
    authorizeUrl.searchParams.set(
      'scope',
      'record_permission:read object:read'
    );
    authorizeUrl.searchParams.set('state', 'consent-qa-state');
    authorizeUrl.searchParams.set('code_challenge', challenge);
    authorizeUrl.searchParams.set('code_challenge_method', 'S256');

    const consentRes = await fetch(authorizeUrl);
    expect(consentRes.status).toBe(200);
    expect(consentRes.headers.get('content-type')).toContain('text/html');
    const html = await consentRes.text();

    expect(html).toContain(
      '<meta name="viewport" content="width=device-width, initial-scale=1">'
    );
    expect(html).toContain('min-height: 44px');
    expect(html).toContain('overflow-wrap: anywhere');
    expect(html).toContain('prefers-color-scheme: dark');
    expect(html).not.toContain('<script>alert(1)</script>');
    expect(html).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');
    expect(html).toContain('role="alert"');
    expect(html).toContain('value="approve"');
    expect(html).toContain('value="deny"');
  });
});
