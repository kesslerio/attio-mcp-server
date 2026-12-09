import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  DEFAULT_MULTI_VALUE_TRUNCATE_AT,
  truncateRecordMultiValueAttributes,
} from '@/utils/record-truncation.js';
import {
  OptimisticConcurrencyError,
  checkExpectedValues,
} from '@/utils/optimistic-concurrency.js';
import {
  isAutomatedEmailAddress,
  isAutomatedEmailMessage,
  listEmailMetadata,
  searchEmailBodies,
} from '@/services/emails/email-body-adapter.js';
import { getRecordDetailsConfig } from '@/handlers/tool-configs/universal/core/record-details-operations.js';
import { updateRecordConfig } from '@/handlers/tool-configs/universal/core/crud-operations.js';
import { searchRecordsConfig } from '@/handlers/tool-configs/universal/core/search-operations.js';
import { buildStructuredToolResult } from '@/handlers/tools/result-contract.js';
import * as sharedHandlers from '@/handlers/tool-configs/universal/shared-handlers.js';
import * as attioClientModule from '@/api/attio-client.js';
import { getRecordDetailsSchema } from '@/handlers/tool-configs/universal/schemas/core-schemas.js';

const UUID_1 = '550e8400-e29b-41d4-a716-446655440001';
const UUID_2 = '550e8400-e29b-41d4-a716-446655440002';
const UUID_3 = '550e8400-e29b-41d4-a716-446655440003';

function makeCompanyRecord(id: string, name: string, tagCount = 2) {
  return {
    id: { workspace_id: 'ws-1', object_id: 'companies', record_id: id },
    values: {
      name: [{ value: name }],
      tags: Array.from({ length: tagCount }, (_, i) => ({
        value: `tag-${i + 1}`,
      })),
    },
  };
}

