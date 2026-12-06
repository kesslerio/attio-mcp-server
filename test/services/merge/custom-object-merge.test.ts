import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AttioRecord } from '@/types/attio.js';
import {
  assertSupportedMergeResourceType,
  getMergePolicy,
  isSupportedMergeResourceType,
} from '@/services/merge/merge-policy.js';
import {
  assertRecordMergePlanFresh,
  buildRecordMergePlan,
  validateRecordMergeChoices,
} from '@/services/merge/record-merge-planner.js';
import { executeRecordMerge } from '@/services/merge/record-merge-executor.js';
import * as apiOps from '@/api/operations/index.js';
import { getLazyAttioClient } from '@/api/lazy-client.js';

vi.mock('@/api/lazy-client.js', () => ({
  getLazyAttioClient: vi.fn(),
}));

const primaryId = 'bf071e1f-6035-429d-b874-d83ea64ea13b';
const leftoverId = 'cf071e1f-6035-429d-b874-d83ea64ea13c';
const survivorId = 'df071e1f-6035-429d-b874-d83ea64ea13d';

function makeCustomRecord(
  recordId: string,
  values: Record<string, unknown>
): AttioRecord {
  return {
    id: {
      workspace_id: '14beef7a-99f7-4534-a87e-70b564330a4c',
      object_id: '97052eb9-e65e-443f-a297-f2d9a4a7f795',
      record_id: recordId,
    },
    values,
  } as unknown as AttioRecord;
}

describe('Custom object support in records_merge (#1384)', () => {
  const patch = vi.fn();

  beforeEach(() => {
    vi.mocked(getLazyAttioClient).mockReturnValue({
      patch,
    } as unknown as ReturnType<typeof getLazyAttioClient>);
  });

  afterEach(() => {
    vi.restoreAllMocks();
    patch.mockReset();
  });

  it('accepts valid custom object slugs and refuses non-object resources fail-closed', () => {
    expect(isSupportedMergeResourceType('subscriptions')).toBe(true);
    expect(isSupportedMergeResourceType('clinics')).toBe(true);
    expect(isSupportedMergeResourceType('deals')).toBe(true);

    for (const refused of [
      'tasks',
      'lists',
      'notes',
      'records',
      '../bad',
      '',
    ]) {
      expect(isSupportedMergeResourceType(refused), refused).toBe(false);
      expect(() => assertSupportedMergeResourceType(refused)).toThrow(
        /not available on this object/
      );
    }

    const policy = getMergePolicy('subscriptions');
    expect(policy.isCustomObject).toBe(true);
    expect(policy.treatAllEmptyFillsAsDangerous).toBe(true);
  });

  it('flags differing non-empty attributes as conflicts and empty-primary fills as dangerous_fills for custom objects', () => {
    const primary = makeCustomRecord(primaryId, {
      plan_tier: [{ value: 'Enterprise' }],
      external_id: [{ value: 'sub-100' }],
      renewal_owner: [],
    });
    const leftover = makeCustomRecord(leftoverId, {
      plan_tier: [{ value: 'Pro' }],
      external_id: [{ value: 'sub-100' }],
      renewal_owner: [{ value: 'Alice' }],
      region: [{ value: 'US-West' }],
    });

    const plan = buildRecordMergePlan('subscriptions', primary, leftover);
    expect(plan.conflicts.map((f) => f.attribute)).toEqual(['plan_tier']);
    expect(plan.dangerous_fills.map((f) => f.attribute)).toEqual([
      'region',
      'renewal_owner',
    ]);
    expect(plan.fills).toEqual([]);
    expect(plan.fingerprint).toBeTypeOf('string');

    // Requires explicit keep/skip for all dangerous fills
    expect(() => validateRecordMergeChoices(plan, [], [])).toThrow();
    expect(() =>
      validateRecordMergeChoices(plan, ['region'], ['renewal_owner'])
    ).not.toThrow();

    // Rejects stale fingerprint
    expect(() =>
      assertRecordMergePlanFresh({ fingerprint: 'stale-fp' }, plan)
    ).toThrow();
  });

  it('executes custom-object merge with direct primary patch, leftover clear, and native merge', async () => {
    const primary = makeCustomRecord(primaryId, {
      plan_tier: [{ value: 'Enterprise' }],
      region: [],
    });
    const leftover = makeCustomRecord(leftoverId, {
      plan_tier: [{ value: 'Pro' }],
      region: [{ value: 'EMEA' }],
      legacy_code: [{ value: 'OLD-1' }],
    });

    vi.spyOn(apiOps, 'getRecord')
      .mockResolvedValueOnce(primary)
      .mockResolvedValueOnce(leftover);
    patch.mockResolvedValueOnce({ data: { data: primary } });
    const overwriteSpy = vi
      .spyOn(apiOps, 'overwriteRecordAttributes')
      .mockResolvedValueOnce({ status: 200, data: {} } as never);
    const mergeSpy = vi.spyOn(apiOps, 'mergeRecords').mockResolvedValueOnce({
      status: 200,
      new_record_id: survivorId,
      data: {},
    });

    const plan = buildRecordMergePlan('subscriptions', primary, leftover);
    const result = await executeRecordMerge({
      resource_type: 'subscriptions',
      primary_record_id: primaryId,
      leftover_record_id: leftoverId,
      keep_from_leftover: ['region'],
      skip_leftover_attributes: ['legacy_code'],
      plan_fingerprint: plan.fingerprint,
    });

    expect(result.mode).toBe('complete');
    expect(result.new_record_id).toBe(survivorId);
    expect(patch).toHaveBeenCalledWith(
      `/objects/subscriptions/records/${primaryId}`,
      { data: { values: { region: [{ value: 'EMEA' }] } } }
    );
    expect(overwriteSpy).toHaveBeenCalledWith('subscriptions', leftoverId, {
      legacy_code: [],
    });
    expect(mergeSpy).toHaveBeenCalledWith(
      'subscriptions',
      primaryId,
      leftoverId
    );
  });
});
