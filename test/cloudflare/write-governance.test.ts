/** Offline workerd acceptance: MCP write governance via Worker env bindings. */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Miniflare } from 'miniflare';
import type { CallToolResult, Tool } from '@modelcontextprotocol/sdk/types.js';
import { CompanyMockFactory } from '@test/utils/mock-factories/CompanyMockFactory.js';
import {
  createWorkerHarness,
  postRpc,
  type WorkerHarness,
} from './worker-harness.js';

const company = CompanyMockFactory.create({
  name: 'Worker governance fixture',
});
const recordId = company.id.record_id;
const bearer = 'fixture-session';
const attioToken = 'fixture-attio-token';

type Rpc = {
  result?: CallToolResult & {
    tools?: Tool[];
    contents?: Array<{ uri: string; text?: string }>;
  };
  error?: { code: number; message?: string };
};

describe('Worker MCP-boundary write governance', () => {
  let harness: WorkerHarness;
  let requests = 0;

  beforeAll(async () => {
    harness = await createWorkerHarness();
  }, 150_000);

  afterAll(async () => {
    await harness?.dispose();
  });

  function start(bindings: Record<string, string>) {
    requests = 0;
    return harness.start({
      banner: "process.env.LOG_LEVEL = 'error';",
      bindings: { MCP_TOOLSETS: 'all', ...bindings },
      sessions: { [bearer]: attioToken },
      outboundService: async (request) => {
        requests++;
        const url = new URL(request.url);
        if (
          request.method === 'POST' &&
          url.pathname === '/v2/objects/companies/records'
        ) {
          return Response.json({ data: company });
        }
        if (
          request.method === 'GET' &&
          url.pathname === `/v2/objects/companies/records/${recordId}`
        ) {
          return Response.json({ data: company });
        }
        if (url.pathname.endsWith('/attributes')) {
          return Response.json({ data: [] });
        }
        throw new Error(
          `Unexpected upstream request: ${request.method} ${url.pathname}`
        );
      },
    });
  }

  async function rpc(
    worker: Miniflare,
    method: string,
    params: Record<string, unknown> = {}
  ): Promise<Rpc> {
    const response = await postRpc(worker, bearer, method, params);
    expect(response.status).toBe(200);
    return response.json();
  }

  it('enforces MCP_READ_ONLY_MODE via Worker env binding across discovery and dispatch', async () => {
    const worker = await start({ MCP_READ_ONLY_MODE: 'true' });

    const list = await rpc(worker, 'tools/list');
    const tools = list.result?.tools ?? [];
    expect(tools.length).toBeGreaterThan(10);
    expect(tools.every((tool) => tool.annotations?.readOnlyHint === true)).toBe(
      true
    );
    expect(tools.some((tool) => tool.name === 'companies_update')).toBe(false);

    const catalogRes = await rpc(worker, 'resources/read', {
      uri: 'attio://catalog/capabilities',
    });
    const catalogJson = JSON.parse(
      catalogRes.result?.contents?.[0]?.text ?? '{}'
    ) as { mode: string; tools: Array<{ name: string }> };
    expect(catalogJson.mode).toBe('read-only');
    expect(
      catalogJson.tools.some((tool) => tool.name === 'records_update')
    ).toBe(false);

    // Canonical write tools are blocked before upstream HTTP
    for (const [name, args] of [
      [
        'records_update',
        {
          resource_type: 'companies',
          record_id: recordId,
          record_data: { name: 'Blocked' },
        },
      ],
      [
        'records_delete',
        {
          resource_type: 'companies',
          record_id: recordId,
        },
      ],
    ] as const) {
      const call = await rpc(worker, 'tools/call', {
        name,
        arguments: { ...args },
      });
      expect(call.error).toBeUndefined();
      expect(call.result?.isError).toBe(true);
      expect(call.result?.structuredContent).toMatchObject({
        error: {
          code: 'PERMISSION_DENIED',
          retryable: false,
        },
      });
      expect(
        (call.result?.structuredContent as { error: { message: string } }).error
          .message
      ).toContain('MCP_READ_ONLY_MODE');
    }
    expect(requests).toBe(0);

    // Read-only calls still succeed
    const read = await rpc(worker, 'tools/call', {
      name: 'records_get_details',
      arguments: { resource_type: 'companies', record_id: recordId },
    });
    expect(read.result?.isError).toBe(false);
    expect(requests).toBeGreaterThan(0);
  });

  it('enforces MCP_PROTECTED_FIELDS via Worker env binding and allows unprotected writes', async () => {
    const worker = await start({
      MCP_PROTECTED_FIELDS: 'companies.owner,consent_to_contact',
    });

    // Blocked object-scoped field on canonical tool
    const blockedCompany = await rpc(worker, 'tools/call', {
      name: 'records_update',
      arguments: {
        resource_type: 'companies',
        record_id: recordId,
        record_data: { owner: 'member-1' },
      },
    });
    expect(blockedCompany.result?.isError).toBe(true);
    expect(blockedCompany.result?.structuredContent).toMatchObject({
      error: {
        code: 'PERMISSION_DENIED',
        retryable: false,
      },
    });
    expect(
      (
        blockedCompany.result?.structuredContent as {
          error: { message: string };
        }
      ).error.message
    ).toContain('companies.owner');

    // Blocked global field on people via canonical tool
    const blockedGlobal = await rpc(worker, 'tools/call', {
      name: 'records_update',
      arguments: {
        resource_type: 'people',
        record_id: recordId,
        record_data: { consent_to_contact: false },
      },
    });
    expect(blockedGlobal.result?.isError).toBe(true);
    expect(blockedGlobal.result?.structuredContent).toMatchObject({
      error: {
        code: 'PERMISSION_DENIED',
        retryable: false,
      },
    });
    expect(requests).toBe(0);

    // Unprotected field write succeeds and reaches Attio
    const allowedCreate = await rpc(worker, 'tools/call', {
      name: 'records_create',
      arguments: {
        resource_type: 'companies',
        record_data: { name: 'Worker governance fixture' },
      },
    });
    expect(allowedCreate.result?.isError).toBe(false);
    expect(requests).toBeGreaterThan(0);
  });
});
