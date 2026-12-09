import { defineOperationTool } from '@/handlers/tools/operation-descriptor.js';
import {
  UniversalToolConfig,
  UniversalRecordDetailsParams,
  UniversalResourceType,
} from '@/handlers/tool-configs/universal/types.js';
import type { UniversalRecordResult } from '@/types/attio.js';
import { isAttioRecord } from '@/types/attio.js';
import {
  getRecordDetailsSchema,
  validateUniversalToolParams,
} from '@/handlers/tool-configs/universal/schemas.js';
import {
  extractResourceTypeFromFormatArgs,
  getSingularResourceLabel,
} from '@/handlers/tool-configs/universal/core/utils.js';
import { handleUniversalGetDetails } from '@/handlers/tool-configs/universal/shared-handlers.js';
import { UniversalUtilityService } from '@/services/UniversalUtilityService.js';
import { recordDetailsResultContract } from '@/handlers/tools/result-schemas.js';
import { ErrorService } from '@/services/ErrorService.js';
import { isMergeInProgressError } from '@/services/merge/merge-in-progress.js';
import { getErrorStatus } from '@/utils/error-utilities.js';
import {
  DEFAULT_MULTI_VALUE_TRUNCATE_AT,
  truncateRecordMultiValueAttributes,
} from '@/utils/record-truncation.js';

export interface MergeInProgressRecord {
  id: { record_id: string };
  values: Record<string, unknown>;
  merge_in_progress: true;
  message: string;
}

export interface BatchRecordDetailsResult {
  data: UniversalRecordResult[];
  count: number;
  missing_ids: string[];
}

const BATCH_DETAILS_CONCURRENCY = 5;

function isBatchRecordDetailsResult(
  value: unknown
): value is BatchRecordDetailsResult {
  return (
    Boolean(value) &&
    typeof value === 'object' &&
    Array.isArray((value as BatchRecordDetailsResult).data) &&
    typeof (value as BatchRecordDetailsResult).count === 'number' &&
    Array.isArray((value as BatchRecordDetailsResult).missing_ids)
  );
}

function isNotFoundRecordError(error: unknown): boolean {
  const status = getErrorStatus(error);
  if (status === 404) return true;
  if (error instanceof Error) {
    const msg = error.message.toLowerCase();
    return msg.includes('not found') || msg.includes('404');
  }
  return false;
}

function normalizeDetailsRecord(
  record: UniversalRecordResult,
  resourceType?: string
): Record<string, unknown> {
  if (!record || typeof record !== 'object') {
    return record as unknown as Record<string, unknown>;
  }
  const result: Record<string, unknown> = { ...record };
  // Normalize company name to string for consistency
  if (resourceType === 'companies' && isAttioRecord(record)) {
    const values = record.values as Record<string, unknown>;
    const nameArray = values.name;
    if (Array.isArray(nameArray) && nameArray[0]?.value) {
      result.values = {
        ...values,
        name: nameArray[0].value,
      };
    }
  }
  return result;
}

async function fetchBatchRecordDetails(
  resourceType: string,
  recordIds: string[],
  fields: string[] | undefined,
  truncateAt: number
): Promise<BatchRecordDetailsResult> {
  const uniqueIds = Array.from(new Set(recordIds.map((id) => id.trim())));
  const foundById = new Map<string, UniversalRecordResult>();
  const missingSet = new Set<string>();

  for (let i = 0; i < uniqueIds.length; i += BATCH_DETAILS_CONCURRENCY) {
    const chunk = uniqueIds.slice(i, i + BATCH_DETAILS_CONCURRENCY);
    await Promise.all(
      chunk.map(async (id) => {
        try {
          const rec = await handleUniversalGetDetails({
            resource_type: resourceType,
            record_id: id,
            fields,
          });
          foundById.set(
            id,
            truncateRecordMultiValueAttributes(rec, truncateAt)
          );
        } catch (error: unknown) {
          if (isMergeInProgressError(error)) {
            foundById.set(id, {
              id: { record_id: id },
              values: {},
              merge_in_progress: true,
              message:
                'Attio is still applying this merge. The record is not missing; retry later.',
            } as unknown as UniversalRecordResult);
            return;
          }
          if (isNotFoundRecordError(error)) {
            missingSet.add(id);
            return;
          }
          throw error;
        }
      })
    );
  }

  const data: UniversalRecordResult[] = [];
  const missing_ids: string[] = [];
  for (const id of uniqueIds) {
    const rec = foundById.get(id);
    if (rec) {
      data.push(rec);
    } else if (missingSet.has(id)) {
      missing_ids.push(id);
    }
  }
  return { data, count: data.length, missing_ids };
}

