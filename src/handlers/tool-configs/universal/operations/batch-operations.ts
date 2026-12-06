import { batchResultContract } from '@/handlers/tools/result-schemas.js';
import { normalizeBatch } from '@/handlers/tool-configs/universal/read-result-adapters.js';
/**
 * Batch operations tool configuration
 */

import {
  UniversalToolConfig,
  UniversalResourceType,
  BatchOperationType,
} from '@/handlers/tool-configs/universal/types.js';
import { validateUniversalToolParams } from '@/handlers/tool-configs/universal/schemas.js';
import { ErrorService } from '@/services/ErrorService.js';
import { formatBatchResult } from '@/handlers/tool-configs/universal/operations/batch-format.js';
import {
  executeOperationsArray,
  extractRecordId,
} from '@/handlers/tool-configs/universal/operations/operations-array.js';
import { executeLegacyBatch } from '@/handlers/tool-configs/universal/operations/legacy-handlers.js';
import { handleUniversalGetDetails } from '@/handlers/tool-configs/universal/shared-handlers.js';
import {
  createBatchSnapshot,
  type BatchSnapshotEntry,
} from '@/services/batch/batch-snapshot-store.js';
import type { JsonObject } from '@/types/attio.js';

interface UpdateTarget {
  record_id: string;
  fields: string[];
}

function collectUpdateTargets(
  operations: JsonObject[] | undefined,
  sanitizedParams: JsonObject
): UpdateTarget[] {
  const targets: UpdateTarget[] = [];
  if (operations && operations.length > 0) {
    for (const op of operations) {
      if (op.operation !== 'update') continue;
      const recordData = (op.record_data ?? {}) as JsonObject;
      const recordId = extractRecordId(recordData);
      if (!recordId) continue;
      const values =
        recordData.values && typeof recordData.values === 'object'
          ? (recordData.values as Record<string, unknown>)
          : recordData;
      const fields = Object.keys(values).filter(
        (k) => k !== 'id' && k !== 'record_id'
      );
      targets.push({ record_id: recordId, fields });
    }
    return targets;
  }

  if (
    sanitizedParams.operation_type === BatchOperationType.UPDATE &&
    Array.isArray(sanitizedParams.records)
  ) {
    for (const rec of sanitizedParams.records as JsonObject[]) {
      const recordId = extractRecordId(rec);
      if (!recordId) continue;
      const values =
        rec.values && typeof rec.values === 'object'
          ? (rec.values as Record<string, unknown>)
          : rec;
      const fields = Object.keys(values).filter(
        (k) => k !== 'id' && k !== 'record_id'
      );
      targets.push({ record_id: recordId, fields });
    }
  }
  return targets;
}

async function captureBeforeStateSnapshot(
  resourceType: UniversalResourceType,
  targets: UpdateTarget[]
): Promise<{ snapshot_id: string; snapshot_expires_at: string } | null> {
  if (targets.length === 0) return null;
  const entries: BatchSnapshotEntry[] = [];
  for (const target of targets) {
    const current = await handleUniversalGetDetails({
      resource_type: resourceType,
      record_id: target.record_id,
    });
    const currentValues =
      (current as { values?: Record<string, unknown> })?.values ?? {};
    const previous_values: Record<string, unknown> = {};
    for (const field of target.fields) {
      previous_values[field] =
        field in currentValues ? currentValues[field] : [];
    }
    entries.push({
      record_id: target.record_id,
      targeted_fields: target.fields,
      previous_values,
    });
  }
  const { snapshot_id, expires_at } = createBatchSnapshot({
    resource_type: resourceType,
    entries,
  });
  return { snapshot_id, snapshot_expires_at: expires_at };
}

export const batchOperationsConfig: UniversalToolConfig<
  Record<string, unknown>,
  Record<string, unknown> | Record<string, unknown>[]
> = {
  name: 'records_batch',
  ...batchResultContract,
  structuredOutput: (result) => normalizeBatch(result),
  handler: async (
    params: Record<string, unknown>
  ): Promise<Record<string, unknown> | Record<string, unknown>[]> => {
    try {
      const sanitizedParams = validateUniversalToolParams(
        'records_batch',
        params
      ) as JsonObject;

      const resourceType =
        sanitizedParams.resource_type as UniversalResourceType;
      const operations = sanitizedParams.operations as JsonObject[] | undefined;
      const optInSnapshot = params.snapshot === true;

      let snapshotMeta: {
        snapshot_id: string;
        snapshot_expires_at: string;
      } | null = null;
      if (optInSnapshot) {
        const targets = collectUpdateTargets(operations, sanitizedParams);
        snapshotMeta = await captureBeforeStateSnapshot(resourceType, targets);
      }

      const rawResult =
        operations && operations.length > 0
          ? await executeOperationsArray(resourceType, operations)
          : await executeLegacyBatch({
              resourceType,
              params: sanitizedParams,
            });

      if (snapshotMeta) {
        const opsArray = Array.isArray(rawResult)
          ? rawResult
          : ((rawResult as { operations?: unknown[] }).operations ?? []);
        return {
          ...(Array.isArray(rawResult) ? {} : rawResult),
          operations: opsArray,
          snapshot_id: snapshotMeta.snapshot_id,
          snapshot_expires_at: snapshotMeta.snapshot_expires_at,
        };
      }

      return rawResult;
    } catch (error: unknown) {
      const typedParams = params as Record<string, unknown>;
      throw ErrorService.createUniversalError(
        'records_batch',
        `${typedParams?.resource_type}:${typedParams?.operation_type}`,
        error
      );
    }
  },
  formatResult: (
    results: Record<string, unknown> | Record<string, unknown>[],
    ...args: unknown[]
  ) => {
    const first = args[0];
    const params =
      first && typeof first === 'object'
        ? (first as Record<string, unknown>)
        : undefined;
    const operationType = (params ? params.operation_type : first) as
      | BatchOperationType
      | undefined;
    const resourceType = (params ? params.resource_type : args[1]) as
      | UniversalResourceType
      | undefined;
    return formatBatchResult(
      results as
        | Record<string, unknown>
        | Record<string, unknown>[]
        | undefined,
      operationType,
      resourceType
    );
  },
};
