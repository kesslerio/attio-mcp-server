import type { CallToolResult } from '@modelcontextprotocol/server';
import { AjvJsonSchemaValidator } from '@modelcontextprotocol/sdk/validation/ajv';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createAttioClient } from '@/api/attio-client.js';
import { executeToolRequest } from '@/handlers/tools/dispatcher/core.js';
import { getToolsListPayload } from '@/utils/mcp-discovery.js';

vi.mock('@/api/attio-client.js', () => ({
  createAttioClient: vi.fn(),
}));

const workspaceId = '14beef7a-99f7-4534-a87e-70b564330a4c';
const objectId = '97052eb9-e65e-443f-a297-f2d9a4a7f795';
const listId = '33ebdbe9-e529-47c9-b894-0ba25e9c15c0';
const viewId = 'aa1dc1d9-93ac-4c6c-987e-16b6eea9aab2';

function makeRawView(
  target: 'objects' | 'lists',
  overrides: Record<string, unknown> = {}
) {
  return {
    id: {
      workspace_id: workspaceId,
      view_id: viewId,
      ...(target === 'objects' ? { object_id: objectId } : { list_id: listId }),
    },
    title: 'Enterprise Deals',
    view_type: 'table',
    filter: { stage: 'Negotiation' },
    sorts: [{ attribute: 'value', direction: 'desc' }],
    created_at: '2026-12-06T08:00:00Z',
    updated_at: '2026-12-06T08:00:00Z',
    ...overrides,
  };
}

function call(name: string, args: Record<string, unknown>) {
  return executeToolRequest({
    method: 'tools/call',
    params: { name, arguments: args },
  }) as Promise<CallToolResult>;
}

describe('Attio Saved Views CRUD tools (#1375)', () => {
  const get = vi.fn();
  const post = vi.fn();
  const patch = vi.fn();
  const del = vi.fn();

  beforeEach(() => {
    vi.stubEnv('MCP_TOOLSETS', 'all');
    vi.stubEnv('ATTIO_MCP_TOOL_MODE', 'full');
    vi.mocked(createAttioClient).mockReturnValue({
      get,
      post,
      patch,
      delete: del,
    } as unknown as ReturnType<typeof createAttioClient>);
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    get.mockReset();
    post.mockReset();
    patch.mockReset();
    del.mockReset();
    vi.mocked(createAttioClient).mockReset();
  });

  it('publishes accurate readOnly, destructive, and idempotent annotations across all 5 view tools', () => {
    const tools = getToolsListPayload().tools;
    expect(
      tools.find((t) => t.name === 'views_list')?.annotations
    ).toMatchObject({
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
    });
    expect(
      tools.find((t) => t.name === 'views_get')?.annotations
    ).toMatchObject({
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
    });
    expect(
      tools.find((t) => t.name === 'views_create')?.annotations
    ).toMatchObject({
      readOnlyHint: false,
      destructiveHint: false,
      idempotentHint: false,
    });
    expect(
      tools.find((t) => t.name === 'views_update')?.annotations
    ).toMatchObject({
      readOnlyHint: false,
      destructiveHint: false,
      idempotentHint: true,
    });
    expect(
      tools.find((t) => t.name === 'views_delete')?.annotations
    ).toMatchObject({
      readOnlyHint: false,
      destructiveHint: true,
      idempotentHint: true,
    });
  });

  it('lists and gets both object views and list views with schema validation', async () => {
    const validator = new AjvJsonSchemaValidator();
    const tools = getToolsListPayload().tools;

    get.mockResolvedValueOnce({ data: { data: [makeRawView('objects')] } });
    const objList = await call('views_list', {
      target: 'objects',
      identifier: 'deals',
    });
    expect(objList.isError).toBe(false);
    expect(get).toHaveBeenCalledWith('/objects/deals/views', {
      params: undefined,
    });
    expect(
      validator.getValidator(
        tools.find((t) => t.name === 'views_list')!.outputSchema!
      )(objList.structuredContent).valid
    ).toBe(true);

    get.mockResolvedValueOnce({ data: { data: makeRawView('lists') } });
    const listGet = await call('views_get', {
      target: 'lists',
      identifier: 'prospecting',
      view_id: viewId,
    });
    expect(listGet.isError).toBe(false);
    expect(get).toHaveBeenLastCalledWith(`/lists/prospecting/views/${viewId}`, {
      params: undefined,
    });
    expect(
      validator.getValidator(
        tools.find((t) => t.name === 'views_get')!.outputSchema!
      )(listGet.structuredContent).valid
    ).toBe(true);
  });

  it('creates, updates, and deletes saved views without retrying failures and validates inputs', async () => {
    const validator = new AjvJsonSchemaValidator();
    const tools = getToolsListPayload().tools;

    post.mockResolvedValueOnce({ data: { data: makeRawView('objects') } });
    const created = await call('views_create', {
      target: 'objects',
      identifier: 'deals',
      title: 'Enterprise Deals',
      view_type: 'table',
    });
    expect(created.isError).toBe(false);
    expect(post).toHaveBeenCalledWith('/objects/deals/views', {
      data: { title: 'Enterprise Deals', view_type: 'table' },
    });

    patch.mockResolvedValueOnce({
      data: { data: makeRawView('lists', { title: 'Q4 Kanban' }) },
    });
    const updated = await call('views_update', {
      target: 'lists',
      identifier: 'prospecting',
      view_id: viewId,
      title: 'Q4 Kanban',
    });
    expect(updated.isError).toBe(false);
    expect(patch).toHaveBeenCalledWith(`/lists/prospecting/views/${viewId}`, {
      data: { title: 'Q4 Kanban' },
    });

    const emptyUpdate = await call('views_update', {
      target: 'lists',
      identifier: 'prospecting',
      view_id: viewId,
    });
    expect(emptyUpdate.isError).toBe(true);
    expect(patch).toHaveBeenCalledTimes(1);

    del.mockResolvedValueOnce({ data: {} });
    const deleted = await call('views_delete', {
      target: 'objects',
      identifier: 'deals',
      view_id: viewId,
    });
    expect(deleted.isError).toBe(false);
    expect(del).toHaveBeenCalledWith(`/objects/deals/views/${viewId}`);
    expect(
      validator.getValidator(
        tools.find((t) => t.name === 'views_delete')!.outputSchema!
      )(deleted.structuredContent).valid
    ).toBe(true);

    const badUuid = await call('views_delete', {
      target: 'objects',
      identifier: 'deals',
      view_id: 'not-a-uuid',
    });
    expect(badUuid.isError).toBe(true);

    for (const status of [403, 404]) {
      del.mockRejectedValueOnce({ response: { status } });
      const fail = await call('views_delete', {
        target: 'objects',
        identifier: 'deals',
        view_id: viewId,
      });
      expect(fail.isError).toBe(true);
    }
    // 1 success + 2 errors = 3 calls (0 automatic retries)
    expect(del).toHaveBeenCalledTimes(3);
  });
});
