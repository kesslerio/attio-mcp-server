import { z } from 'zod';
import { TOOL_NAMES } from '@/constants/tool-names.js';
import type { UniversalToolConfig } from '@/handlers/tool-configs/universal/types.js';
import {
  handleUniversalGetDetails,
  handleUniversalUpdate,
} from '@/handlers/tool-configs/universal/shared-handlers.js';
import { defineOperationTool } from '@/handlers/tools/operation-descriptor.js';
import { resultContract } from '@/handlers/tools/result-schemas.js';
import {
  BatchSnapshotError,
  readBatchSnapshot,
} from '@/services/batch/batch-snapshot-store.js';
import { ErrorService } from '@/services/ErrorService.js';
import { createErrorResult } from '@/utils/error-handler.js';

const rollbackDiffItemSchema = z.strictObject({
  record_id: z.string(),
  fields_to_restore: z.array(z.string()),
  previous_values: z.record(z.string(), z.json()),
  current_values: z.record(z.string(), z.json()).optional(),
  status: z.enum(['planned', 'restored', 'failed']),
  error: z.string().optional(),
});

export const batchRollbackResultContract = resultContract(
  z.strictObject({
    mode: z.enum(['dry_run', 'applied']),
    snapshot_id: z.string(),
    resource_type: z.string(),
    expires_at: z.string(),
    items: z.array(rollbackDiffItemSchema),
    summary: z.strictObject({
      total: z.number().int().nonnegative(),
      restored: z.number().int().nonnegative(),
      failed: z.number().int().nonnegative(),
    }),
    message: z.string(),
  })
);

export interface BatchRollbackResult {
  mode: 'dry_run' | 'applied';
  snapshot_id: string;
  resource_type: string;
  expires_at: string;
  items: Array<{
    record_id: string;
    fields_to_restore: string[];
    previous_values: Record<string, unknown>;
    current_values?: Record<string, unknown>;
    status: 'planned' | 'restored' | 'failed';
    error?: string;
  }>;
  summary: {
    total: number;
    restored: number;
    failed: number;
  };
  message: string;
}

function pickFields(
  values: Record<string, unknown> | undefined,
  fields: string[]
): Record<string, unknown> {
  const picked: Record<string, unknown> = {};
  if (!values || typeof values !== 'object') return picked;
  for (const field of fields) {
    if (field in values) {
      picked[field] = values[field];
    }
  }
  return picked;
}

export const batchRollbackConfig: UniversalToolConfig<
  Record<string, unknown>,
  BatchRollbackResult
