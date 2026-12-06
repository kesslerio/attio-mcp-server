import { afterEach, describe, expect, it, vi } from 'vitest';
import type { RecordMergePlan } from '@/services/merge/record-merge-planner.js';

const { executeRecordMerge, loadRecordMergePlan } = vi.hoisted(() => ({
  executeRecordMerge: vi.fn(),
  loadRecordMergePlan: vi.fn(),
}));

vi.mock('@/services/merge/record-merge-executor.js', () => ({
  executeRecordMerge,
  loadRecordMergePlan,
}));

import {
  mergeRecordsConfig,
  mergeRecordsDefinition,
} from '@/handlers/tool-configs/universal/core/merge-operations.js';

const PRIMARY_ID = '11111111-1111-4111-8111-111111111111';
const LEFTOVER_ID = '22222222-2222-4222-8222-222222222222';

const plan = {
  primary_record_id: PRIMARY_ID,
  leftover_record_id: LEFTOVER_ID,
  fills: [],
  conflicts: [],
  dangerous_fills: [],
  linked_mismatches: [],
  requires_linked_mismatch_override: false,
  flagged_attribute_slugs: [],
  fingerprint: 'fingerprint',
} as RecordMergePlan;

describe('records_merge tool surface', () => {
  afterEach(() => {
    vi.resetAllMocks();
  });

  it.each(['deals', 'people', 'companies'] as const)(
    'defaults to dry-run for %s and does not invoke execute',
    async (resourceType) => {
      loadRecordMergePlan.mockResolvedValueOnce(plan);

      const result = await mergeRecordsConfig.handler({
        resource_type: resourceType,
        record_id: PRIMARY_ID,
        secondary_record_id: LEFTOVER_ID,
      });

      expect(result).toMatchObject({ mode: 'dry_run', plan });
      expect(loadRecordMergePlan).toHaveBeenCalledWith(
        resourceType,
        PRIMARY_ID,
        LEFTOVER_ID
      );
      expect(executeRecordMerge).not.toHaveBeenCalled();
      expect(mergeRecordsConfig.formatResult(result)).toEqual(
        expect.any(String)
      );
    }
  );

  it('documents synced interaction portability in people dry-run message', async () => {
    loadRecordMergePlan.mockResolvedValueOnce(plan);

    const result = await mergeRecordsConfig.handler({
      resource_type: 'people',
      record_id: PRIMARY_ID,
      secondary_record_id: LEFTOVER_ID,
    });

    expect(result.mode).toBe('dry_run');
    if (result.mode === 'dry_run') {
      expect(result.message).toContain(
        'synced email and calendar interactions'
      );
    }
  });

  it('requires confirm true when dry_run is false', async () => {
    await expect(
      mergeRecordsConfig.handler({
        resource_type: 'people',
        record_id: PRIMARY_ID,
        secondary_record_id: LEFTOVER_ID,
        dry_run: false,
      })
    ).rejects.toThrow('confirm');
    expect(loadRecordMergePlan).not.toHaveBeenCalled();
    expect(executeRecordMerge).not.toHaveBeenCalled();
  });

  it('rejects self-merge and malformed ids before loading records', async () => {
    await expect(
      mergeRecordsConfig.handler({
        resource_type: 'deals',
        record_id: 'not-a-uuid',
        secondary_record_id: LEFTOVER_ID,
      })
    ).rejects.toThrow('valid UUID');

    await expect(
      mergeRecordsConfig.handler({
        resource_type: 'companies',
        record_id: PRIMARY_ID,
        secondary_record_id: PRIMARY_ID,
      })
    ).rejects.toThrow('itself');
    expect(loadRecordMergePlan).not.toHaveBeenCalled();
  });

  it('rejects type-mismatched flat arguments before loading records', async () => {
    await expect(
      mergeRecordsConfig.handler({
        resource_type: 'deals',
        record_id: PRIMARY_ID,
        secondary_record_id: LEFTOVER_ID,
        dry_run: 'false' as unknown as boolean,
        confirm: true,
      })
    ).rejects.toThrow('dry_run must be a boolean');
    expect(loadRecordMergePlan).not.toHaveBeenCalled();
  });

  it.each(['tasks', 'lists', 'notes', 'records'] as const)(
    'refuses unsupported resource_type %s without calling the merge service',
    async (resourceType) => {
      await expect(
        mergeRecordsConfig.handler({
          resource_type: resourceType,
          record_id: PRIMARY_ID,
          secondary_record_id: LEFTOVER_ID,
        })
      ).rejects.toThrow('not available on this object');
      expect(loadRecordMergePlan).not.toHaveBeenCalled();
      expect(executeRecordMerge).not.toHaveBeenCalled();
    }
  );

  it('supports custom object slugs in dry-run mode and refuses unsafe identifiers', async () => {
    loadRecordMergePlan.mockResolvedValueOnce(plan);
    const result = await mergeRecordsConfig.handler({
      resource_type: 'custom_widget',
      record_id: PRIMARY_ID,
      secondary_record_id: LEFTOVER_ID,
    });
    expect(result).toMatchObject({ mode: 'dry_run', plan });
    expect(loadRecordMergePlan).toHaveBeenCalledWith(
      'custom_widget',
      PRIMARY_ID,
      LEFTOVER_ID
    );
    expect(executeRecordMerge).not.toHaveBeenCalled();

    await expect(
      mergeRecordsConfig.handler({
        resource_type: '../bad',
        record_id: PRIMARY_ID,
        secondary_record_id: LEFTOVER_ID,
      })
    ).rejects.toThrow();
  });

  it('requires plan_fingerprint to execute so freshness cannot be skipped', async () => {
    await expect(
      mergeRecordsConfig.handler({
        resource_type: 'companies',
        record_id: PRIMARY_ID,
        secondary_record_id: LEFTOVER_ID,
        dry_run: false,
        confirm: true,
      })
    ).rejects.toThrow('plan_fingerprint');
    expect(executeRecordMerge).not.toHaveBeenCalled();
  });

  it.each(['deals', 'people', 'companies'] as const)(
    'passes explicit execute choices for %s through the dual gate',
    async (resourceType) => {
      executeRecordMerge.mockResolvedValueOnce({
        mode: 'complete',
        status: 200,
        new_record_id: '33333333-3333-4333-8333-333333333333',
        original_record_ids: [PRIMARY_ID, LEFTOVER_ID],
        warning: 'old ids are unreadable',
        plan,
      });

      const result = await mergeRecordsConfig.handler({
        resource_type: resourceType,
        record_id: PRIMARY_ID,
        secondary_record_id: LEFTOVER_ID,
        dry_run: false,
        confirm: true,
        keep_from_leftover: ['website'],
        skip_leftover_attributes: ['consent_to_contact'],
        override_linked_mismatch: true,
        plan_fingerprint: plan.fingerprint,
      });

      expect(result).toMatchObject({ mode: 'complete', status: 200 });
      expect(executeRecordMerge).toHaveBeenCalledWith({
        resource_type: resourceType,
        primary_record_id: PRIMARY_ID,
        leftover_record_id: LEFTOVER_ID,
        keep_from_leftover: ['website'],
        skip_leftover_attributes: ['consent_to_contact'],
        override_linked_mismatch: true,
        plan_fingerprint: plan.fingerprint,
      });
    }
  );

  it('marks the definition as statically destructive, advertises deals/people/companies, and avoids forbidden schema combinators', () => {
    expect(mergeRecordsDefinition.annotations).toMatchObject({
      destructiveHint: true,
    });
    expect(mergeRecordsDefinition.facts.operation.resourceTypes).toEqual([
      'deals',
      'people',
      'companies',
    ]);
    expect(mergeRecordsDefinition.facts.operation.customObjectSlugs).toBe(true);
    expect(mergeRecordsDefinition.description).toContain('plan_fingerprint');
    expect(mergeRecordsDefinition.description).toContain('Custom objects');
    expect(mergeRecordsDefinition.inputSchema).not.toHaveProperty('oneOf');
    expect(mergeRecordsDefinition.inputSchema).not.toHaveProperty('allOf');
    expect(mergeRecordsDefinition.inputSchema).not.toHaveProperty('anyOf');
  });

  it('formats a 202 result as a wait response without polling', () => {
    const result = {
      mode: 'wait' as const,
      status: 202 as const,
      new_record_id: '33333333-3333-4333-8333-333333333333',
      original_record_ids: [PRIMARY_ID, LEFTOVER_ID],
      warning: 'old ids are unreadable',
      message: 'Do not poll here',
      plan,
    };

    expect(mergeRecordsConfig.formatResult(result)).toContain(
      'Do not poll here'
    );
    expect(mergeRecordsConfig.formatResult(result)).toContain(
      '33333333-3333-4333-8333-333333333333'
    );
    expect(mergeRecordsConfig.formatResult(result).trim().startsWith('{')).toBe(
      false
    );
  });
});