/**
 * Issue #1068: Lists returned in list-native format (UniversalRecord)
 * Issue #1460: Multi-value attributes truncated at truncate_at (default 20)
 * Issue #1461: Batch record_ids (1–25) supported without adding a new tool
 */
export const getRecordDetailsConfig: UniversalToolConfig<
  UniversalRecordDetailsParams,
  UniversalRecordResult | BatchRecordDetailsResult
> = {
  name: 'records_get_details',
  ...recordDetailsResultContract,
  handler: async (
    params: UniversalRecordDetailsParams
  ): Promise<UniversalRecordResult | BatchRecordDetailsResult> => {
    try {
      const sanitizedParams = validateUniversalToolParams(
        'records_get_details',
        params
      );
      const truncateAt =
        sanitizedParams.truncate_at ?? DEFAULT_MULTI_VALUE_TRUNCATE_AT;

      if (
        Array.isArray(sanitizedParams.record_ids) &&
        sanitizedParams.record_ids.length > 0
      ) {
        return await fetchBatchRecordDetails(
          sanitizedParams.resource_type,
          sanitizedParams.record_ids,
          sanitizedParams.fields,
          truncateAt
        );
      }

      const record = await handleUniversalGetDetails(sanitizedParams);
      return truncateRecordMultiValueAttributes(record, truncateAt);
    } catch (error: unknown) {
      if (isMergeInProgressError(error) && params.record_id) {
        return {
          id: { record_id: params.record_id },
          values: {},
          merge_in_progress: true,
          message:
            'Attio is still applying this merge. The record is not missing; retry later.',
        } as unknown as UniversalRecordResult;
      }
      throw ErrorService.createUniversalError(
        'get details',
        params.resource_type,
        error
      );
    }
  },
  formatResult: (
    record: UniversalRecordResult | BatchRecordDetailsResult,
    ...args: unknown[]
  ): string => {
    const resourceType = extractResourceTypeFromFormatArgs(args);
    if (!record) {
      return 'Record not found';
    }

    if (isBatchRecordDetailsResult(record)) {
      const resourceTypeName = getSingularResourceLabel(resourceType);
      const lines = record.data.map((item, idx) => {
        const hasValues =
          isAttioRecord(item) && Object.keys(item.values).length > 0;
        const name = UniversalUtilityService.extractDisplayName(
          hasValues ? item.values : (item as Record<string, unknown>)
        );
        const id = String(
          item.id?.record_id ||
            (item.id as { list_id?: string })?.list_id ||
            'unknown'
        );
        return `${idx + 1}. ${name} (ID: ${id})`;
      });
      const header = `Retrieved ${record.count} ${resourceTypeName} record(s):`;
      const missingLine =
        record.missing_ids.length > 0
          ? `\nMissing IDs (${record.missing_ids.length}): ${record.missing_ids.join(', ')}`
          : '';
      return `${header}\n${lines.join('\n')}${missingLine}`.trim();
    }

    if (
      typeof record === 'object' &&
      (record as Record<string, unknown>).merge_in_progress === true
    ) {
      const recordId = String(record.id?.record_id || 'unknown');
      return `⏳ Merge is still in progress for deal ${recordId}; it is not missing. Retry records_get_details later.`;
    }

    const resourceTypeName = getSingularResourceLabel(resourceType);

    // Issue #1068: Lists have top-level fields (no values wrapper)
    // Handle lists explicitly before checking values
    if (resourceType === UniversalResourceType.LISTS) {
      const recordObj = record as Record<string, unknown>;
      const name =
        (typeof recordObj.name === 'string' ? recordObj.name : undefined) ||
        (typeof recordObj.title === 'string' ? recordObj.title : undefined) ||
        'Unnamed';
      const id = String(
        (record.id as { list_id?: string })?.list_id || 'unknown'
      );
      const description = recordObj.description
        ? `\nDescription: ${recordObj.description}`
        : '';
      const objectSlug = recordObj.object_slug
        ? `\nObject: ${recordObj.object_slug}`
        : '';
      const apiSlug = recordObj.api_slug
        ? `\nAPI Slug: ${recordObj.api_slug}`
        : '';

      return `List: ${name}\nID: ${id}${description}${objectSlug}${apiSlug}`.trim();
    }

    // For other records, fields are in values wrapper
    const hasValues =
      isAttioRecord(record) && Object.keys(record.values).length > 0;
    const name = UniversalUtilityService.extractDisplayName(
      hasValues ? record.values : (record as Record<string, unknown>)
    );
    const id = String(record.id?.record_id || 'unknown');

    let details = `${
      resourceTypeName.charAt(0).toUpperCase() + resourceTypeName.slice(1)
    }: ${name}\nID: ${id}\n\n`;

    if (isAttioRecord(record) && record.values) {
      let fieldOrder = [
        'email',
        'domains',
        'phone',
        'description',
        'categories',
        'primary_location',
      ];

      if (resourceType === UniversalResourceType.PEOPLE) {
        fieldOrder = [
          'email_addresses',
          'phone_numbers',
          'job_title',
          'description',
          'primary_location',
        ];

        if (
          record.values.associated_company &&
          Array.isArray(record.values.associated_company)
        ) {
          const companies = (
            record.values.associated_company as Record<string, unknown>[]
          )
            .map(
              (c: Record<string, unknown>) =>
                c.target_record_name || c.name || c.value
            )
            .filter(Boolean);
          if (companies.length > 0) {
            details += `Company: ${companies.join(', ')}\n`;
          }
        }
      }

      fieldOrder.forEach((field) => {
        const value =
          record.values?.[field] &&
          Array.isArray(record.values[field]) &&
          (record.values[field] as { value: string }[])[0]?.value;
        if (value) {
          const displayField =
            field.charAt(0).toUpperCase() + field.slice(1).replace(/_/g, ' ');
          details += `${displayField}: ${value}\n`;
        }
      });

      if (record.values?.domains && Array.isArray(record.values.domains)) {
        const domains = (record.values.domains as { domain?: string }[])
          .map((d: { domain?: string }) => d.domain)
          .filter(Boolean);
        if (domains.length > 0) {
          details += `Domains: ${domains.join(', ')}\n`;
        }
      }
      if (resourceType === UniversalResourceType.PEOPLE) {
        if (
          record.values.email_addresses &&
          Array.isArray(record.values.email_addresses)
        ) {
          const emails = (
            record.values.email_addresses as Record<string, unknown>[]
          )
            .map((e: Record<string, unknown>) => e.email_address || e.value)
            .filter(Boolean);
          if (emails.length > 0) {
            details += `Email: ${emails.join(', ')}\n`;
          }
        }

        if (
          record.values.phone_numbers &&
          Array.isArray(record.values.phone_numbers)
        ) {
          const phones = (
            record.values.phone_numbers as Record<string, unknown>[]
          )
            .map((p: Record<string, unknown>) => p.phone_number || p.value)
            .filter(Boolean);
          if (phones.length > 0) {
            details += `Phone: ${phones.join(', ')}\n`;
          }
        }
      }

      if (
        record.values.created_at &&
        Array.isArray(record.values.created_at) &&
        (record.values.created_at as { value: string }[])[0]?.value
      ) {
        details += `Created at: ${
          (record.values.created_at as { value: string }[])[0].value
        }\n`;
      }
    }

    return details.trim();
  },
  structuredOutput: (
    record: UniversalRecordResult | BatchRecordDetailsResult,
    resourceType?: string
  ): Record<string, unknown> => {
    if (!record) return { data: record };
    if (isBatchRecordDetailsResult(record)) {
      return {
        data: record.data.map((item) =>
          normalizeDetailsRecord(item, resourceType)
        ),
        count: record.count,
        missing_ids: record.missing_ids,
      };
    }

    return { data: normalizeDetailsRecord(record, resourceType) };
  },
};

export const getRecordDetailsDefinition = defineOperationTool({
  name: 'records_get_details',
  facts: {
    operation: {
      authRequired: true,
      pagination: { kind: 'none', supported: false, cap: null },
      action: 'read',
      resourceTypes: [
        'companies',
        'people',
        'deals',
        'tasks',
        'lists',
        'records',
        'notes',
      ],
      customObjectSlugs: true,
      readOnly: true,
      destructive: false,
      idempotent: true,
    },
    guidance: {
      capability:
        'Fetch one record (record_id) or up to 25 records (record_ids) by ID.',
      boundaries: 'search or filter a result set.',
      constraints:
        'Requires resource_type and either record_id or record_ids (1–25); truncate_at caps multi-value attributes (default 20, surfacing full_value_counts).',
      recovery: 'Resolve identifiers with records_search before retrying.',
      alternatives: ['records_search', 'fetch'],
    },
  },
  inputSchema: getRecordDetailsSchema,
});
