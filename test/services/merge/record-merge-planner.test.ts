import { describe, expect, it } from 'vitest';
import type { AttioRecord } from '@/types/attio.js';
import {
  assertSupportedMergeResourceType,
  isSupportedMergeResourceType,
} from '@/services/merge/merge-policy.js';
import {
  assertRecordMergePlanFresh,
  buildRecordMergePlan,
  getRecordMergePatch,
  validateRecordMergeChoices,
} from '@/services/merge/record-merge-planner.js';

const PRIMARY_ID = '11111111-1111-4111-8111-111111111111';
const LEFTOVER_ID = '22222222-2222-4222-8222-222222222222';

function record(
  recordId: string,
  values: Record<string, unknown>
): AttioRecord {
  return { id: { record_id: recordId }, values };
}

describe('merge policy resource_type gating', () => {
  it('accepts deals, people, and companies', () => {
    for (const type of ['deals', 'people', 'companies'] as const) {
      expect(isSupportedMergeResourceType(type)).toBe(true);
      expect(() => assertSupportedMergeResourceType(type)).not.toThrow();
    }
  });

  it('refuses unsupported standard objects and custom objects fail-closed', () => {
    for (const type of [
      'tasks',
      'lists',
      'notes',
      'records',
      'custom_widget',
    ]) {
      expect(isSupportedMergeResourceType(type)).toBe(false);
      expect(() => assertSupportedMergeResourceType(type)).toThrow(
        'not available on this object'
      );
    }
  });
});

describe('people merge planner', () => {
  it('flags empty-primary email_addresses, company, and consent_to_contact=false as dangerous fills', () => {
    const plan = buildRecordMergePlan(
      'people',
      record(PRIMARY_ID, {
        name: [{ full_name: 'Jane Doe' }],
        email_addresses: [],
        company: [],
        consent_to_contact: [],
        job_title: [],
      }),
      record(LEFTOVER_ID, {
        name: [{ full_name: 'Jane Doe' }],
        email_addresses: [{ email_address: 'jane@example.com' }],
        company: [
          { target_object: 'companies', target_record_id: 'company-a' },
        ],
        consent_to_contact: [{ value: false }],
        job_title: [{ value: 'VP Sales' }],
      })
    );

    expect(plan.fills).toEqual([
      expect.objectContaining({ attribute: 'job_title', kind: 'fill' }),
    ]);
    expect(plan.dangerous_fills.map((f) => f.attribute)).toEqual([
      'company',
      'consent_to_contact',
      'email_addresses',
    ]);
    expect(
      plan.dangerous_fills.find((f) => f.attribute === 'email_addresses')
        ?.reason
    ).toContain('uniqueness_conflict');
    expect(
      plan.dangerous_fills.find((f) => f.attribute === 'company')?.reason
    ).toContain('enrichment');

    expect(() => validateRecordMergeChoices(plan, [], [])).toThrow(
      'explicit keep or skip'
    );
    expect(() =>
      validateRecordMergeChoices(
        plan,
        ['email_addresses', 'company'],
        ['consent_to_contact']
      )
    ).not.toThrow();
  });

  it('omits empty-primary email_addresses from pre-merge primary patch to avoid uniqueness_conflict', () => {
    const plan = buildRecordMergePlan(
      'people',
      record(PRIMARY_ID, { email_addresses: [], company: [], job_title: [] }),
      record(LEFTOVER_ID, {
        email_addresses: [{ email_address: 'jane@example.com' }],
        company: [
          { target_object: 'companies', target_record_id: 'company-a' },
        ],
        job_title: [{ value: 'VP Sales' }],
      })
    );

    const patch = getRecordMergePatch('people', plan, [
      'email_addresses',
      'company',
      'job_title',
    ]);

    expect(patch).not.toHaveProperty('email_addresses');
    expect(patch).toEqual({
      company: [{ target_object: 'companies', target_record_id: 'company-a' }],
      job_title: [{ value: 'VP Sales' }],
    });
  });

  it('flags differing person company and associated_deals as linked mismatches', () => {
    const plan = buildRecordMergePlan(
      'people',
      record(PRIMARY_ID, {
        company: [
          { target_object: 'companies', target_record_id: 'company-a' },
        ],
        associated_deals: [
          { target_object: 'deals', target_record_id: 'deal-a' },
        ],
      }),
      record(LEFTOVER_ID, {
        company: [
          { target_object: 'companies', target_record_id: 'company-b' },
        ],
        associated_deals: [
          { target_object: 'deals', target_record_id: 'deal-b' },
        ],
      })
    );

    expect(plan.linked_mismatches.map((m) => m.attribute)).toEqual([
      'associated_deals',
      'company',
    ]);
    expect(plan.requires_linked_mismatch_override).toBe(true);
    expect(() => validateRecordMergeChoices(plan, [], [])).toThrow(
      'override_linked_mismatch'
    );
    expect(() =>
      validateRecordMergeChoices(plan, [], [], {
        override_linked_mismatch: true,
      })
    ).not.toThrow();
  });

  it('detects stale person fingerprint when leftover changes', () => {
    const before = buildRecordMergePlan(
      'people',
      record(PRIMARY_ID, { job_title: [] }),
      record(LEFTOVER_ID, { job_title: [{ value: 'Director' }] })
    );
    const after = buildRecordMergePlan(
      'people',
      record(PRIMARY_ID, { job_title: [] }),
      record(LEFTOVER_ID, { job_title: [{ value: 'VP' }] })
    );

    expect(() => assertRecordMergePlanFresh(before, after)).toThrow('changed');
  });
});