describe('v3.1 features (#1459, #1460, #1461, #1462)', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    delete process.env.ATTIO_EMAIL_BRIDGE_URL;
    delete process.env.ATTIO_EMAIL_BRIDGE_TOKEN;
  });

  describe('#1460: multi-value attribute truncation (truncate_at + full_value_counts)', () => {
    it('omits full_value_counts when no attribute exceeds default cap (20)', () => {
      const rec = makeCompanyRecord(UUID_1, 'Acme', 20);
      const out = truncateRecordMultiValueAttributes(rec);
      expect(out).toBe(rec);
      expect('full_value_counts' in out).toBe(false);
    });

    it('truncates arrays over default cap and records exact full_value_counts', () => {
      const rec = makeCompanyRecord(UUID_1, 'Acme', 45);
      const out = truncateRecordMultiValueAttributes(rec) as typeof rec & {
        full_value_counts?: Record<string, number>;
      };
      expect(out.values.tags).toHaveLength(DEFAULT_MULTI_VALUE_TRUNCATE_AT);
      expect(out.values.name).toHaveLength(1);
      expect(out.full_value_counts).toEqual({ tags: 45 });
    });

    it('honors explicit truncate_at override on records_get_details and records_search', async () => {
      const rec = makeCompanyRecord(UUID_1, 'Acme', 35);
      vi.spyOn(sharedHandlers, 'handleUniversalGetDetails').mockResolvedValue(
        rec as never
      );
      vi.spyOn(sharedHandlers, 'handleUniversalSearchPage').mockResolvedValue({
        data: [rec],
        next_cursor: null,
        pagination: { supported: true, truncated: false },
      } as never);

      const defaultDetails = await getRecordDetailsConfig.handler({
        resource_type: 'companies',
        record_id: UUID_1,
      });
      const defaultResult = buildStructuredToolResult(
        getRecordDetailsConfig,
        defaultDetails,
        { resource_type: 'companies', record_id: UUID_1 }
      );
      expect(
        (
          defaultResult.structuredContent as {
            data: {
              values: { tags: unknown[] };
              full_value_counts: Record<string, number>;
            };
          }
        ).data.values.tags
      ).toHaveLength(20);
      expect(
        (
          defaultResult.structuredContent as {
            data: { full_value_counts: Record<string, number> };
          }
        ).data.full_value_counts
      ).toEqual({ tags: 35 });

      const fullDetails = await getRecordDetailsConfig.handler({
        resource_type: 'companies',
        record_id: UUID_1,
        truncate_at: 50,
      });
      expect(
        (
          fullDetails as {
            values: { tags: unknown[] };
            full_value_counts?: unknown;
          }
        ).values.tags
      ).toHaveLength(35);
      expect('full_value_counts' in (fullDetails as object)).toBe(false);

      const searchPage = await searchRecordsConfig.handler({
        resource_type: 'companies',
        query: 'Acme',
        truncate_at: 5,
      });
      const firstHit = (
        searchPage as {
          data: Array<{
            values: { tags: unknown[] };
            full_value_counts?: Record<string, number>;
          }>;
        }
      ).data[0];
      expect(firstHit.values.tags).toHaveLength(5);
      expect(firstHit.full_value_counts).toEqual({ tags: 35 });
    });
  });

  describe('#1461: batch record fetches (record_ids) in records_get_details', () => {
    it('keeps getRecordDetailsSchema free of top-level oneOf/anyOf/allOf', () => {
      expect(getRecordDetailsSchema).not.toHaveProperty('oneOf');
      expect(getRecordDetailsSchema).not.toHaveProperty('anyOf');
      expect(getRecordDetailsSchema).not.toHaveProperty('allOf');
    });

    it('fetches multiple IDs, truncates multi-value attrs, and surfaces partial 404 missing_ids', async () => {
      const rec1 = makeCompanyRecord(UUID_1, 'Acme', 25);
      const rec3 = makeCompanyRecord(UUID_3, 'Linear', 3);

      vi.spyOn(sharedHandlers, 'handleUniversalGetDetails').mockImplementation(
        async (params) => {
          if (params.record_id === UUID_1) return rec1 as never;
          if (params.record_id === UUID_3) return rec3 as never;
          const err = Object.assign(new Error('Record not found'), {
            status: 404,
          });
          throw err;
        }
      );

      const raw = await getRecordDetailsConfig.handler({
        resource_type: 'companies',
        record_ids: [UUID_1, UUID_2, UUID_3],
      });

      const structured = buildStructuredToolResult(
        getRecordDetailsConfig,
        raw,
        { resource_type: 'companies', record_ids: [UUID_1, UUID_2, UUID_3] }
      );
      expect(structured.isError).toBe(false);
      const body = structured.structuredContent as {
        data: Array<{
          id: { record_id: string };
          values: { tags: unknown[] };
          full_value_counts?: Record<string, number>;
        }>;
        count: number;
        missing_ids: string[];
      };
      expect(body.count).toBe(2);
      expect(body.data.map((r) => r.id.record_id)).toEqual([UUID_1, UUID_3]);
      expect(body.data[0].values.tags).toHaveLength(20);
      expect(body.data[0].full_value_counts).toEqual({ tags: 25 });
      expect(body.data[1].full_value_counts).toBeUndefined();
      expect(body.missing_ids).toEqual([UUID_2]);
    });

    it('rejects missing both record_id and record_ids, and rejects passing both', async () => {
      await expect(
        getRecordDetailsConfig.handler({
          resource_type: 'companies',
        })
      ).rejects.toThrow(/record_id/i);

      await expect(
        getRecordDetailsConfig.handler({
          resource_type: 'companies',
          record_id: UUID_1,
          record_ids: [UUID_2],
        })
      ).rejects.toThrow(/either record_id or record_ids/i);
    });
  });

  describe('#1459: optimistic concurrency (expected_values) on records_update', () => {
    it('detects matching and drifted Attio attribute values across scalars, status, and arrays', () => {
      const currentValues = {
        name: [{ value: 'Acme Corp' }],
        stage: [{ status: { title: 'Negotiation' } }],
        arr: [{ currency_value: 50000 }],
        domains: [{ domain: 'acme.com' }],
      };

      expect(
        checkExpectedValues(currentValues, {
          name: 'Acme Corp',
          stage: 'Negotiation',
          arr: 50000,
          domains: ['acme.com'],
        })
      ).toEqual([]);

      const drifted = checkExpectedValues(currentValues, {
        name: 'Acme Corp',
        stage: 'Discovery',
        arr: 25000,
      });
      expect(drifted.map((d) => d.attribute)).toEqual(['stage', 'arr']);
    });

    it('aborts records_update with OptimisticConcurrencyError (409) before calling update when values drifted', async () => {
      vi.spyOn(sharedHandlers, 'handleUniversalGetDetails').mockResolvedValue(
        makeCompanyRecord(UUID_1, 'Acme Renamed') as never
      );
      const updateSpy = vi
        .spyOn(sharedHandlers, 'handleUniversalUpdate')
        .mockResolvedValue(
          makeCompanyRecord(UUID_1, 'Should Not Run') as never
        );

      await expect(
        updateRecordConfig.handler({
          resource_type: 'companies',
          record_id: UUID_1,
          record_data: { name: 'New Name' },
          expected_values: { name: 'Acme Original' },
        })
      ).rejects.toThrow(OptimisticConcurrencyError);

      expect(updateSpy).not.toHaveBeenCalled();
    });

    it('proceeds with records_update when expected_values matches or is omitted', async () => {
      vi.spyOn(sharedHandlers, 'handleUniversalGetDetails').mockResolvedValue(
        makeCompanyRecord(UUID_1, 'Acme Original') as never
      );
      const updated = makeCompanyRecord(UUID_1, 'Acme Updated');
      const updateSpy = vi
        .spyOn(sharedHandlers, 'handleUniversalUpdate')
        .mockResolvedValue(updated as never);

      const res = await updateRecordConfig.handler({
        resource_type: 'companies',
        record_id: UUID_1,
        record_data: { name: 'Acme Updated' },
        expected_values: { name: 'Acme Original' },
      });

      expect(updateSpy).toHaveBeenCalledTimes(1);
      expect(res.id.record_id).toBe(UUID_1);
    });
  });

  describe('#1462: exclude_automated_participants on email tools', () => {
    beforeEach(() => {
      process.env.ATTIO_EMAIL_BRIDGE_URL = 'https://bridge.example.com';
      process.env.ATTIO_EMAIL_BRIDGE_TOKEN = 'test-bridge-token';
    });

    it('identifies automated senders and notetakers while preserving human threads', () => {
      expect(isAutomatedEmailAddress('no-reply@stripe.com')).toBe(true);
      expect(
        isAutomatedEmailAddress(
          'GitHub Notifications <notifications@github.com>'
        )
      ).toBe(true);
      expect(isAutomatedEmailAddress('fred@fireflies.ai')).toBe(true);
      expect(isAutomatedEmailAddress('meet@fathom.video')).toBe(true);
      expect(isAutomatedEmailAddress('alice@acme.com')).toBe(false);

      // Automated-only sender excluded
      expect(
        isAutomatedEmailMessage({
          from: 'no-reply@billing.acme.com',
          to: ['owner@shapescale.com'],
        })
      ).toBe(true);

      // Human sender with CC'd notetaker bot preserved (mixed human+bot)
      expect(
        isAutomatedEmailMessage({
          from: 'alice@acme.com',
          to: ['owner@shapescale.com', 'fred@fireflies.ai'],
        })
      ).toBe(false);
    });

    it('filters listEmailMetadata only when exclude_automated_participants is true', async () => {
      const mockGet = vi.fn().mockResolvedValue({
        data: {
          data: [
            {
              id: { email_id: 'e-human' },
              subject: 'Q1 Renewal',
              from: 'alice@acme.com',
              to: ['owner@shapescale.com', 'fred@fireflies.ai'],
              sent_at: '2026-12-08T10:00:00Z',
            },
            {
              id: { email_id: 'e-noreply' },
              subject: 'Invoice Paid',
              from: 'no-reply@stripe.com',
              to: ['owner@shapescale.com'],
              sent_at: '2026-12-08T09:00:00Z',
            },
            {
              id: { email_id: 'e-bot' },
              subject: 'Call Summary',
              from: 'fred@fireflies.ai',
              to: ['owner@shapescale.com'],
              sent_at: '2026-12-08T08:00:00Z',
            },
          ],
        },
      });
      vi.spyOn(attioClientModule, 'createAttioClient').mockReturnValue({
        get: mockGet,
      } as never);

      const defaultRes = await listEmailMetadata({ limit: 10 });
      expect(defaultRes.data.map((e) => e.email_id)).toEqual([
        'e-human',
        'e-noreply',
        'e-bot',
      ]);

      const filteredRes = await listEmailMetadata({
        limit: 10,
        exclude_automated_participants: true,
      });
      expect(filteredRes.data.map((e) => e.email_id)).toEqual(['e-human']);
    });

    it('filters searchEmailBodies and forwards exclude_automated_participants flag to bridge', async () => {
      const fetchMock = vi.fn().mockResolvedValue({
        ok: true,
        status: 200,
        json: async () => ({
          data: [
            {
              message_id: 'm-human',
              subject: 'Pricing follow-up',
              from: 'bob@customer.com',
              to: ['owner@shapescale.com', 'assistant@otter.ai'],
              sent_at: '2026-12-08T11:00:00Z',
              body_text: 'Let us proceed with the annual plan.',
            },
            {
              message_id: 'm-bot',
              subject: 'Otter summary',
              from: 'assistant@otter.ai',
              to: ['owner@shapescale.com'],
              sent_at: '2026-12-08T10:30:00Z',
              body_text: 'Automated transcript summary.',
            },
          ],
        }),
      });
      vi.stubGlobal('fetch', fetchMock);

      const res = await searchEmailBodies({
        query: 'annual plan',
        exclude_automated_participants: true,
      });
      expect(res.data.map((m) => m.message_id)).toEqual(['m-human']);

      const sentBody = JSON.parse(
        String(fetchMock.mock.calls[0]?.[1]?.body ?? '{}')
      ) as Record<string, unknown>;
      expect(sentBody.exclude_automated_participants).toBe(true);
    });
  });
});