> = {
  name: TOOL_NAMES.RECORDS_BATCH_ROLLBACK,
  ...batchRollbackResultContract,
  structuredOutput: (result) => result as unknown as Record<string, unknown>,
  handler: async (
    params: Record<string, unknown>
  ): Promise<BatchRollbackResult> => {
    try {
      const snapshotId =
        typeof params.snapshot_id === 'string' ? params.snapshot_id.trim() : '';
      if (!snapshotId) {
        throw new Error('snapshot_id is required');
      }
      const dryRun =
        typeof params.dry_run === 'boolean' ? params.dry_run : true;
      const confirm =
        typeof params.confirm === 'boolean' ? params.confirm : false;

      if (!dryRun && !confirm) {
        throw new Error(
          'records_batch_rollback requires confirm=true when dry_run=false'
        );
      }

      // Fail closed on tampered, expired, or cross-tenant snapshot_id BEFORE any Attio call.
      const { payload, expires_at } = readBatchSnapshot(snapshotId);

      if (dryRun) {
        const items = await Promise.all(
          payload.entries.map(async (entry) => {
            try {
              const current = await handleUniversalGetDetails({
                resource_type: payload.resource_type,
                record_id: entry.record_id,
              });
              const currentValues = pickFields(
                (current as { values?: Record<string, unknown> })?.values,
                entry.targeted_fields
              );
              return {
                record_id: entry.record_id,
                fields_to_restore: entry.targeted_fields,
                previous_values: entry.previous_values,
                current_values: currentValues,
                status: 'planned' as const,
              };
            } catch (err) {
              return {
                record_id: entry.record_id,
                fields_to_restore: entry.targeted_fields,
                previous_values: entry.previous_values,
                status: 'failed' as const,
                error:
                  err instanceof Error
                    ? err.message
                    : 'Failed to load current record',
              };
            }
          })
        );
        const failed = items.filter((item) => item.status === 'failed').length;
        return {
          mode: 'dry_run',
          snapshot_id: snapshotId,
          resource_type: payload.resource_type,
          expires_at,
          items,
          summary: {
            total: items.length,
            restored: 0,
            failed,
          },
          message:
            'Dry-run only: no records were modified. Review the diff and call records_batch_rollback with dry_run=false and confirm=true to restore.',
        };
      }

      // Apply rollback sequentially without auto-retrying uncertain writes (P1).
      const items: BatchRollbackResult['items'] = [];
      for (const entry of payload.entries) {
        try {
          await handleUniversalUpdate({
            resource_type: payload.resource_type,
            record_id: entry.record_id,
            record_data: { values: entry.previous_values },
          });
          items.push({
            record_id: entry.record_id,
            fields_to_restore: entry.targeted_fields,
            previous_values: entry.previous_values,
            status: 'restored',
          });
        } catch (err) {
          items.push({
            record_id: entry.record_id,
            fields_to_restore: entry.targeted_fields,
            previous_values: entry.previous_values,
            status: 'failed',
            error:
              err instanceof Error ? err.message : 'Failed to restore record',
          });
        }
      }

      const restored = items.filter((i) => i.status === 'restored').length;
      const failed = items.filter((i) => i.status === 'failed').length;
      return {
        mode: 'applied',
        snapshot_id: snapshotId,
        resource_type: payload.resource_type,
        expires_at,
        items,
        summary: {
          total: items.length,
          restored,
          failed,
        },
        message: `Rollback complete: restored ${restored}/${items.length} ${payload.resource_type} record(s) (${failed} failed).`,
      };
    } catch (error: unknown) {
      if (error instanceof BatchSnapshotError) {
        throw ErrorService.createUniversalError(
          TOOL_NAMES.RECORDS_BATCH_ROLLBACK,
          'batch_rollback',
          error
        );
      }
      throw ErrorService.createUniversalError(
        TOOL_NAMES.RECORDS_BATCH_ROLLBACK,
        'batch_rollback',
        error
      );
    }
  },
  formatResult: (result: BatchRollbackResult): string => {
    try {
      const header =
        result.mode === 'dry_run'
          ? `Dry-run rollback preview (${result.resource_type}, ${result.summary.total} record(s), expires ${result.expires_at}):`
          : result.message;
      const lines = result.items.map(
        (item, idx) =>
          `${idx + 1}. ${item.record_id} [${item.status}] fields: ${item.fields_to_restore.join(', ') || 'none'}${item.error ? ` (${item.error})` : ''}`
      );
      return [header, ...lines].join('\n');
    } catch (error) {
      const err = error instanceof Error ? error : new Error(String(error));
      const fallback = createErrorResult(
        err,
        `${TOOL_NAMES.RECORDS_BATCH_ROLLBACK}#format`,
        'FORMAT'
      ) as { content?: Array<{ text?: string }> };
      return fallback.content?.[0]?.text || 'Error formatting rollback result';
    }
  },
};

export const batchRollbackDefinition = defineOperationTool({
  name: TOOL_NAMES.RECORDS_BATCH_ROLLBACK,
  facts: {
    operation: {
      action: 'batch',
      resourceTypes: ['companies', 'people', 'deals', 'tasks', 'records'],
      customObjectSlugs: false,
      authRequired: true,
      readOnly: false,
      destructive: true,
      idempotent: false,
      pagination: { kind: 'none', supported: false, cap: null },
    },
    guidance: {
      capability:
        'Preview (dry_run=true) or restore (dry_run=false, confirm=true) an encrypted before-state snapshot captured by records_batch(snapshot=true).',
      boundaries:
        'restore snapshots across tenants, after TTL expiry, or for batches run without snapshot=true.',
      constraints:
        'Defaults to dry_run=true. Applying requires dry_run=false and confirm=true. Never auto-retried on uncertain failure.',
      recovery:
        'Re-read affected records with records_get_details before retrying after a partial failure.',
      alternatives: ['records_batch', 'records_update'],
    },
  },
  inputSchema: {
    type: 'object' as const,
    properties: {
      snapshot_id: {
        type: 'string' as const,
        description:
          'Signed snapshot_id returned by records_batch when snapshot=true.',
      },
      dry_run: {
        type: 'boolean' as const,
        default: true,
        description:
          'Preview before/after diffs without modifying Attio records (default true).',
      },
      confirm: {
        type: 'boolean' as const,
        default: false,
        description:
          'Must be true together with dry_run=false to apply the rollback.',
      },
    },
    required: ['snapshot_id' as const],
    additionalProperties: false,
  },
});
