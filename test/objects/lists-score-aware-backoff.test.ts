import { afterEach, describe, expect, it, vi } from 'vitest';
import * as lazyClient from '@/api/lazy-client.js';
import { getLists } from '@/objects/lists/base.js';
import {
  addRecordToList,
  getListEntries,
  removeRecordFromList,
  updateListEntry,
} from '@/objects/lists/entries.js';
import {
  advancedFilterListEntries,
  filterListEntries,
  filterListEntriesByParent,
  filterListEntriesByParentId,
} from '@/objects/lists/filtering.js';
import { getRecordListMemberships } from '@/objects/lists/membership.js';
import { searchLists } from '@/objects/lists/search.js';
import type { RetryAttemptInfo, RetryConfig } from '@/api/operations/retry.js';
import { CompanyMockFactory } from '@test/utils/mock-factories/index.js';

const FAST_RETRY: Partial<RetryConfig> = {
  maxRetries: 3,
  initialDelay: 1,
  maxDelay: 5,
  maxRetryAfterDelay: 10,
  rateLimitMinDelay: 1,
};

function make429Error(retryAfter?: string) {
  return {
    message: 'Rate limit exceeded',
    response: {
      status: 429,
      statusText: 'Too Many Requests',
      headers: retryAfter !== undefined ? { 'Retry-After': retryAfter } : {},
    },
  };
}

function makeRawEntries(count: number, offset: number = 0) {
  return Array.from({ length: count }, (_, idx) => ({
    id: { entry_id: `entry-${offset + idx}` },
    parent_record_id: `rec-${offset + idx}`,
    parent_object: 'companies',
    entry_values: {},
    created_at: '2026-01-01T00:00:00Z',
  }));
}

