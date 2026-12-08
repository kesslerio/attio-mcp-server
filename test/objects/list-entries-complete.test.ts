import type { CallToolResult } from '@modelcontextprotocol/server';
import { AjvJsonSchemaValidator } from '@modelcontextprotocol/sdk/validation/ajv';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getLazyAttioClient } from '@/api/lazy-client.js';
import { executeToolRequest } from '@/handlers/tools/dispatcher/core.js';
import { getToolsListPayload } from '@/utils/mcp-discovery.js';

vi.mock('@/api/lazy-client.js', () => ({
  getLazyAttioClient: vi.fn(),
}));

const listUuid = '550e8400-e29b-41d4-a716-446655440000';
const recordUuid = '660e8400-e29b-41d4-a716-446655440001';
const entryUuid = '770e8400-e29b-41d4-a716-446655440002';

function makeEntry(overrides: Record<string, unknown> = {}) {
  return {
    id: {
      workspace_id: '14beef7a-99f7-4534-a87e-70b564330a4c',
      list_id: listUuid,
      entry_id: entryUuid,
    },
    parent_record_id: recordUuid,
    parent_object: 'deals',
    created_at: '2026-12-05T10:00:00.000Z',
    entry_values: {
      stage: [{ status: { title: 'Qualified' } }],
    },
    ...overrides,
  };
}

function call(name: string, args: Record<string, unknown>) {
  return executeToolRequest({
    method: 'tools/call',
    params: { name, arguments: args },
  }) as Promise<CallToolResult>;
}

describe('Complete list entry tools (#1377)', () => {
  const get = vi.fn();
  const post = vi.fn();
  const put = vi.fn();

  beforeEach(() => {
    vi.stubEnv('ATTIO_MCP_TOOL_MODE', 'full');
    vi.mocked(getLazyAttioClient).mockReturnValue({
      get,
      post,
      put,
    } as unknown as ReturnType<typeof getLazyAttioClient>);
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    get.mockReset();
    post.mockReset();
    put.mockReset();
    vi.mocked(getLazyAttioClient).mockReset();
  });

  it('removes companies/people enum restriction from list_entries_add and list_entries_manage', () => {
    const tools = getToolsListPayload().tools;
    for (const name of ['list_entries_add', 'list_entries_manage']) {
      const def = tools.find((t) => t.name === name);
      expect(def, name).toBeDefined();
      const props = (def?.inputSchema as Record<string, unknown>)
        ?.properties as Record<string, Record<string, unknown>>;
      expect(props.objectType).toBeDefined();
      expect(props.objectType.enum).toBeUndefined();
    }
  });

  it('adds deals and custom object records via list_entries_add and list_entries_manage', async () => {
    post.mockResolvedValueOnce({ data: { data: makeEntry() } });
    const dealsRes = await call('list_entries_add', {
      listId: listUuid,
      recordId: recordUuid,
      objectType: 'deals',
      initialValues: { stage: 'Qualified' },
    });
    expect(dealsRes.isError).toBe(false);
    expect(post).toHaveBeenCalledWith(`/lists/${listUuid}/entries`, {
      data: {
        parent_record_id: recordUuid,
        parent_object: 'deals',
        entry_values: { stage: 'Qualified' },
      },
    });

    post.mockResolvedValueOnce({
      data: { data: makeEntry({ parent_object: 'partnerships' }) },
    });
    const customRes = await call('list_entries_manage', {
      listId: listUuid,
      recordId: recordUuid,
      objectType: 'partnerships',
      initialValues: { tier: 'Gold' },
    });
    expect(customRes.isError).toBe(false);
    expect(post).toHaveBeenLastCalledWith(`/lists/${listUuid}/entries`, {
      data: {
        parent_record_id: recordUuid,
        parent_object: 'partnerships',
        entry_values: { tier: 'Gold' },
      },
    });
  });

  it('fetches a single list entry via list_entries_get and validates structuredContent', async () => {
    const validator = new AjvJsonSchemaValidator();
    const def = getToolsListPayload().tools.find(
      (t) => t.name === 'list_entries_get'
    )!;
    expect(def.annotations).toMatchObject({
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
    });

    get.mockResolvedValueOnce({ data: { data: makeEntry() } });
    const res = await call('list_entries_get', {
      listId: listUuid,
      entryId: entryUuid,
    });
    expect(res.isError).toBe(false);
    expect(get).toHaveBeenCalledWith(`/lists/${listUuid}/entries/${entryUuid}`);
    expect(
      validator.getValidator(def.outputSchema!)(res.structuredContent).valid
    ).toBe(true);

    const badUuid = await call('list_entries_get', {
      listId: listUuid,
      entryId: 'not-a-uuid',
    });
    expect(badUuid.isError).toBe(true);
    expect(get).toHaveBeenCalledTimes(1);
  });

  it('atomically upserts a list entry via PUT /v2/lists/{list}/entries without retrying failures', async () => {
    const validator = new AjvJsonSchemaValidator();
    const def = getToolsListPayload().tools.find(
      (t) => t.name === 'list_entries_upsert'
    )!;
    expect(def.annotations).toMatchObject({
      readOnlyHint: false,
      destructiveHint: false,
      idempotentHint: true,
    });

    put.mockResolvedValueOnce({
      data: { data: makeEntry({ parent_object: 'custom_projects' }) },
    });
    const res = await call('list_entries_upsert', {
      listId: 'enterprise_pipeline',
      recordId: recordUuid,
      objectType: 'custom_projects',
      entryValues: { stage: 'Won' },
    });
    expect(res.isError).toBe(false);
    expect(put).toHaveBeenCalledWith('/lists/enterprise_pipeline/entries', {
      data: {
        parent_record_id: recordUuid,
        parent_object: 'custom_projects',
        entry_values: { stage: 'Won' },
      },
    });
    expect(
      validator.getValidator(def.outputSchema!)(res.structuredContent).valid
    ).toBe(true);

    for (const status of [400, 403, 404]) {
      put.mockRejectedValueOnce({
        response: { status, data: { message: `HTTP ${status}` } },
      });
      const failed = await call('list_entries_upsert', {
        listId: listUuid,
        recordId: recordUuid,
        objectType: 'deals',
      });
      expect(failed.isError).toBe(true);
    }
    // 1 success + 3 errors = 4 calls (0 automatic retries)
    expect(put).toHaveBeenCalledTimes(4);
  });
});
