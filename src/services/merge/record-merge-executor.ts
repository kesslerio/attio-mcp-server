import { getLazyAttioClient } from '@/api/lazy-client.js';
import type { AttioRecord } from '@/types/attio.js';
import {
  getRecord,
  mergeRecords,
  overwriteRecordAttributes,
} from '@/api/operations/index.js';
import { UniversalUpdateService } from '@/services/UniversalUpdateService.js';
import {
  getMergePolicy,
  type StandardMergeResourceType,
  type SupportedMergeResourceType,
} from '@/services/merge/merge-policy.js';
import {
  assertRecordMergePlanFresh,
  buildRecordMergePlan,
  getRecordMergeClears,
  getRecordMergePatch,
  validateRecordMergeChoices,
  type RecordMergeChoiceOptions,
  type RecordMergePlan,
} from '@/services/merge/record-merge-planner.js';

export interface RecordMergeExecutionParams extends RecordMergeChoiceOptions {
  resource_type: SupportedMergeResourceType;
  primary_record_id: string;
  leftover_record_id: string;
  keep_from_leftover: string[];
  skip_leftover_attributes: string[];
  plan_fingerprint: string;
}

export interface RecordMergeExecutionResult {
  mode: 'complete' | 'wait';
  status: 200 | 202;
  new_record_id: string;
  original_record_ids: string[];
  warning: string;
  plan: RecordMergePlan;
  message?: string;
}

export async function loadRecordMergePlan(
  resourceType: SupportedMergeResourceType,
  primaryRecordId: string,
  leftoverRecordId: string
): Promise<RecordMergePlan> {
  const [primary, leftover] = await Promise.all([
    getRecord<AttioRecord>(resourceType, primaryRecordId),
    getRecord<AttioRecord>(resourceType, leftoverRecordId),
  ]);
  return buildRecordMergePlan(resourceType, primary, leftover);
}

/**
 * Re-diff and execute a record merge for a supported object type. There is
 * intentionally no spanning transaction: once a PUT-clear succeeds, a later
 * native merge failure is surfaced as an indeterminate, already-cleared state.
 */
export async function executeRecordMerge(
  params: RecordMergeExecutionParams
): Promise<RecordMergeExecutionResult> {
  const policy = getMergePolicy(params.resource_type);
  const currentPlan = await loadRecordMergePlan(
    params.resource_type,
    params.primary_record_id,
    params.leftover_record_id
  );

  assertRecordMergePlanFresh(
    { fingerprint: params.plan_fingerprint },
    currentPlan
  );

  validateRecordMergeChoices(
    currentPlan,
    params.keep_from_leftover,
    params.skip_leftover_attributes,
    params
  );

  const patch = getRecordMergePatch(
    params.resource_type,
    currentPlan,
    params.keep_from_leftover
  );
  if (Object.keys(patch).length > 0) {
    if (policy.isCustomObject) {
      const api = getLazyAttioClient();
      await api.patch(
        `/objects/${encodeURIComponent(params.resource_type)}/records/${params.primary_record_id}`,
        { data: { values: patch } }
      );
    } else {
      await UniversalUpdateService.updateRecordWithValidation({
        resource_type: params.resource_type as StandardMergeResourceType,
        record_id: params.primary_record_id,
        record_data: { values: patch },
        return_details: true,
      });
    }
  }

  let leftoverCleared = false;
  const clears = getRecordMergeClears(params.skip_leftover_attributes);
  try {
    if (Object.keys(clears).length > 0) {
      const clearResult = await overwriteRecordAttributes(
        params.resource_type,
        params.leftover_record_id,
        clears
      );
      if (clearResult.status < 200 || clearResult.status >= 300) {
        throw new Error(
          `Attio leftover clear returned HTTP ${clearResult.status}`
        );
      }
      leftoverCleared = true;
    }

    const mergeResult = await mergeRecords(
      params.resource_type,
      params.primary_record_id,
      params.leftover_record_id
    );

    if (mergeResult.status === 202) {
      return {
        mode: 'wait',
        status: 202,
        new_record_id: mergeResult.new_record_id,
        original_record_ids: [
          params.primary_record_id,
          params.leftover_record_id,
        ],
        warning: policy.executeWarning,
        plan: currentPlan,
        message:
          'Attio is still applying the merge. Do not poll here; retry records_get_details with new_record_id later.',
      };
    }

    return {
      mode: 'complete',
      status: 200,
      new_record_id: mergeResult.new_record_id,
      original_record_ids: [
        params.primary_record_id,
        params.leftover_record_id,
      ],
      warning: policy.executeWarning,
      plan: currentPlan,
    };
  } catch (error: unknown) {
    if (leftoverCleared) {
      const message = error instanceof Error ? error.message : String(error);
      throw new Error(
        `${message}. Leftover attributes were already cleared; do not retry the native merge automatically.`,
        { cause: error instanceof Error ? error : undefined }
      );
    }
    throw error;
  }
}