function makeRawLists(count: number) {
  return Array.from({ length: count }, (_, idx) => ({
    id: { list_id: `list-${idx}`, workspace_id: 'ws-1' },
    name: `Pipeline List ${idx}`,
    title: `Pipeline List ${idx}`,
    api_slug: `pipeline_list_${idx}`,
    object_slug: 'companies',
    description: 'Workspace list',
  }));
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('score-aware list read backoff and adaptive pagination (#1149)', () => {
  describe('getLists and searchLists', () => {
    it('steps down large limit on 429 and marks truncated=true when reduced page is full', async () => {
      const retryEvents: RetryAttemptInfo[] = [];
      const api = {
        get: vi
          .fn()
          .mockRejectedValueOnce(make429Error('0.005'))
          .mockResolvedValueOnce({ data: { data: makeRawLists(25) } }),
      };
      vi.spyOn(lazyClient, 'getLazyAttioClient').mockReturnValue(api as never);

      const lists = await getLists(undefined, 100, {
        ...FAST_RETRY,
        onRetry: (info) => retryEvents.push(info),
      });

      expect(api.get).toHaveBeenCalledTimes(2);
      expect(api.get).toHaveBeenNthCalledWith(1, '/lists?limit=100');
      expect(api.get).toHaveBeenNthCalledWith(2, '/lists?limit=25');
      expect(lists).toHaveLength(25);
      expect((lists as { truncated?: boolean }).truncated).toBe(true);
      expect(retryEvents).toHaveLength(1);
      expect(retryEvents[0]).toMatchObject({
        statusCode: 429,
        retryAfterMs: 5,
      });
    });

    it('marks truncated=false when stepped-down page returns fewer items than reduced limit', async () => {
      const api = {
        get: vi
          .fn()
          .mockRejectedValueOnce(make429Error('0.002'))
          .mockResolvedValueOnce({ data: { data: makeRawLists(12) } }),
      };
      vi.spyOn(lazyClient, 'getLazyAttioClient').mockReturnValue(api as never);

      const lists = await getLists(undefined, 100, FAST_RETRY);

      expect(api.get).toHaveBeenNthCalledWith(2, '/lists?limit=25');
      expect(lists).toHaveLength(12);
      expect((lists as { truncated?: boolean }).truncated).toBe(false);
    });

    it('propagates truncated=true through searchLists after rate-limited step-down', async () => {
      const api = {
        get: vi
          .fn()
          .mockRejectedValueOnce(make429Error('0.002'))
          .mockResolvedValueOnce({ data: { data: makeRawLists(25) } }),
      };
      vi.spyOn(lazyClient, 'getLazyAttioClient').mockReturnValue(api as never);

      const results = await searchLists('Pipeline', 10, 0, FAST_RETRY);

      expect(results).toHaveLength(10);
      expect((results as { truncated?: boolean }).truncated).toBe(true);
    });
  });

  describe('getListEntries', () => {
    it('chunks large entry queries after 429 without dropping entries (P3)', async () => {
      const seenPayloads: Array<{ limit: number; offset: number }> = [];
      const api = {
        post: vi.fn(
          async (_path: string, body: { limit: number; offset: number }) => {
            seenPayloads.push({ limit: body.limit, offset: body.offset });
            if (seenPayloads.length === 1) {
              throw make429Error('0.005');
            }
            return {
              data: { data: makeRawEntries(body.limit, body.offset) },
            };
          }
        ),
      };
      vi.spyOn(lazyClient, 'getLazyAttioClient').mockReturnValue(api as never);

      const entries = await getListEntries(
        'list-1',
        60,
        0,
        undefined,
        FAST_RETRY
      );

      expect(entries).toHaveLength(60);
      expect(entries[0].id?.entry_id).toBe('entry-0');
      expect(entries[59].id?.entry_id).toBe('entry-59');
      expect(seenPayloads).toEqual([
        { limit: 60, offset: 0 },
        { limit: 25, offset: 0 },
        { limit: 25, offset: 25 },
        { limit: 10, offset: 50 },
      ]);
    });

    it('steps chunk size down further on repeated 429 and stops cleanly on short page', async () => {
      const seenPayloads: Array<{ limit: number; offset: number }> = [];
      const api = {
        post: vi.fn(
          async (_path: string, body: { limit: number; offset: number }) => {
            seenPayloads.push({ limit: body.limit, offset: body.offset });
            if (seenPayloads.length <= 2) {
              throw make429Error('0.002');
            }
            if (body.offset === 0) {
              return { data: { data: makeRawEntries(body.limit, 0) } };
            }
            // Only 5 more items exist in the list
            return { data: { data: makeRawEntries(5, body.offset) } };
          }
        ),
      };
      vi.spyOn(lazyClient, 'getLazyAttioClient').mockReturnValue(api as never);

      const entries = await getListEntries(
        'list-1',
        50,
        0,
        undefined,
        FAST_RETRY
      );

      expect(seenPayloads).toEqual([
        { limit: 50, offset: 0 },
        { limit: 25, offset: 0 },
        { limit: 12, offset: 0 },
        { limit: 12, offset: 12 },
      ]);
      expect(entries).toHaveLength(17);
    });

    it('throws instead of returning partial entries when retries are exhausted mid-recovery', async () => {
      const error429 = make429Error('0.002');
      const api = {
        post: vi
          .fn()
          .mockRejectedValueOnce(error429) // initial 60 -> 429 (retry 1)
          .mockResolvedValueOnce({ data: { data: makeRawEntries(25, 0) } }) // chunk 1 ok
          .mockRejectedValueOnce(error429) // chunk 2 -> 429 (retry 2)
          .mockRejectedValueOnce(error429), // chunk 2 retry -> 429 (exhausted)
      };
      vi.spyOn(lazyClient, 'getLazyAttioClient').mockReturnValue(api as never);

      await expect(
        getListEntries('list-1', 60, 0, undefined, {
          ...FAST_RETRY,
          maxRetries: 2,
        })
      ).rejects.toBe(error429);
    });
  });

  describe('filterListEntries, advancedFilterListEntries, and parent filters', () => {
    it('recovers filterListEntries from 429 with chunked pagination', async () => {
      const seenLimits: number[] = [];
      const api = {
        post: vi.fn(
          async (_path: string, body: { limit: number; offset: number }) => {
            seenLimits.push(body.limit);
            if (seenLimits.length === 1) {
              throw make429Error('0.002');
            }
            return { data: { data: makeRawEntries(body.limit, body.offset) } };
          }
        ),
      };
      vi.spyOn(lazyClient, 'getLazyAttioClient').mockReturnValue(api as never);

      const entries = await filterListEntries(
        'list-1',
        'stage',
        'equals',
        'Qualified',
        30,
        0,
        FAST_RETRY
      );

      expect(entries).toHaveLength(30);
      expect(seenLimits).toEqual([30, 15, 15]);
    });

    it('recovers advancedFilterListEntries from 429 with chunked pagination', async () => {
      const seenLimits: number[] = [];
      const api = {
        post: vi.fn(
          async (_path: string, body: { limit: number; offset: number }) => {
            seenLimits.push(body.limit);
            if (seenLimits.length === 1) {
              throw make429Error('0.002');
            }
            return { data: { data: makeRawEntries(body.limit, body.offset) } };
          }
        ),
      };
      vi.spyOn(lazyClient, 'getLazyAttioClient').mockReturnValue(api as never);

      const entries = await advancedFilterListEntries(
        'list-1',
        {
          filters: [
            {
              attribute: { slug: 'stage' },
              condition: 'equals',
              value: 'Active',
            },
          ],
          matchAny: false,
        },
        40,
        0,
        FAST_RETRY
      );

      expect(entries).toHaveLength(40);
      expect(seenLimits).toEqual([40, 20, 20]);
    });

    it('recovers filterListEntriesByParent and filterListEntriesByParentId from 429', async () => {
      const seenPayloads: Array<{
        limit: number;
        offset: number;
        path: unknown;
      }> = [];
      const api = {
        post: vi.fn(
          async (
            _path: string,
            body: { limit: number; offset: number; path: unknown }
          ) => {
            seenPayloads.push({
              limit: body.limit,
              offset: body.offset,
              path: body.path,
            });
            if (seenPayloads.length === 1) {
              throw make429Error('0.002');
            }
            return { data: { data: makeRawEntries(body.limit, body.offset) } };
          }
        ),
      };
      vi.spyOn(lazyClient, 'getLazyAttioClient').mockReturnValue(api as never);

      const byParent = await filterListEntriesByParent(
        'list-1',
        'companies',
        'name',
        'contains',
        'Acme',
        30,
        0,
        FAST_RETRY
      );
      expect(byParent).toHaveLength(30);
      expect(seenPayloads.map((p) => [p.limit, p.offset])).toEqual([
        [30, 0],
        [15, 0],
        [15, 15],
      ]);

      seenPayloads.length = 0;
      const byParentId = await filterListEntriesByParentId(
        'list-1',
        'rec-123',
        20,
        0,
        FAST_RETRY
      );
      expect(byParentId).toHaveLength(20);
      expect(seenPayloads.map((p) => [p.limit, p.offset])).toEqual([
        [20, 0],
        [10, 0],
        [10, 10],
      ]);
    });
  });

  describe('getRecordListMemberships', () => {
    it('retries 429 responses and returns memberships cleanly', async () => {
      const recordId = '550e8400-e29b-41d4-a716-446655440000';
      const api = {
        get: vi
          .fn()
          .mockRejectedValueOnce(make429Error('0.002'))
          .mockResolvedValueOnce({
            data: {
              data: [
                {
                  id: { entry_id: 'entry-1' },
                  list_id: 'list-1',
                  list: { name: 'VIPs' },
                },
              ],
            },
          }),
      };
      vi.spyOn(lazyClient, 'getLazyAttioClient').mockReturnValue(api as never);

      const memberships = await getRecordListMemberships(
        recordId,
        'companies',
        false,
        5,
        FAST_RETRY
      );

      expect(api.get).toHaveBeenCalledTimes(2);
      expect(memberships).toEqual([
        {
          listId: 'list-1',
          listName: 'VIPs',
          entryId: 'entry-1',
          entryValues: undefined,
        },
      ]);
      expect((memberships as { truncated?: boolean }).truncated).toBe(false);
    });
  });

  describe('mutation safety under 429 (P1)', () => {
    it('never retries list mutations on 429 even when Retry-After is present', async () => {
      const id = CompanyMockFactory.create().id.record_id;
      const error429 = make429Error('0.001');

      const api = {
        post: vi.fn().mockRejectedValue(error429),
        patch: vi.fn().mockRejectedValue(error429),
        delete: vi.fn().mockRejectedValue(error429),
      };
      vi.spyOn(lazyClient, 'getLazyAttioClient').mockReturnValue(api as never);

      await expect(addRecordToList(id, id, 'companies')).rejects.toBe(error429);
      await expect(updateListEntry(id, id, { stage: 'New' })).rejects.toBe(
        error429
      );
      await expect(removeRecordFromList(id, id)).rejects.toBe(error429);

      expect(api.post).toHaveBeenCalledOnce();
      expect(api.patch).toHaveBeenCalledOnce();
      expect(api.delete).toHaveBeenCalledOnce();
    });
  });
});
