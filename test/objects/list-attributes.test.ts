import { beforeEach, describe, expect, it, vi } from 'vitest';

const mockGet = vi.fn();

vi.mock('@/api/lazy-client.js', () => ({
  getLazyAttioClient: vi.fn(() => ({
    get: mockGet,
  })),
}));

vi.mock('@/api/operations/retry.js', async (importOriginal) => {
  const actual =
    await importOriginal<typeof import('@/api/operations/retry.js')>();
  return {
    ...actual,
    callWithRetry: vi.fn((fn: () => Promise<unknown>) => fn()),
  };
});

import { getListAttributes } from '@/objects/lists/attributes.js';
import { formatListAttributes } from '@/handlers/tool-configs/list-formatters.js';
import { listsToolDefinitions } from '@/handlers/tool-configs/lists.js';
import { executeToolRequest } from '@/handlers/tools/dispatcher/core.js';

const MOCK_LIST_ATTRIBUTES = [
  {
    id: { workspace_id: 'ws_1', object_id: 'list_1', attribute_id: 'attr_1' },
    title: 'Stage',
    api_slug: 'stage',
    type: 'status',
    is_required: true,
    is_multiselect: false,
    is_archived: false,
  },
  {
    id: { workspace_id: 'ws_1', object_id: 'list_1', attribute_id: 'attr_2' },
    title: 'Priority Tags',
    api_slug: 'priority_tags',
    type: 'select',
    is_required: false,
    is_multiselect: true,
    is_archived: false,
  },
];

describe('List attribute discovery (Issue #1373)', () => {
  beforeEach(() => {
    vi.stubEnv('MCP_TOOLSETS', 'all');
    vi.clearAllMocks();
  });

  describe('getListAttributes', () => {
    it('calls GET /lists/{list}/attributes with URL-encoded list identifier', async () => {
      mockGet.mockResolvedValueOnce({
        data: { data: MOCK_LIST_ATTRIBUTES },
      });

      const result = await getListAttributes('sales-pipeline');

      expect(mockGet).toHaveBeenCalledWith(
        '/lists/sales-pipeline/attributes',
        undefined
      );
      expect(result).toEqual(MOCK_LIST_ATTRIBUTES);
    });

    it('rejects empty or unsafe list identifiers before hitting Attio', async () => {
      await expect(getListAttributes('')).rejects.toMatchObject({
        status: 400,
        code: 'VALIDATION_ERROR',
      });
      await expect(getListAttributes('../objects')).rejects.toMatchObject({
        status: 400,
        code: 'VALIDATION_ERROR',
      });
      expect(mockGet).not.toHaveBeenCalled();
    });

    it('propagates 403 and 404 upstream errors instead of falling back to hardcoded fields', async () => {
      mockGet.mockRejectedValueOnce(
        Object.assign(new Error('Forbidden'), {
          response: { status: 403, data: { message: 'Missing scope' } },
        })
      );

      await expect(getListAttributes('sales-pipeline')).rejects.toThrow(
        'Forbidden'
      );

      mockGet.mockRejectedValueOnce(
        Object.assign(new Error('Not Found'), {
          response: { status: 404, data: { message: 'List not found' } },
        })
      );

      await expect(getListAttributes('missing-list')).rejects.toThrow(
        'Not Found'
      );
    });
  });

  describe('lists_get_attributes tool', () => {
    it('is registered with read-only, idempotent annotations', () => {
      const def = listsToolDefinitions.find(
        (d) => d.name === 'lists_get_attributes'
      );
      expect(def).toBeDefined();
      expect(def?.annotations).toMatchObject({
        readOnlyHint: true,
        idempotentHint: true,
        destructiveHint: false,
      });
    });

    it('executes lists_get_attributes via executeToolRequest and returns structuredContent', async () => {
      mockGet.mockResolvedValueOnce({
        data: { data: MOCK_LIST_ATTRIBUTES },
      });

      const res = await executeToolRequest({
        method: 'tools/call',
        params: {
          name: 'lists_get_attributes',
          arguments: { listId: 'sales-pipeline' },
        },
      });

      expect(res.isError).toBe(false);
      expect(res.structuredContent).toEqual({
        data: MOCK_LIST_ATTRIBUTES,
        count: 2,
        pagination: { supported: false, truncated: false },
      });
    });

    it('returns an error result when Attio responds with 403 or 404', async () => {
      mockGet.mockRejectedValueOnce(
        Object.assign(new Error('List not found'), {
          response: {
            status: 404,
            data: { status: 404, message: 'Not found' },
          },
        })
      );

      const res = await executeToolRequest({
        method: 'tools/call',
        params: {
          name: 'lists_get_attributes',
          arguments: { listId: 'does-not-exist' },
        },
      });

      expect(res.isError).toBe(true);
    });

    it('formats list attributes concisely and handles empty or invalid payloads safely', () => {
      const text = formatListAttributes(MOCK_LIST_ATTRIBUTES, {
        listId: 'sales-pipeline',
      });
      expect(text).toContain('Found 2 attribute(s) for list "sales-pipeline":');
      expect(text).toContain('Stage [slug: stage] — status (required)');
      expect(text).toContain(
        'Priority Tags [slug: priority_tags] — select (multiselect)'
      );

      expect(formatListAttributes([], { listId: 'sales-pipeline' })).toBe(
        'Found 0 attributes for list "sales-pipeline".'
      );
      expect(formatListAttributes(null)).toBeTruthy();
    });
  });
});
