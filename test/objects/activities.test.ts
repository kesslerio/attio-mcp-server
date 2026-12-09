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
const activityId = '97052eb9-e65e-443f-a297-f2d9a4a7f795';
const recordId = 'bf071e1f-6035-429d-b874-d83ea64ea13b';
const secondRecordId = 'cf071e1f-6035-429d-b874-d83ea64ea13c';

function makeRawRecord(id: string = recordId) {
  return {
    id: { workspace_id: workspaceId, activity_id: activityId, record_id: id },
    created_at: '2026-12-06T08:00:00.000Z',
    values: { summary: [{ value: 'On-site demo' }] },
  };
}

function call(name: string, args: Record<string, unknown>) {
  return executeToolRequest({
    method: 'tools/call',
    params: { name, arguments: args },
  }) as Promise<CallToolResult>;
}

describe('Attio Activities API tools (#1374)', () => {
  const get = vi.fn();
  const post = vi.fn();
  const patch = vi.fn();
  const put = vi.fn();

  beforeEach(() => {
    vi.stubEnv('MCP_TOOLSETS', 'all');
    vi.stubEnv('ATTIO_MCP_TOOL_MODE', 'full');
    vi.mocked(createAttioClient).mockReturnValue({
      get,
      post,
      patch,
      put,
    } as unknown as ReturnType<typeof createAttioClient>);
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    get.mockReset();
    post.mockReset();
    patch.mockReset();
    put.mockReset();
    vi.mocked(createAttioClient).mockReset();
  });

  it('discovers activity schemas with activities_list and activities_get_attributes', async () => {
    const validator = new AjvJsonSchemaValidator();
    const tools = getToolsListPayload().tools;

    get.mockResolvedValueOnce({
      data: {
        data: [
          {
            id: { workspace_id: workspaceId, activity_id: activityId },
            api_slug: 'site_visits',
            singular_noun: 'Site Visit',
            plural_noun: 'Site Visits',
            created_at: '2026-12-01T00:00:00Z',
          },
        ],
      },
    });
    const listRes = await call('activities_list', {});
    expect(listRes.isError).toBe(false);
    expect(get).toHaveBeenCalledWith('/activities');
    expect(
      validator.getValidator(
        tools.find((t) => t.name === 'activities_list')!.outputSchema!
      )(listRes.structuredContent).valid
    ).toBe(true);

    get.mockResolvedValueOnce({
      data: {
        data: [
          {
            id: { attribute_id: 'attr-1' },
            api_slug: 'summary',
            title: 'Summary',
            type: 'text',
            is_required: true,
          },
        ],
      },
    });
    const attrRes = await call('activities_get_attributes', {
      activity: 'site_visits',
    });
    expect(attrRes.isError).toBe(false);
    expect(get).toHaveBeenCalledWith('/activities/site_visits/attributes');
    expect(
      validator.getValidator(
        tools.find((t) => t.name === 'activities_get_attributes')!.outputSchema!
      )(attrRes.structuredContent).valid
    ).toBe(true);
  });

  it('paginates activity_records_list honestly with lookahead and fetches single record via activity_records_get', async () => {
    const validator = new AjvJsonSchemaValidator();
    const tools = getToolsListPayload().tools;

    post.mockResolvedValueOnce({
      data: { data: [makeRawRecord(recordId), makeRawRecord(secondRecordId)] },
    });
    const page1 = await call('activity_records_list', {
      activity: 'site_visits',
      limit: 1,
    });
    expect(page1.isError).toBe(false);
    expect(
      validator.getValidator(
        tools.find((t) => t.name === 'activity_records_list')!.outputSchema!
      )(page1.structuredContent).valid
    ).toBe(true);
    const sc1 = page1.structuredContent as {
      data: unknown[];
      next_cursor: string | null;
    };
    expect(sc1.data).toHaveLength(1);
    expect(sc1.next_cursor).toBeTypeOf('string');

    get.mockResolvedValueOnce({ data: { data: makeRawRecord(recordId) } });
    const getRes = await call('activity_records_get', {
      activity: 'site_visits',
      record_id: recordId,
    });
    expect(getRes.isError).toBe(false);
    expect(get).toHaveBeenCalledWith(
      `/activities/site_visits/records/${recordId}`
    );

    const badUuid = await call('activity_records_get', {
      activity: 'site_visits',
      record_id: 'not-a-uuid',
    });
    expect(badUuid.isError).toBe(true);
  });

  it('creates, updates, and upserts activity records without retrying failures and enforces MCP_PROTECTED_FIELDS', async () => {
    post.mockResolvedValueOnce({ data: { data: makeRawRecord(recordId) } });
    const created = await call('activity_records_create', {
      activity: 'site_visits',
      values: { summary: 'Demo' },
    });
    expect(created.isError).toBe(false);
    expect(post).toHaveBeenCalledWith('/activities/site_visits/records', {
      data: { values: { summary: 'Demo' } },
    });

    patch.mockResolvedValueOnce({ data: { data: makeRawRecord(recordId) } });
    const updated = await call('activity_records_update', {
      activity: 'site_visits',
      record_id: recordId,
      values: { outcome: 'Won' },
    });
    expect(updated.isError).toBe(false);
    expect(patch).toHaveBeenCalledWith(
      `/activities/site_visits/records/${recordId}`,
      { data: { values: { outcome: 'Won' } } }
    );

    put.mockResolvedValueOnce({ data: { data: makeRawRecord(recordId) } });
    const upserted = await call('activity_records_upsert', {
      activity: 'site_visits',
      matching_attribute: 'external_id',
      values: { external_id: 'visit-1', outcome: 'Won' },
    });
    expect(upserted.isError).toBe(false);
    expect(put).toHaveBeenCalledWith(
      '/activities/site_visits/records',
      { data: { values: { external_id: 'visit-1', outcome: 'Won' } } },
      { params: { matching_attribute: 'external_id' } }
    );

    // Non-retry safety on 400/403/404/500
    for (const status of [400, 403, 404, 500]) {
      post.mockRejectedValueOnce({ response: { status } });
      const fail = await call('activity_records_create', {
        activity: 'site_visits',
        values: { summary: 'Fail' },
      });
      expect(fail.isError).toBe(true);
    }
    expect(post).toHaveBeenCalledTimes(5);

    // Protected field governance
    vi.stubEnv('MCP_PROTECTED_FIELDS', 'site_visits.outcome');
    const blocked = await call('activity_records_update', {
      activity: 'site_visits',
      record_id: recordId,
      values: { outcome: 'Blocked' },
    });
    expect(blocked.isError).toBe(true);
    expect(patch).toHaveBeenCalledTimes(1);
  });
});
