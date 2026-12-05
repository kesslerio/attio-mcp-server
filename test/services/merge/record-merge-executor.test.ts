import { afterEach, describe, expect, it, vi } from 'vitest';
import type { AttioRecord } from '@/types/attio.js';

const { getRecord, mergeRecords, overwriteRecordAttributes } = vi.hoisted(
  () => ({
    getRecord: vi.fn(),
    mergeRecords: vi.fn(),
    overwriteRecordAttributes: vi.fn(),
  })
);
const { updateRecordWithValidation } = vi.hoisted(() => ({
  updateRecordWithValidation: vi.fn(),
}));

vi.mock('@/api/operations/index.js', () => ({
  getRecord,
  mergeRecords,
  overwriteRecordAttributes,
}));
vi.mock('@/services/UniversalUpdateService.js', () => ({
  UniversalUpdateService: { updateRecordWithValidation },
}));

import { buildRecordMergePlan } from '@/services/merge/record-merge-planner.js';
import { executeRecordMerge } from '@/services/merge/record-merge-executor.js';

const PRIMARY_ID = '11111111-1111-4111-8111-111111111111';
const LEFTOVER_ID = '22222222-2222-4222-8222-222222222222';
const NEW_ID = '33333333-3333-4333-8333-333333333333';

function record(
  recordId: string,
  values: Record<string, unknown>
): AttioRecord {
  return { id: { record_id: recordId }, values };
}

describe('record merge executor (people and companies)', () => {
  afterEach(() => {
    vi.resetAllMocks();
  });

  it('executes a person merge: keeps empty-primary email via native merge without pre-PATCH, pins company, clears skipped consent, and merges', async () => {
    const primary = record(PRIMARY_ID, {
      email_addresses: [],
      company: [],
      consent_to_contact: [],
    });
    const leftover = record(LEFTOVER_ID, {
      email_addresses: [{ email_address: 'jane@example.com' }],
      company: [{ target_object: 'companies', target_record_id: 'company-a' }],
      consent_to_contact: [{ value: false }],
    });
    const fingerprint = buildRecordMergePlan(
      'people',
      primary,
      leftover
    ).fingerprint;

    getRecord.mockResolvedValueOnce(primary).mockResolvedValueOnce(leftover);
    updateRecordWithValidation.mockResolvedValueOnce({ record: {} });
    overwriteRecordAttributes.mockResolvedValueOnce({ status: 200, data: {} });
    mergeRecords.mockResolvedValueOnce({
      status: 200,
      new_record_id: NEW_ID,
      data: { id: { record_id: NEW_ID } },
    });

    const result = await executeRecordMerge({
      resource_type: 'people',
      primary_record_id: PRIMARY_ID,
      leftover_record_id: LEFTOVER_ID,
      keep_from_leftover: ['email_addresses', 'company'],
      skip_leftover_attributes: ['consent_to_contact'],
      plan_fingerprint: fingerprint,
    });

    expect(getRecord).toHaveBeenNthCalledWith(1, 'people', PRIMARY_ID);
    expect(getRecord).toHaveBeenNthCalledWith(2, 'people', LEFTOVER_ID);
    // email_addresses is omitted from pre-PATCH so Attio native merge ports it atomically
    expect(updateRecordWithValidation).toHaveBeenCalledWith(
      expect.objectContaining({
        resource_type: 'people',
        record_id: PRIMARY_ID,
        record_data: {
          values: {
            company: [
              { target_object: 'companies', target_record_id: 'company-a' },
            ],
          },
        },
      })
    );
    expect(overwriteRecordAttributes).toHaveBeenCalledWith(
      'people',
      LEFTOVER_ID,
      { consent_to_contact: [] }
    );
    expect(mergeRecords).toHaveBeenCalledWith(
      'people',
      PRIMARY_ID,
      LEFTOVER_ID
    );
    expect(result).toMatchObject({
      mode: 'complete',
      status: 200,
      new_record_id: NEW_ID,
    });
    expect(result.warning).toContain('Synced email and calendar interactions');
  });

  it('executes a company merge: keeps empty-primary domains via native merge, clears skipped name, and returns 202 wait without polling', async () => {
    const primary = record(PRIMARY_ID, {
      domains: [],
      name: [],
    });
    const leftover = record(LEFTOVER_ID, {
      domains: [{ domain: 'acme.com' }],
      name: [{ value: 'Form Corp' }],
    });
    const fingerprint = buildRecordMergePlan(
      'companies',
      primary,
      leftover
    ).fingerprint;

    getRecord.mockResolvedValueOnce(primary).mockResolvedValueOnce(leftover);
    overwriteRecordAttributes.mockResolvedValueOnce({ status: 200, data: {} });
    mergeRecords.mockResolvedValueOnce({
      status: 202,
      new_record_id: NEW_ID,
      data: { new_record_id: NEW_ID },
    });

    const result = await executeRecordMerge({
      resource_type: 'companies',
      primary_record_id: PRIMARY_ID,
      leftover_record_id: LEFTOVER_ID,
      keep_from_leftover: ['domains'],
      skip_leftover_attributes: ['name'],
      plan_fingerprint: fingerprint,
    });

    expect(updateRecordWithValidation).not.toHaveBeenCalled();
    expect(overwriteRecordAttributes).toHaveBeenCalledWith(
      'companies',
      LEFTOVER_ID,
      { name: [] }
    );
    expect(mergeRecords).toHaveBeenCalledWith(
      'companies',
      PRIMARY_ID,
      LEFTOVER_ID
    );
    expect(result).toMatchObject({
      mode: 'wait',
      status: 202,
      new_record_id: NEW_ID,
    });
  });

  it('refuses stale company fingerprint before any mutation', async () => {
    const originalPrimary = record(PRIMARY_ID, { description: [] });
    const originalLeftover = record(LEFTOVER_ID, {
      description: [{ value: 'Before' }],
    });
    const fingerprint = buildRecordMergePlan(
      'companies',
      originalPrimary,
      originalLeftover
    ).fingerprint;

    getRecord
      .mockResolvedValueOnce(originalPrimary)
      .mockResolvedValueOnce(
        record(LEFTOVER_ID, { description: [{ value: 'After' }] })
      );

    await expect(
      executeRecordMerge({
        resource_type: 'companies',
        primary_record_id: PRIMARY_ID,
        leftover_record_id: LEFTOVER_ID,
        keep_from_leftover: [],
        skip_leftover_attributes: [],
        plan_fingerprint: fingerprint,
      })
    ).rejects.toThrow('changed');
    expect(updateRecordWithValidation).not.toHaveBeenCalled();
    expect(overwriteRecordAttributes).not.toHaveBeenCalled();
    expect(mergeRecords).not.toHaveBeenCalled();
  });
});
