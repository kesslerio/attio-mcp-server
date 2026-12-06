/**
 * Service for retrieving attribute options (select, multi-select, status).
 * Provides a unified interface for fetching valid options from Attio for both
 * objects (standard and custom) and lists.
 */

import {
  getSelectOptions,
  getListSelectOptions,
  getListStatusOptions,
  getStatusOptions,
} from '@/api/attio-client.js';
import type { AttioSelectOption, AttioStatusOption } from '@/api/types.js';
import { getErrorStatus } from '@/utils/error-utilities.js';
import { error as logError } from '@/utils/logger.js';

/**
 * Result structure for attribute options
 */
export interface AttributeOptionsResult {
  options: (AttioSelectOption | AttioStatusOption)[];
  attributeType: 'select' | 'status';
}

function resolveHttpStatus(err: unknown): number | undefined {
  const fromUtil = getErrorStatus(err);
  if (fromUtil !== undefined) return fromUtil;
  if (err && typeof err === 'object' && 'response' in err) {
    const resp = (err as { response?: { status?: unknown } }).response;
    if (typeof resp?.status === 'number' && Number.isFinite(resp.status)) {
      return resp.status;
    }
  }
  return undefined;
}

function isAuthOrPermissionError(err: unknown): boolean {
  const status = resolveHttpStatus(err);
  return status === 401 || status === 403;
}

async function fetchSelectOrStatusOptions(params: {
  targetLabel: string;
  attributeSlug: string;
  fetchSelect: () => Promise<AttioSelectOption[]>;
  fetchStatus: () => Promise<AttioStatusOption[]>;
  logContext: Record<string, unknown>;
}): Promise<AttributeOptionsResult> {
  const { targetLabel, attributeSlug, fetchSelect, fetchStatus, logContext } =
    params;

  let selectOptions: AttioSelectOption[] = [];
  let selectError: unknown;
  let statusError: unknown;

  // Try select endpoint first (covers select and multi-select)
  try {
    selectOptions = await fetchSelect();
  } catch (err) {
    if (isAuthOrPermissionError(err)) {
      throw err;
    }
    selectError = err;
  }

  // Select succeeded with results → return as select
  if (!selectError && selectOptions.length > 0) {
    return {
      options: selectOptions,
      attributeType: 'select',
    };
  }

  // Select empty or failed → try status endpoint
  // This handles status attributes like deals.stage or list status columns
  // where /options returns [] or 4xx but /statuses returns actual values.
  try {
    const statuses = await fetchStatus();
    return {
      options: statuses,
      attributeType: 'status',
    };
  } catch (err) {
    if (isAuthOrPermissionError(err)) {
      throw err;
    }
    statusError = err;
    logError(
      'AttributeOptionsService',
      `Status endpoint failed for ${targetLabel}.${attributeSlug}`,
      err,
      logContext
    );
  }

  // Status failed but select succeeded with empty → return empty select
  // (legitimate case for unconfigured select attributes)
  if (!selectError) {
    return {
      options: selectOptions,
      attributeType: 'select',
    };
  }

  // Both failed → throw with detailed error context while preserving HTTP status
  const selectMsg =
    selectError instanceof Error ? selectError.message : String(selectError);
  const statusMsg =
    statusError instanceof Error ? statusError.message : String(statusError);
  const resolvedStatus =
    resolveHttpStatus(statusError) ?? resolveHttpStatus(selectError);

  logError(
    'AttributeOptionsService',
    `Failed to get options for ${targetLabel}.${attributeSlug}`,
    selectError instanceof Error ? selectError : new Error(selectMsg),
    { ...logContext, selectError: selectMsg, statusError: statusMsg }
  );

  const combinedError = new Error(
    `Attribute "${attributeSlug}" on "${targetLabel}" does not support options. ` +
      `This may not be a select, multi-select, or status attribute. ` +
      `Select error: ${selectMsg}; Status error: ${statusMsg}`
  );
  if (resolvedStatus !== undefined) {
    Object.assign(combinedError, { status: resolvedStatus });
  }
  throw combinedError;
}

/**
 * Service for fetching attribute options from Attio.
 * Handles both select/multi-select and status attribute types for objects and lists.
 */
export class AttributeOptionsService {
  /**
   * Gets options for any option-based attribute (select, multi-select, status)
   * on a standard or custom object.
   * Auto-detects attribute type by trying /options first, then /statuses.
   */
  static async getOptions(
    objectSlug: string,
    attributeSlug: string,
    showArchived?: boolean
  ): Promise<AttributeOptionsResult> {
    return fetchSelectOrStatusOptions({
      targetLabel: objectSlug,
      attributeSlug,
      fetchSelect: () =>
        getSelectOptions(objectSlug, attributeSlug, showArchived),
      fetchStatus: () =>
        getStatusOptions(objectSlug, attributeSlug, showArchived),
      logContext: { objectSlug, attributeSlug },
    });
  }

  /**
   * Gets options for any option-based attribute (select, multi-select, status)
   * on a list.
   * Auto-detects attribute type by trying /options first, then /statuses.
   */
  static async getListOptions(
    listId: string,
    attributeSlug: string,
    showArchived?: boolean
  ): Promise<AttributeOptionsResult> {
    return fetchSelectOrStatusOptions({
      targetLabel: `list:${listId}`,
      attributeSlug,
      fetchSelect: () =>
        getListSelectOptions(listId, attributeSlug, showArchived),
      fetchStatus: () =>
        getListStatusOptions(listId, attributeSlug, showArchived),
      logContext: { listId, attributeSlug },
    });
  }
}