describe('companies merge planner', () => {
  it('flags empty-primary domains and name as dangerous fills while classifying normal fills', () => {
    const plan = buildRecordMergePlan(
      'companies',
      record(PRIMARY_ID, {
        name: [],
        domains: [],
        description: [],
      }),
      record(LEFTOVER_ID, {
        name: [{ value: 'Acme Health' }],
        domains: [{ domain: 'acmehealth.com' }],
        description: [{ value: 'Clinic group' }],
      })
    );

    expect(plan.fills).toEqual([
      expect.objectContaining({ attribute: 'description', kind: 'fill' }),
    ]);
    expect(plan.dangerous_fills.map((f) => f.attribute)).toEqual([
      'domains',
      'name',
    ]);
    expect(
      plan.dangerous_fills.find((f) => f.attribute === 'domains')?.reason
    ).toContain('uniqueness_conflict');
    expect(() => validateRecordMergeChoices(plan, [], [])).toThrow(
      'explicit keep or skip'
    );
  });

  it('treats both-set name and domains as conflicts (primary wins unless kept) and omits empty-primary domains from pre-patch', () => {
    const conflictPlan = buildRecordMergePlan(
      'companies',
      record(PRIMARY_ID, {
        name: [{ value: 'Acme Corp' }],
        domains: [{ domain: 'acme.com' }],
      }),
      record(LEFTOVER_ID, {
        name: [{ value: 'Acme Health' }],
        domains: [{ domain: 'acmehealth.com' }],
      })
    );

    expect(conflictPlan.dangerous_fills).toEqual([]);
    expect(conflictPlan.conflicts.map((c) => c.attribute)).toEqual([
      'domains',
      'name',
    ]);

    const emptyDomainsPlan = buildRecordMergePlan(
      'companies',
      record(PRIMARY_ID, { name: [], domains: [] }),
      record(LEFTOVER_ID, {
        name: [{ value: 'Acme Health' }],
        domains: [{ domain: 'acmehealth.com' }],
      })
    );
    const patch = getRecordMergePatch('companies', emptyDomainsPlan, [
      'domains',
      'name',
    ]);
    expect(patch).not.toHaveProperty('domains');
    expect(patch).toEqual({ name: [{ value: 'Acme Health' }] });
  });

  it('flags differing company team and associated_deals as linked mismatches', () => {
    const plan = buildRecordMergePlan(
      'companies',
      record(PRIMARY_ID, {
        team: [{ target_object: 'people', target_record_id: 'person-a' }],
        associated_deals: [
          { target_object: 'deals', target_record_id: 'deal-a' },
        ],
      }),
      record(LEFTOVER_ID, {
        team: [{ target_object: 'people', target_record_id: 'person-b' }],
        associated_deals: [
          { target_object: 'deals', target_record_id: 'deal-b' },
        ],
      })
    );

    expect(plan.linked_mismatches.map((m) => m.attribute)).toEqual([
      'associated_deals',
      'team',
    ]);
    expect(plan.requires_linked_mismatch_override).toBe(true);
    expect(() => validateRecordMergeChoices(plan, [], [])).toThrow(
      'override_linked_mismatch'
    );
  });
});
