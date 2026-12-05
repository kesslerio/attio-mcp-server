import { defineOperationTool } from '@/handlers/tools/operation-descriptor.js';
import { mergeResultContract } from '@/handlers/tools/result-schemas.js';
import { TOOL_NAMES } from '@/constants/tool-names.js';
import type {
  MergeRecordsParams,
  UniversalToolConfig,
} from '@/handlers/tool-configs/universal/types.js';
import {
  mergeRecordsSchema,
  validateUniversalToolParams,
} from '@/handlers/tool-configs/universal/schemas.js';
import { ErrorService } from '@/services/ErrorService.js';
import { createErrorResult } from '@/utils/error-handler.js';
import { isValidUUID } from '@/utils/validation/uuid-validation.js';
import {
  assertSupportedMergeResourceType,
  getMergePolicy,
  SUPPORTED_MERGE_RESOURCE_TYPES,
} from '@/services/merge/merge-policy.js';
import {
  executeRecordMerge,
  loadRecordMergePlan,
  type RecordMergeExecutionResult,
} from '@/services/merge/record-merge-executor.js';
import type { RecordMergePlan } from '@/services/merge/record-merge-planner.js';

export interface RecordMergeDryRunResult {
  mode: 'dry_run';
  plan: RecordMergePlan;
  message: string;
}

export type DealMergeDryRunResult = RecordMergeDryRunResult;

export type MergeRecordsResult =
  | RecordMergeDryRunResult
  | RecordMergeExecutionResult;

function isMergeRecordsResult(value: unknown): value is MergeRecordsResult {
  if (!value || typeof value !== 'object') return false;
  const mode = (value as { mode?: unknown }).mode;
  return mode === 'dry_run' || mode === 'complete' || mode === 'wait';
}

function formatFieldSlugs(fields: Array<{ attribute?: string }>): string {
  if (fields.length === 0) return 'none';
  return fields.map((field) => field.attribute || 'unknown').join(', ');
}

function formatMergeRecordsResult(result: unknown): string {
  if (!isMergeRecordsResult(result)) {
    return 'No merge result';
  }

  if (result.mode === 'dry_run') {
    const plan = result.plan;
    return [
      result.message,
      `Primary: ${plan.primary_record_id}`,
      `Leftover: ${plan.leftover_record_id}`,
      `Fills: ${formatFieldSlugs(plan.fills)}`,
      `Conflicts: ${formatFieldSlugs(plan.conflicts)}`,
      `Dangerous empty-primary fills: ${formatFieldSlugs(plan.dangerous_fills)}`,
      `Linked mismatches: ${
        plan.linked_mismatches.length === 0
          ? 'none'
          : formatFieldSlugs(plan.linked_mismatches)
      }`,
      `Plan fingerprint: ${plan.fingerprint}`,
    ].join('\n');
  }

  const headline =
    result.mode === 'wait'
      ? 'Record merge is in progress. Do not poll here; retry records_get_details later.'
      : 'Record merge complete.';

  return [
    headline,
    `New record ID: ${result.new_record_id}`,
    result.message,
    result.warning,
  ]
    .filter((line): line is string => Boolean(line))
    .join('\n');
}

function normalizeParams(
  params: MergeRecordsParams
): Required<MergeRecordsParams> {
  for (const [name, value] of [
    ['dry_run', params.dry_run],
    ['confirm', params.confirm],
    ['override_linked_mismatch', params.override_linked_mismatch],
  ] as const) {
    if (value !== undefined && typeof value !== 'boolean') {
      throw new Error(`${name} must be a boolean`);
    }
  }

  for (const [name, value] of [
    ['keep_from_leftover', params.keep_from_leftover],
    ['skip_leftover_attributes', params.skip_leftover_attributes],
  ] as const) {
    if (
      value !== undefined &&
      (!Array.isArray(value) ||
        value.some((entry) => typeof entry !== 'string'))
    ) {
      throw new Error(`${name} must be an array of attribute slugs`);
    }
  }

  if (
    params.plan_fingerprint !== undefined &&
    typeof params.plan_fingerprint !== 'string'
  ) {
    throw new Error('plan_fingerprint must be a string');
  }

  return {
    resource_type: params.resource_type,
    record_id: params.record_id,
    secondary_record_id: params.secondary_record_id,
    dry_run: params.dry_run ?? true,
    confirm: params.confirm ?? false,
    keep_from_leftover: params.keep_from_leftover ?? [],
    skip_leftover_attributes: params.skip_leftover_attributes ?? [],
    override_linked_mismatch: params.override_linked_mismatch ?? false,
    plan_fingerprint: params.plan_fingerprint ?? '',
  };
}

