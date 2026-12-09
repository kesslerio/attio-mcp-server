/**
 * Offline workerd acceptance for v3.0 composable toolsets, Worker ceiling
 * enforcement, fail-closed tools/call, and Vary/private cache scoping (#v3.0).
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Miniflare } from 'miniflare';
import {
  createWorkerHarness,
  parseRpcResponse,
  postRpc,
  type WorkerHarness,
} from './worker-harness.js';

describe('Cloudflare Worker v3.0 toolsets, ceiling & caching (R3, R10, R11, R15)', () => {
  let harness: WorkerHarness;
  let worker: Miniflare;

  beforeAll(async () => {
    harness = await createWorkerHarness();
    worker = await harness.start({
      bindings: {
        MCP_TOOLSETS: 'core',
        MCP_ALLOWED_TOOLSETS: 'core,meetings,admin',
      },
      sessions: {
        'bearer-a': 'attio-token-a',
      },
      outboundService: () =>
        new Response(JSON.stringify({ data: [] }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        }),
    });
  }, 120_000);

  afterAll(async () => {
    await harness?.dispose();
  });

  it('serves core default on /mcp and rejects direct tools/call to out-of-toolset tools', async () => {
    const res = await postRpc(worker, 'bearer-a', 'tools/list', {});
    expect(res.status).toBe(200);
    expect(res.headers.get('Vary')?.toLowerCase()).toContain('x-mcp-toolsets');
    const body = await parseRpcResponse<{
      result?: { tools?: Array<{ name: string }> };
    }>(res);
    const names = (body.result?.tools ?? []).map((t) => t.name);
    expect(names.length).toBe(28);
    expect(names).toContain('capabilities_get');
    expect(names).not.toContain('webhooks_create');
    expect(names).not.toContain('meetings_list');

    const denied = await postRpc(worker, 'bearer-a', 'tools/call', {
      name: 'webhooks_create',
      arguments: { target_url: 'https://example.com/hook', subscriptions: [] },
    });
    expect(denied.status).toBe(200);
    const deniedBody = await parseRpcResponse<{
      result?: {
        isError?: boolean;
        structuredContent?: { error?: { code?: string } };
      };
    }>(denied);
    expect(deniedBody.result?.isError).toBe(true);
    expect(deniedBody.result?.structuredContent?.error?.code).toBe(
      'PERMISSION_DENIED'
    );
  });

  it('allows opt-in toolsets within MCP_ALLOWED_TOOLSETS via query or header and rejects over-ceiling / conflicting requests with HTTP 400', async () => {
    // Valid header opt-in
    const headerRes = await postRpc(
      worker,
      'bearer-a',
      'tools/list',
      {},
      { 'X-MCP-Toolsets': 'core,meetings' }
    );
    expect(headerRes.status).toBe(200);
    expect(headerRes.headers.get('Vary')?.toLowerCase()).toContain(
      'x-mcp-toolsets'
    );
    const headerBody = await parseRpcResponse<{
      result?: { tools?: Array<{ name: string }> };
    }>(headerRes);
    const headerNames = (headerBody.result?.tools ?? []).map((t) => t.name);
    expect(headerNames).toContain('meetings_list');
    expect(headerNames).not.toContain('webhooks_create');

    // Over-ceiling request fails closed with HTTP 400
    const overCeiling = await postRpc(
      worker,
      'bearer-a',
      'tools/list',
      {},
      { 'X-MCP-Toolsets': 'core,power' }
    );
    expect(overCeiling.status).toBe(400);

    // Unknown toolset fails closed with HTTP 400
    const unknown = await postRpc(
      worker,
      'bearer-a',
      'tools/list',
      {},
      { 'X-MCP-Toolsets': 'core,unknown' }
    );
    expect(unknown.status).toBe(400);

    // Conflicting ?toolsets= and X-MCP-Toolsets fails closed with HTTP 400
    const baseUrl = (await worker.ready).toString().replace(/\/+$/, '');
    const conflict = await fetch(`${baseUrl}/mcp?toolsets=core`, {
      method: 'POST',
      headers: {
        Authorization: 'Bearer bearer-a',
        'Content-Type': 'application/json',
        'X-MCP-Toolsets': 'core,admin',
      },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        method: 'tools/list',
        params: {},
      }),
    });
    expect(conflict.status).toBe(400);
  });
});
