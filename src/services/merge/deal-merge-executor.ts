import {
  executeRecordMerge,
  loadRecordMergePlan,
  type RecordMergeExecutionParams,
  type RecordMergeExecutionResult,
} from '@/services/merge/record-merge-executor.js';
import type { DealMergePlan } from '@/services/merge/deal-merge-planner.js';

export type DealMergeExecutionParams = Omit<
  RecordMergeExecutionParams,
  'resource_type'
>;

export type DealMergeExecutionResult = RecordMergeExecutionResult;

export async function loadDealMergePlan(
  primaryRecordId: string,
  leftoverRecordId: string
): Promise<DealMergePlan> {
  return loadRecordMergePlan('deals', primaryRecordId, leftoverRecordId);
}

export async function executeDealMerge(
  params: DealMergeExecutionParams
): Promise<DealMergeExecutionResult> {
  return executeRecordMerge({
    ...params,
    resource_type: 'deals',
  });
}
