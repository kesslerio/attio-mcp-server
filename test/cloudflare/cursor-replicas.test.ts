/**
 * Offline workerd acceptance for shared HTTP cursor keys across replicas
 * (Issue #1321 / U12).
 *
 * Exercises the real Cloudflare Worker bundle over freshly built `dist/`
 * across separate Miniflare isolates (replicas, restarts, key rotation,
 * cross-deployment isolation, session/Attio revocation, misconfiguration,
 * and P3 lookahead/bounded pagination invariants).
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Miniflare } from 'miniflare';
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import { ListMockFactory } from '@test/utils/mock-factories/ListMockFactory.js';
import {
  createWorkerHarness,
  postRpc,
  type WorkerHarness,
} from './worker-harness.js';

const KEY_1_SECRET = 'aa'.repeat(32);
const KEY_2_SECRET = 'bb'.repeat(32);
const PROD_URL = 'https://prod-mcp.worker.example';
const STAGING_URL = 'https://staging-mcp.worker.example';

const tenants = {
  a: { bearer: 'replica-session-a', token: 'attio-replica-token-a' },
  b: { bearer: 'replica-session-b', token: 'attio-replica-token-b' },
} as const;
type Tenant = keyof typeof tenants;

const listId = ListMockFactory.create().id.list_id;
const otherListId = ListMockFactory.create().id.list_id;

const makeDataset = (count: number) =>
  Array.from({ length: count }, (_, idx) =>
    ListMockFactory.createListEntry(
      listId,
      `00000000-0000-4000-8000-${String(idx + 1).padStart(12, '0')}`
    )
  );

describe('Cloudflare Worker shared HTTP cursor keyring across replicas (U12)', () => {
  let harness: WorkerHarness;
  let upstreamCalls: Array<{
    tenant: string;
    method: string;
    path: string;
    body: string;
  }> = [];
  let dataset = makeDataset(5);
  let attioRevoked = false;

  const outboundService = async (request: Request): Promise<Response> => {
    const url = new URL(request.url);
    expect(url.hostname).toBe('api.attio.com');
    const auth = request.headers.get('Authorization') ?? '';
    const tenant =
      auth === `Bearer ${tenants.a.token}`
        ? 'a'
        : auth === `Bearer ${tenants.b.token}`
          ? 'b'
          : 'unknown';
    const bodyText = request.method === 'GET' ? '' : await request.text();
    upstreamCalls.push({
      tenant,
      method: request.method,
      path: url.pathname,
      body: bodyText,
    });

    if (attioRevoked) {
      return Response.json(
        { code: 'insufficient_scopes', message: 'Revoked upstream access' },
        { status: 403 }
      );
    }

    if (
      request.method === 'POST' &&
      url.pathname === `/v2/lists/${listId}/entries/query`
    ) {
      const parsed = (bodyText ? JSON.parse(bodyText) : {}) as {
        limit?: number;
        offset?: number;
      };
      const offset = parsed.offset ?? 0;
      const limit = parsed.limit ?? 20;
      return Response.json({
        data: dataset.slice(offset, offset + limit),
      });
    }

    if (
      request.method === 'POST' &&
      url.pathname === `/v2/lists/${otherListId}/entries/query`
    ) {
      return Response.json({ data: [] });
    }

    if (request.method === 'GET' && url.pathname === '/v2/workspace_members') {
      return Response.json({
        data: [
          {
            id: {
              workspace_id: 'ws-1',
              workspace_member_id: '11111111-1111-4111-8111-111111111111',
            },
            first_name: 'Ada',
            last_name: 'Lovelace',
            email_address: 'ada@example.com',
            access_level: 'admin',
            created_at: '2026-01-01T00:00:00Z',
          },
        ],
      });
    }

    if (url.pathname.endsWith('/attributes')) {
      return Response.json({ data: [] });
    }

    return Response.json({ message: 'Not found' }, { status: 404 });
  };

  function startReplica(bindings: Record<string, string>): Promise<Miniflare> {
    return harness.start({
      banner: `process.env.LOG_LEVEL = 'error';`,
      bindings: {
        WORKER_URL: PROD_URL,
        MCP_TOOLSETS: 'all',
        ...bindings,
      },
      sessions: {
        [tenants.a.bearer]: tenants.a.token,
        [tenants.b.bearer]: tenants.b.token,
      },
      outboundService,
    });
  }

  async function callTool(
    worker: Miniflare,
    tenant: Tenant,
    name: string,
    args: Record<string, unknown>
  ): Promise<CallToolResult> {
    const response = await postRpc(
      worker,
      tenants[tenant].bearer,
      'tools/call',
      {
        name,
        arguments: args,
      }
    );
    expect(response.status).toBe(200);
    const body = (await response.json()) as {
      result?: CallToolResult;
      error?: { message: string };
    };
    expect(body.error).toBeUndefined();
    return body.result!;
  }

  beforeAll(async () => {
    harness = await createWorkerHarness();
  }, 150_000);

  afterAll(async () => {
    await harness?.dispose();
  });

  it('continues authorized queries across separate replicas and restarts while preserving P3 invariants', async () => {
    upstreamCalls = [];
    attioRevoked = false;
    // 4 items with limit 2: page 1 has 2 items + cursor, page 2 is an exactly-full final page (2 items, next_cursor: null).
    dataset = makeDataset(4);

    const sharedKeyring = JSON.stringify({
      activeKeyId: 'k1',
      keys: { k1: KEY_1_SECRET },
    });
    const replicaA = await startReplica({ CURSOR_KEYRING: sharedKeyring });
    const replicaB = await startReplica({ CURSOR_KEYRING: sharedKeyring });

    // Page 1 issued by Replica A
    const page1 = await callTool(replicaA, 'a', 'list_entries_list', {
      listId,
      limit: 2,
    });
    expect(page1.isError).toBe(false);
    const page1Content = page1.structuredContent as {
      data: Array<{ parent_record_id: string }>;
      count: number;
      next_cursor: string | null;
      pagination: { supported: boolean; truncated: boolean };
    };
    expect(page1Content.data).toHaveLength(2);
    expect(page1Content.count).toBe(2);
    expect(page1Content.next_cursor).toMatch(/^2[A-Za-z0-9_-]{20,}$/);
    expect(page1Content.pagination).toEqual({
      supported: true,
      truncated: false,
    });
    // No secrets or raw token values leaked into cursor.
    expect(page1Content.next_cursor).not.toContain(KEY_1_SECRET);
    expect(page1Content.next_cursor).not.toContain(tenants.a.token);

    // Page 2 continued on Replica B (separate isolate / restart) — exactly-full final page terminates honestly.
    const page2 = await callTool(replicaB, 'a', 'list_entries_list', {
      listId,
      limit: 2,
      cursor: page1Content.next_cursor,
    });
    expect(page2.isError).toBe(false);
    const page2Content = page2.structuredContent as {
      data: Array<{ parent_record_id: string }>;
      count: number;
      next_cursor: string | null;
      pagination: { supported: boolean; truncated: boolean };
    };
    expect(page2Content.data).toHaveLength(2);
    expect(page2Content.count).toBe(2);
    expect(page2Content.next_cursor).toBeNull();
    expect(page2Content.pagination).toEqual({
      supported: true,
      truncated: false,
    });

    // Lookahead sentinel item was refetched on page 2 and never dropped.
    const allRecordIds = [
      ...page1Content.data.map((entry) => entry.parent_record_id),
      ...page2Content.data.map((entry) => entry.parent_record_id),
    ];
    expect(allRecordIds).toEqual(
      dataset.map((entry) => entry.parent_record_id)
    );

    // Bounded endpoints do not acquire invented continuation.
    const members = await callTool(replicaB, 'a', 'workspace_members_list', {});
    expect(members.isError).toBe(false);
    expect(members.structuredContent).toMatchObject({
      next_cursor: null,
      pagination: { supported: false, truncated: false },
    });
  });

  it('rejects cross-tenant, changed-scope, tampered, and cross-deployment replay before upstream work', async () => {
    upstreamCalls = [];
    attioRevoked = false;
    dataset = makeDataset(5);

    const sharedKeyring = JSON.stringify({
      activeKeyId: 'k1',
      keys: { k1: KEY_1_SECRET },
    });
    const prodReplicaA = await startReplica({
      WORKER_URL: PROD_URL,
      CURSOR_KEYRING: sharedKeyring,
    });
    const prodReplicaB = await startReplica({
      WORKER_URL: PROD_URL,
      CURSOR_KEYRING: sharedKeyring,
    });
    const stagingReplica = await startReplica({
      WORKER_URL: STAGING_URL,
      CURSOR_KEYRING: sharedKeyring,
    });

    const page1 = await callTool(prodReplicaA, 'a', 'list_entries_list', {
      listId,
      limit: 2,
    });
    const cursor = (page1.structuredContent as { next_cursor: string })
      .next_cursor;
    expect(cursor).toEqual(expect.any(String));

    upstreamCalls = [];

    // 1. Cross-tenant replay on Replica B fails offline before upstream work.
    const crossTenant = await callTool(prodReplicaB, 'b', 'list_entries_list', {
      listId,
      limit: 2,
      cursor,
    });
    expect(crossTenant).toMatchObject({
      isError: true,
      structuredContent: { error: { code: 'INVALID_CURSOR' } },
    });

    // 2. Changed page size fails offline.
    const changedLimit = await callTool(
      prodReplicaB,
      'a',
      'list_entries_list',
      {
        listId,
        limit: 5,
        cursor,
      }
    );
    expect(changedLimit).toMatchObject({
      isError: true,
      structuredContent: { error: { code: 'INVALID_CURSOR' } },
    });

    // 3. Changed list scope fails offline.
    const changedList = await callTool(prodReplicaB, 'a', 'list_entries_list', {
      listId: otherListId,
      limit: 2,
      cursor,
    });
    expect(changedList).toMatchObject({
      isError: true,
      structuredContent: { error: { code: 'INVALID_CURSOR' } },
    });

    // 4. Tampered cursor fails offline.
    const raw = Buffer.from(cursor.slice(1), 'base64url');
    raw[raw.length - 1] ^= 0x01;
    const tampered = `2${raw.toString('base64url')}`;
    const tamperedResult = await callTool(
      prodReplicaB,
      'a',
      'list_entries_list',
      {
        listId,
        limit: 2,
        cursor: tampered,
      }
    );
    expect(tamperedResult).toMatchObject({
      isError: true,
      structuredContent: { error: { code: 'INVALID_CURSOR' } },
    });

    // 5. Cross-deployment replay fails offline even with identical raw secret.
    const crossDeploy = await callTool(
      stagingReplica,
      'a',
      'list_entries_list',
      {
        listId,
        limit: 2,
        cursor,
      }
    );
    expect(crossDeploy).toMatchObject({
      isError: true,
      structuredContent: { error: { code: 'INVALID_CURSOR' } },
    });

    // Every rejected replay failed before touching Attio.
    expect(upstreamCalls).toHaveLength(0);
  });

  it('supports key rotation overlap and rejects removed/unknown key IDs before upstream work', async () => {
    upstreamCalls = [];
    attioRevoked = false;
    dataset = makeDataset(5);

    const replicaK1 = await startReplica({
      CURSOR_KEYRING: JSON.stringify({
        activeKeyId: 'k1',
        keys: { k1: KEY_1_SECRET },
      }),
    });
    const replicaOverlap = await startReplica({
      CURSOR_KEYRING: JSON.stringify({
        activeKeyId: 'k2',
        keys: { k2: KEY_2_SECRET, k1: KEY_1_SECRET },
      }),
    });
    const replicaK2Only = await startReplica({
      CURSOR_KEYRING: JSON.stringify({
        activeKeyId: 'k2',
        keys: { k2: KEY_2_SECRET },
      }),
    });

    // Page 1 sealed with k1 on Replica 1
    const page1 = await callTool(replicaK1, 'a', 'list_entries_list', {
      listId,
      limit: 2,
    });
    const cursorK1 = (page1.structuredContent as { next_cursor: string })
      .next_cursor;

    // Page 2 verified with k1 on overlap replica, issuing cursorK2 sealed with k2
    const page2 = await callTool(replicaOverlap, 'a', 'list_entries_list', {
      listId,
      limit: 2,
      cursor: cursorK1,
    });
    expect(page2.isError).toBe(false);
    const cursorK2 = (page2.structuredContent as { next_cursor: string })
      .next_cursor;
    expect(cursorK2).toEqual(expect.any(String));

    // After k1 is removed: cursorK1 fails before upstream work; cursorK2 continues page 3.
    upstreamCalls = [];
    const removedKeyResult = await callTool(
      replicaK2Only,
      'a',
      'list_entries_list',
      {
        listId,
        limit: 2,
        cursor: cursorK1,
      }
    );
    expect(removedKeyResult).toMatchObject({
      isError: true,
      structuredContent: { error: { code: 'INVALID_CURSOR' } },
    });
    expect(upstreamCalls).toHaveLength(0);

    const page3 = await callTool(replicaK2Only, 'a', 'list_entries_list', {
      listId,
      limit: 2,
      cursor: cursorK2,
    });
    expect(page3.isError).toBe(false);
    expect(
      page3.structuredContent as {
        data: unknown[];
        count: number;
        next_cursor: null;
      }
    ).toMatchObject({
      data: [expect.any(Object)],
      count: 1,
      next_cursor: null,
    });
  });

  it('enforces local Worker session revocation before dispatch and Attio-side revocation upstream', async () => {
    upstreamCalls = [];
    attioRevoked = false;
    dataset = makeDataset(5);

    const sharedKeyring = JSON.stringify({
      activeKeyId: 'k1',
      keys: { k1: KEY_1_SECRET },
    });
    const replicaA = await startReplica({ CURSOR_KEYRING: sharedKeyring });
    const replicaB = await startReplica({ CURSOR_KEYRING: sharedKeyring });

    const page1 = await callTool(replicaA, 'a', 'list_entries_list', {
      listId,
      limit: 2,
    });
    const cursor = (page1.structuredContent as { next_cursor: string })
      .next_cursor;

    // 1. Locally revoked Worker session fails with HTTP 401 before dispatch (zero upstream calls).
    upstreamCalls = [];
    const kvB = await replicaB.getKVNamespace('TOKEN_STORE');
    await kvB.delete(`token:session:${tenants.a.bearer}`);

    const revokedSessionResponse = await postRpc(
      replicaB,
      tenants.a.bearer,
      'tools/call',
      {
        name: 'list_entries_list',
        arguments: { listId, limit: 2, cursor },
      }
    );
    expect(revokedSessionResponse.status).toBe(401);
    expect(upstreamCalls).toHaveLength(0);

    // 2. Valid KV session on Replica A, but Attio revokes upstream access: cursor never grants access.
    attioRevoked = true;
    const revokedUpstream = await callTool(replicaA, 'a', 'list_entries_list', {
      listId,
      limit: 2,
      cursor,
    });
    expect(revokedUpstream).toMatchObject({
      isError: true,
      structuredContent: { error: { code: 'PERMISSION_DENIED' } },
    });
    expect(upstreamCalls).toHaveLength(1);
    attioRevoked = false;
  });

  it('fails HTTP continuation explicitly when CURSOR_KEYRING is missing or invalid', async () => {
    upstreamCalls = [];
    attioRevoked = false;
    const secretMarker = 'short-leaked-secret-marker';

    const missingKeyringWorker = await startReplica({ CURSOR_KEYRING: '' });
    const invalidKeyringWorker = await startReplica({
      CURSOR_KEYRING: JSON.stringify({
        activeKeyId: 'k1',
        keys: { k1: secretMarker },
      }),
    });

    // Missing keyring fails explicitly with 503 before dispatch.
    const missingRes = await postRpc(
      missingKeyringWorker,
      tenants.a.bearer,
      'tools/call',
      {
        name: 'list_entries_list',
        arguments: { listId, limit: 2 },
      }
    );
    expect(missingRes.status).toBe(503);
    expect(upstreamCalls).toHaveLength(0);

    // Invalid keyring fails explicitly with 503 and never leaks secret material.
    const invalidRes = await postRpc(
      invalidKeyringWorker,
      tenants.a.bearer,
      'tools/call',
      {
        name: 'list_entries_list',
        arguments: { listId, limit: 2 },
      }
    );
    expect(invalidRes.status).toBe(503);
    const invalidBody = await invalidRes.text();
    expect(invalidBody).not.toContain(secretMarker);
    expect(upstreamCalls).toHaveLength(0);

    // Health endpoint exposes only boolean status, never secret material.
    const healthRes = await fetch(
      new URL('/health', await invalidKeyringWorker.ready)
    );
    expect(healthRes.status).toBe(200);
    const healthJson = (await healthRes.json()) as Record<string, unknown>;
    expect(healthJson.has_cursor_keyring).toBe(false);
    expect(JSON.stringify(healthJson)).not.toContain(secretMarker);
  });
});
