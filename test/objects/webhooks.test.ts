import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as lazyClientModule from '@/api/lazy-client.js';
import { executeToolRequest } from '@/handlers/tools/dispatcher/core.js';
import { getToolsListPayload } from '@/utils/mcp-discovery.js';
import { executionErrorSchema } from '@/handlers/tools/result-schemas.js';

const WEBHOOK_UUID = 'c3d4e5f6-1234-4567-89ab-cdef01234567';

describe('Attio Webhooks CRUD tools (#1427)', () => {
  const ORIGINAL_READ_ONLY = process.env.MCP_READ_ONLY_MODE;
  const ORIGINAL_DISABLE_DELETES = process.env.MCP_DISABLE_DELETES;

  beforeEach(() => {
    vi.stubEnv('MCP_TOOLSETS', 'all');
    delete process.env.MCP_READ_ONLY_MODE;
    delete process.env.MCP_DISABLE_DELETES;
  });

  afterEach(() => {
    if (ORIGINAL_READ_ONLY === undefined) delete process.env.MCP_READ_ONLY_MODE;
    else process.env.MCP_READ_ONLY_MODE = ORIGINAL_READ_ONLY;
    if (ORIGINAL_DISABLE_DELETES === undefined)
      delete process.env.MCP_DISABLE_DELETES;
    else process.env.MCP_DISABLE_DELETES = ORIGINAL_DISABLE_DELETES;
    vi.restoreAllMocks();
  });

  it('lists, gets, creates, updates, and deletes webhooks while redacting signing secrets', async () => {
    const rawWebhook = {
      id: { webhook_id: WEBHOOK_UUID },
      target_url: 'https://hooks.example.com/attio',
      status: 'active',
      subscriptions: [{ event_type: 'record.created', filter: null }],
      created_at: '2026-12-07T00:00:00Z',
      secret: 'whsec_super_secret_do_not_leak',
    };

    const client = {
      get: vi.fn().mockImplementation((url: string) =>
        Promise.resolve({
          data: { data: url === '/webhooks' ? [rawWebhook] : rawWebhook },
        })
      ),
      post: vi.fn().mockResolvedValue({ data: { data: rawWebhook } }),
      patch: vi.fn().mockResolvedValue({
        data: {
          data: {
            ...rawWebhook,
            target_url: 'https://hooks.example.com/attio-v2',
          },
        },
      }),
      delete: vi.fn().mockResolvedValue({ data: {} }),
    };
    vi.spyOn(lazyClientModule, 'getLazyAttioClient').mockReturnValue(
      client as never
    );

    const listRes = await executeToolRequest({
      method: 'tools/call',
      params: { name: 'webhooks_list', arguments: { limit: 10, offset: 0 } },
    });
    expect(listRes.isError).toBe(false);
    expect(JSON.stringify(listRes)).not.toContain('whsec_super_secret');

    const getRes = await executeToolRequest({
      method: 'tools/call',
      params: { name: 'webhooks_get', arguments: { webhook_id: WEBHOOK_UUID } },
    });
    expect(getRes.isError).toBe(false);

    const createRes = await executeToolRequest({
      method: 'tools/call',
      params: {
        name: 'webhooks_create',
        arguments: {
          target_url: 'https://hooks.example.com/attio',
          subscriptions: [{ event_type: 'record.created' }],
        },
      },
    });
    expect(createRes.isError).toBe(false);
    expect(JSON.stringify(createRes)).not.toContain('whsec_super_secret');
    expect(
      (createRes.structuredContent as { data: { has_secret: boolean } }).data
        .has_secret
    ).toBe(true);

    const updateRes = await executeToolRequest({
      method: 'tools/call',
      params: {
        name: 'webhooks_update',
        arguments: {
          webhook_id: WEBHOOK_UUID,
          target_url: 'https://hooks.example.com/attio-v2',
        },
      },
    });
    expect(updateRes.isError).toBe(false);

    const deleteRes = await executeToolRequest({
      method: 'tools/call',
      params: {
        name: 'webhooks_delete',
        arguments: { webhook_id: WEBHOOK_UUID },
      },
    });
    expect(deleteRes.isError).toBe(false);
    expect(client.delete).toHaveBeenCalledWith(`/webhooks/${WEBHOOK_UUID}`);
  });

  it('rejects non-HTTPS target URLs and invalid UUIDs before calling Attio', async () => {
    const client = {
      get: vi.fn(),
      post: vi.fn(),
      patch: vi.fn(),
      delete: vi.fn(),
    };
    vi.spyOn(lazyClientModule, 'getLazyAttioClient').mockReturnValue(
      client as never
    );

    const httpRes = await executeToolRequest({
      method: 'tools/call',
      params: {
        name: 'webhooks_create',
        arguments: {
          target_url: 'http://insecure.example.com/hook',
          subscriptions: [{ event_type: 'record.created' }],
        },
      },
    });
    expect(httpRes.isError).toBe(true);
    expect(client.post).not.toHaveBeenCalled();

    const badUuidRes = await executeToolRequest({
      method: 'tools/call',
      params: {
        name: 'webhooks_delete',
        arguments: { webhook_id: 'not-a-uuid' },
      },
    });
    expect(badUuidRes.isError).toBe(true);
    expect(client.delete).not.toHaveBeenCalled();
  });

  it('honors MCP_READ_ONLY_MODE and MCP_DISABLE_DELETES', async () => {
    process.env.MCP_DISABLE_DELETES = 'true';
    const toolsNoDelete = getToolsListPayload().tools.map((t) => t.name);
    expect(toolsNoDelete).toContain('webhooks_create');
    expect(toolsNoDelete).not.toContain('webhooks_delete');

    const denied = await executeToolRequest({
      method: 'tools/call',
      params: {
        name: 'webhooks_delete',
        arguments: { webhook_id: WEBHOOK_UUID },
      },
    });
    expect(denied.isError).toBe(true);
    const parsed = executionErrorSchema.parse(denied.structuredContent);
    expect(parsed.error.code).toBe('PERMISSION_DENIED');

    process.env.MCP_READ_ONLY_MODE = 'true';
    const toolsReadOnly = getToolsListPayload().tools.map((t) => t.name);
    expect(toolsReadOnly).toContain('webhooks_list');
    expect(toolsReadOnly).toContain('webhooks_get');
    expect(toolsReadOnly).not.toContain('webhooks_create');
    expect(toolsReadOnly).not.toContain('webhooks_update');
  });
});
