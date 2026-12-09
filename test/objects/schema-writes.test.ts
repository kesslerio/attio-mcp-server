import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as lazyClientModule from '@/api/lazy-client.js';
import { executeToolRequest } from '@/handlers/tools/dispatcher/core.js';
import { getToolsListPayload } from '@/utils/mcp-discovery.js';
import { executionErrorSchema } from '@/handlers/tools/result-schemas.js';

describe('Schema & attribute write management tools (#1426)', () => {
  const ORIGINAL_READ_ONLY = process.env.MCP_READ_ONLY_MODE;

  beforeEach(() => {
    vi.stubEnv('MCP_TOOLSETS', 'all');
    delete process.env.MCP_READ_ONLY_MODE;
  });

  afterEach(() => {
    if (ORIGINAL_READ_ONLY === undefined) delete process.env.MCP_READ_ONLY_MODE;
    else process.env.MCP_READ_ONLY_MODE = ORIGINAL_READ_ONLY;
    vi.restoreAllMocks();
  });

  it('creates and updates attributes, select options, and pipeline statuses on objects and lists', async () => {
    const client = {
      post: vi.fn().mockImplementation((url: string) => {
        if (url.endsWith('/attributes')) {
          return Promise.resolve({
            data: {
              data: {
                id: { attribute_id: 'attr-1' },
                api_slug: 'acv',
                title: 'ACV',
                type: 'currency',
                is_required: false,
                is_unique: false,
                is_multiselect: false,
                is_archived: false,
              },
            },
          });
        }
        if (url.endsWith('/options')) {
          return Promise.resolve({
            data: {
              data: {
                id: { option_id: 'opt-1' },
                title: 'Enterprise',
                is_archived: false,
              },
            },
          });
        }
        return Promise.resolve({
          data: {
            data: {
              id: { status_id: 'st-1' },
              title: 'Security Review',
              is_archived: false,
              celebration_enabled: false,
              target_time_in_status: null,
            },
          },
        });
      }),
      patch: vi.fn().mockImplementation((url: string) => {
        if (url.includes('/options/')) {
          return Promise.resolve({
            data: {
              data: {
                id: { option_id: 'opt-1' },
                title: 'Strategic Enterprise',
                is_archived: false,
              },
            },
          });
        }
        if (url.includes('/statuses/')) {
          return Promise.resolve({
            data: {
              data: {
                id: { status_id: 'st-1' },
                title: 'Security Approved',
                is_archived: false,
                celebration_enabled: true,
                target_time_in_status: 'P7D',
              },
            },
          });
        }
        return Promise.resolve({
          data: {
            data: {
              id: { attribute_id: 'attr-1' },
              api_slug: 'acv',
              title: 'Annual Contract Value',
              type: 'currency',
              is_archived: false,
            },
          },
        });
      }),
    };
    vi.spyOn(lazyClientModule, 'getLazyAttioClient').mockReturnValue(
      client as never
    );

    const createAttr = await executeToolRequest({
      method: 'tools/call',
      params: {
        name: 'attributes_create',
        arguments: {
          target: 'objects',
          identifier: 'companies',
          title: 'ACV',
          api_slug: 'acv',
          type: 'currency',
        },
      },
    });
    expect(createAttr.isError).toBe(false);
    expect(client.post).toHaveBeenCalledWith(
      '/objects/companies/attributes',
      expect.objectContaining({
        data: expect.objectContaining({ api_slug: 'acv' }),
      })
    );

    const updateAttr = await executeToolRequest({
      method: 'tools/call',
      params: {
        name: 'attributes_update',
        arguments: {
          target: 'objects',
          identifier: 'companies',
          attribute: 'acv',
          title: 'Annual Contract Value',
        },
      },
    });
    expect(updateAttr.isError).toBe(false);

    const createOpt = await executeToolRequest({
      method: 'tools/call',
      params: {
        name: 'attribute_options_create',
        arguments: {
          target: 'lists',
          identifier: 'prospecting',
          attribute: 'tier',
          title: 'Enterprise',
        },
      },
    });
    expect(createOpt.isError).toBe(false);
    expect(client.post).toHaveBeenCalledWith(
      '/lists/prospecting/attributes/tier/options',
      { data: { title: 'Enterprise' } }
    );

    const updateOpt = await executeToolRequest({
      method: 'tools/call',
      params: {
        name: 'attribute_options_update',
        arguments: {
          target: 'lists',
          identifier: 'prospecting',
          attribute: 'tier',
          option: 'opt-1',
          title: 'Strategic Enterprise',
        },
      },
    });
    expect(updateOpt.isError).toBe(false);

    const createStatus = await executeToolRequest({
      method: 'tools/call',
      params: {
        name: 'attribute_statuses_create',
        arguments: {
          target: 'objects',
          identifier: 'deals',
          attribute: 'stage',
          title: 'Security Review',
        },
      },
    });
    expect(createStatus.isError).toBe(false);

    const updateStatus = await executeToolRequest({
      method: 'tools/call',
      params: {
        name: 'attribute_statuses_update',
        arguments: {
          target: 'objects',
          identifier: 'deals',
          attribute: 'stage',
          status: 'st-1',
          celebration_enabled: true,
        },
      },
    });
    expect(updateStatus.isError).toBe(false);
  });

  it('rejects path-traversal segments and enforces MCP_READ_ONLY_MODE', async () => {
    const client = { post: vi.fn(), patch: vi.fn() };
    vi.spyOn(lazyClientModule, 'getLazyAttioClient').mockReturnValue(
      client as never
    );

    const bad = await executeToolRequest({
      method: 'tools/call',
      params: {
        name: 'attributes_create',
        arguments: {
          target: 'objects',
          identifier: '../evil',
          title: 'Bad',
          api_slug: 'bad',
          type: 'text',
        },
      },
    });
    expect(bad.isError).toBe(true);
    expect(client.post).not.toHaveBeenCalled();

    process.env.MCP_READ_ONLY_MODE = 'true';
    const names = getToolsListPayload().tools.map((t) => t.name);
    expect(names).not.toContain('attributes_create');
    expect(names).not.toContain('attribute_statuses_update');

    const denied = await executeToolRequest({
      method: 'tools/call',
      params: {
        name: 'attributes_create',
        arguments: {
          target: 'objects',
          identifier: 'companies',
          title: 'X',
          api_slug: 'x',
          type: 'text',
        },
      },
    });
    expect(denied.isError).toBe(true);
    const parsed = executionErrorSchema.parse(denied.structuredContent);
    expect(parsed.error.code).toBe('PERMISSION_DENIED');
  });
});
