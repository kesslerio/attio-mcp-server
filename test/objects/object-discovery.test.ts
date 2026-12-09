import { beforeEach, describe, expect, it, vi } from 'vitest';

const mockGet = vi.fn();

vi.mock('@/api/attio-client.js', () => ({
  createAttioClient: vi.fn(() => ({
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

import {
  ObjectReadError,
  getObject,
  listObjects,
} from '@/api/operations/objects.js';
import {
  formatObjectGetResult,
  formatObjectsListResult,
  objectToolConfigs,
  objectToolDefinitions,
} from '@/handlers/tool-configs/objects.js';
import { executeToolRequest } from '@/handlers/tools/dispatcher/core.js';

const STANDARD_COMPANY_OBJECT = {
  id: {
    workspace_id: 'ws_11111111-1111-4111-8111-111111111111',
    object_id: 'obj_companies_uuid',
  },
  api_slug: 'companies',
  singular_noun: 'Company',
  plural_noun: 'Companies',
  created_at: '2024-01-01T00:00:00.000Z',
};

const CUSTOM_SUBSCRIPTION_OBJECT = {
  id: {
    workspace_id: 'ws_11111111-1111-4111-8111-111111111111',
    object_id: 'obj_subscriptions_uuid',
  },
  api_slug: 'subscriptions',
  singular_noun: 'Subscription',
  plural_noun: 'Subscriptions',
  created_at: '2025-06-15T12:00:00.000Z',
};

describe('Object discovery operations and tools (Issue #1373)', () => {
  beforeEach(() => {
    vi.stubEnv('MCP_TOOLSETS', 'all');
    vi.clearAllMocks();
  });

  describe('API operations: listObjects and getObject', () => {
    it('lists both standard and custom objects via GET /objects', async () => {
      mockGet.mockResolvedValueOnce({
        data: {
          data: [STANDARD_COMPANY_OBJECT, CUSTOM_SUBSCRIPTION_OBJECT],
        },
      });

      const result = await listObjects();

      expect(mockGet).toHaveBeenCalledWith('/objects');
      expect(result.data).toEqual([
        {
          object_id: 'obj_companies_uuid',
          workspace_id: 'ws_11111111-1111-4111-8111-111111111111',
          api_slug: 'companies',
          singular_noun: 'Company',
          plural_noun: 'Companies',
          created_at: '2024-01-01T00:00:00.000Z',
        },
        {
          object_id: 'obj_subscriptions_uuid',
          workspace_id: 'ws_11111111-1111-4111-8111-111111111111',
          api_slug: 'subscriptions',
          singular_noun: 'Subscription',
          plural_noun: 'Subscriptions',
          created_at: '2025-06-15T12:00:00.000Z',
        },
      ]);
    });

    it('gets a custom object by slug via GET /objects/{object}', async () => {
      mockGet.mockResolvedValueOnce({
        data: { data: CUSTOM_SUBSCRIPTION_OBJECT },
      });

      const result = await getObject('subscriptions');

      expect(mockGet).toHaveBeenCalledWith('/objects/subscriptions');
      expect(result.data).toEqual({
        object_id: 'obj_subscriptions_uuid',
        workspace_id: 'ws_11111111-1111-4111-8111-111111111111',
        api_slug: 'subscriptions',
        singular_noun: 'Subscription',
        plural_noun: 'Subscriptions',
        created_at: '2025-06-15T12:00:00.000Z',
      });
    });

    it('rejects path-traversal object identifiers before making an API call', async () => {
      await expect(getObject('../lists')).rejects.toThrow(ObjectReadError);
      await expect(getObject('companies/attributes')).rejects.toThrow(
        ObjectReadError
      );
      expect(mockGet).not.toHaveBeenCalled();
    });

    it('maps 403 and 404 responses to safe ObjectReadError without leaking raw upstream data', async () => {
      mockGet.mockRejectedValueOnce({
        response: {
          status: 403,
          data: { secret: 'Bearer super-secret-token' },
        },
      });

      await expect(listObjects()).rejects.toMatchObject({
        name: 'ObjectReadError',
        status: 403,
      });

      mockGet.mockRejectedValueOnce({
        response: {
          status: 404,
          data: { message: 'internal detail' },
        },
      });

      await expect(getObject('nonexistent_object')).rejects.toMatchObject({
        name: 'ObjectReadError',
        status: 404,
      });
    });

    it('throws 502 ObjectReadError on malformed upstream payload', async () => {
      mockGet.mockResolvedValueOnce({ data: { unexpected: true } });

      await expect(listObjects()).rejects.toMatchObject({
        name: 'ObjectReadError',
        status: 502,
      });
    });
  });

  describe('Tool definitions and formatters', () => {
    it('exposes read-only, idempotent annotations on objects_list and objects_get', () => {
      const byName = new Map(objectToolDefinitions.map((d) => [d.name, d]));
      for (const name of ['objects_list', 'objects_get']) {
        const def = byName.get(name);
        expect(def, name).toBeDefined();
        expect(def?.annotations).toMatchObject({
          readOnlyHint: true,
          idempotentHint: true,
          destructiveHint: false,
        });
      }
    });

    it('formats objects list and single object concisely and falls back safely on invalid input', () => {
      const listText = formatObjectsListResult({
        data: [
          {
            object_id: 'obj_1',
            workspace_id: 'ws_1',
            api_slug: 'subscriptions',
            singular_noun: 'Subscription',
            plural_noun: 'Subscriptions',
            created_at: '2025-01-01T00:00:00.000Z',
          },
        ],
      });
      expect(listText).toContain('Found 1 object(s):');
      expect(listText).toContain(
        'Subscriptions (slug: subscriptions, id: obj_1)'
      );

      expect(formatObjectsListResult({ data: [] })).toBe('Found 0 objects.');
      expect(formatObjectsListResult(null).toLowerCase()).toContain('error');

      const detailText = formatObjectGetResult({
        data: {
          object_id: 'obj_1',
          workspace_id: 'ws_1',
          api_slug: 'subscriptions',
          singular_noun: 'Subscription',
          plural_noun: 'Subscriptions',
          created_at: '2025-01-01T00:00:00.000Z',
        },
      });
      expect(detailText).toContain('Object: Subscriptions');
      expect(detailText).toContain('API slug: subscriptions');
      expect(detailText).toContain('Object ID: obj_1');
      expect(formatObjectGetResult(null).toLowerCase()).toContain('error');
    });
  });

  describe('Dispatcher execution', () => {
    it('executes objects_list through executeToolRequest with validated structuredContent', async () => {
      mockGet.mockResolvedValueOnce({
        data: { data: [STANDARD_COMPANY_OBJECT, CUSTOM_SUBSCRIPTION_OBJECT] },
      });

      const res = await executeToolRequest({
        method: 'tools/call',
        params: { name: 'objects_list', arguments: {} },
      });

      expect(res.isError).toBe(false);
      expect(res.structuredContent).toMatchObject({
        count: 2,
        next_cursor: null,
        pagination: { supported: false, truncated: false },
      });
      expect(
        (
          res.structuredContent as { data: Array<{ api_slug: string }> }
        ).data.map((o) => o.api_slug)
      ).toEqual(['companies', 'subscriptions']);
    });

    it('executes objects_get through executeToolRequest and surfaces 404 as structured error', async () => {
      mockGet.mockRejectedValueOnce({
        response: { status: 404, data: { message: 'Not found' } },
      });

      const res = await executeToolRequest({
        method: 'tools/call',
        params: { name: 'objects_get', arguments: { object: 'missing_obj' } },
      });

      expect(res.isError).toBe(true);
      expect(res.structuredContent).toMatchObject({
        error: {
          code: 'NOT_FOUND',
          retryable: false,
        },
      });
    });

    it('rejects missing object argument on objects_get', async () => {
      await expect(objectToolConfigs.objects_get.handler({})).rejects.toThrow(
        ObjectReadError
      );
    });
  });
});