function assertValidMergeIds(params: MergeRecordsParams): void {
  if (
    !isValidUUID(params.record_id) ||
    !isValidUUID(params.secondary_record_id)
  ) {
    throw new Error(
      'records_merge requires valid UUID record_id and secondary_record_id values'
    );
  }
  if (params.record_id === params.secondary_record_id) {
    throw new Error('A record cannot be merged with itself');
  }
}

export const mergeRecordsConfig: UniversalToolConfig<
  MergeRecordsParams,
  MergeRecordsResult
> = {
  name: TOOL_NAMES.MERGE_RECORDS,
  ...mergeResultContract,
  handler: async (
    rawParams: MergeRecordsParams
  ): Promise<MergeRecordsResult> => {
    const rawResourceType =
      rawParams && typeof rawParams.resource_type === 'string'
        ? rawParams.resource_type
        : 'records';
    try {
      const params = normalizeParams(
        validateUniversalToolParams(
          TOOL_NAMES.MERGE_RECORDS,
          rawParams
        ) as MergeRecordsParams
      );
      assertSupportedMergeResourceType(params.resource_type);
      assertValidMergeIds(params);

      if (!params.dry_run && params.confirm !== true) {
        throw new Error(
          'Execute requires confirm: true in addition to dry_run: false'
        );
      }

      if (params.dry_run) {
        const policy = getMergePolicy(params.resource_type);
        const plan = await loadRecordMergePlan(
          params.resource_type,
          params.record_id,
          params.secondary_record_id
        );
        return {
          mode: 'dry_run',
          plan,
          message: policy.dryRunMessage,
        };
      }

      if (!params.plan_fingerprint) {
        throw new Error(
          'Execute requires plan_fingerprint from the dry-run field plan so the pair can be re-diffed'
        );
      }

      return executeRecordMerge({
        resource_type: params.resource_type,
        primary_record_id: params.record_id,
        leftover_record_id: params.secondary_record_id,
        keep_from_leftover: params.keep_from_leftover,
        skip_leftover_attributes: params.skip_leftover_attributes,
        override_linked_mismatch: params.override_linked_mismatch,
        plan_fingerprint: params.plan_fingerprint,
      });
    } catch (error: unknown) {
      throw ErrorService.createUniversalError(
        TOOL_NAMES.MERGE_RECORDS,
        rawResourceType,
        error
      );
    }
  },
  formatResult: (result: MergeRecordsResult): string => {
    try {
      return formatMergeRecordsResult(result);
    } catch (error: unknown) {
      const fallback = createErrorResult(
        error instanceof Error ? error : new Error(String(error)),
        `${TOOL_NAMES.MERGE_RECORDS}#format`,
        'FORMAT'
      ) as { content?: Array<{ text?: string }> };
      return fallback.content?.[0]?.text || 'Error formatting merge result';
    }
  },
  structuredOutput: (result: MergeRecordsResult): Record<string, unknown> =>
    result as unknown as Record<string, unknown>,
};

export const mergeRecordsDefinition = defineOperationTool({
  name: TOOL_NAMES.MERGE_RECORDS,
  facts: {
    operation: {
      customObjectSlugs: false,
      action: 'merge',
      resourceTypes: [...SUPPORTED_MERGE_RESOURCE_TYPES],
      authRequired: true,
      readOnly: false,
      destructive: true,
      idempotent: false,
      pagination: { kind: 'none', supported: false, cap: null },
    },
    guidance: {
      capability:
        'Dry-run, then merge two deals, people, or companies via native merge (ports synced person interactions).',
      boundaries:
        'merge tasks, lists, notes, custom objects, multiple pairs, or retry an indeterminate merge.',
      constraints:
        'Execute requires dry_run=false, confirm=true, and plan_fingerprint; old ids become unreadable. Dangerous fills: deals(stage,owner,value,consent), people(email_addresses,company,consent), companies(domains,name).',
      recovery:
        'On HTTP 202, read new_record_id later with records_get_details.',
      alternatives: ['records_update', 'records_delete'],
    },
  },
  inputSchema: mergeRecordsSchema,
});
