import type { AttioRecord } from '@/types/attio.js';
import {
  assertRecordMergePlanFresh,
  buildRecordMergePlan,
  getRecordMergeClears,
  getRecordMergePatch,
  validateRecordMergeChoices,
  type RecordLinkedMismatch,
  type RecordMergeChoiceOptions,
  type RecordMergeField,
  type RecordMergeFieldKind,
  type RecordMergePlan,
} from '@/services/merge/record-merge-planner.js';

export type DealMergeFieldKind = RecordMergeFieldKind;
export type DealMergeField = RecordMergeField;
export type DealLinkedMismatch = RecordLinkedMismatch;
export type DealMergePlan = RecordMergePlan;
export type DealMergeChoiceOptions = RecordMergeChoiceOptions;

export function buildDealMergePlan(
  primary: AttioRecord,
  leftover: AttioRecord
): DealMergePlan {
  return buildRecordMergePlan('deals', primary, leftover);
}

export function assertDealMergePlanFresh(
  expectedPlan: Pick<DealMergePlan, 'fingerprint'>,
  currentPlan: DealMergePlan
): void {
  assertRecordMergePlanFresh(expectedPlan, currentPlan);
}

export function validateDealMergeChoices(
  plan: DealMergePlan,
  keepFromLeftover: string[],
  skipLeftoverAttributes: string[],
  options: DealMergeChoiceOptions = {}
): void {
  validateRecordMergeChoices(
    plan,
    keepFromLeftover,
    skipLeftoverAttributes,
    options
  );
}

export function getDealMergePatch(
  plan: DealMergePlan,
  keepFromLeftover: string[]
): Record<string, unknown> {
  return getRecordMergePatch('deals', plan, keepFromLeftover);
}

export function getDealMergeClears(
  skipLeftoverAttributes: string[]
): Record<string, []> {
  return getRecordMergeClears(skipLeftoverAttributes);
}
