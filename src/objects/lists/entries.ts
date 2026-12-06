import { decodeMutationResult } from '@/api/operations/mutation-result.js';
/**
 * List entry operations.
 */
import { isMutationCompletionUncertain } from '@/utils/secure-error-handler.js';
import { UniversalValidationError } from '@/handlers/tool-configs/universal/errors/validation-errors.js';
import { getLazyAttioClient } from '@/api/lazy-client.js';
import {
  getListEntries as getGenericListEntries,
  getListEntry as getGenericListEntry,
  addRecordToList as addGenericRecordToList,
  upsertListEntry as upsertGenericListEntry,
  updateListEntry as updateGenericListEntry,
  removeRecordFromList as removeGenericRecordFromList,
  ListEntryFilters,
  type RetryConfig,
} from '@/api/operations/index.js';
import type { AttioListEntry } from '@/types/attio.js';
import { ListEntryValues, hasErrorResponse } from '@/types/list-types.js';
import { createScopedLogger } from '@/utils/logger.js';
import { extract } from '@/objects/lists/shared.js';

interface ListEntryCreatePayload {
  data: {
    parent_record_id: string;
    parent_object: string;
    entry_values?: ListEntryValues;
  };
}

const VALID_OBJECT_SLUG_PATTERN = /^[a-zA-Z0-9_-]{1,128}$/;

function validateObjectType(objectType: string): string {
  if (!objectType || typeof objectType !== 'string' || !objectType.trim()) {
    throw new UniversalValidationError(
      'Object type is required: Must be a non-empty string (e.g., "companies", "people", "deals", or a custom object slug)'
    );
  }
  const normalized = objectType.trim();
  if (!VALID_OBJECT_SLUG_PATTERN.test(normalized)) {
    throw new UniversalValidationError(
      `Invalid object type: "${objectType}". Provide a valid Attio object slug or UUID (letters, numbers, underscores, hyphens).`
    );
  }
  return normalized;
}

/**
 * Gets a single list entry by ID.
 */
export async function getListEntry(
  listId: string,
  entryId: string,
  retryConfig?: Partial<RetryConfig>
): Promise<AttioListEntry> {
  return getGenericListEntry(listId, entryId, retryConfig);
}

/**
 * Atomically upserts a list entry by parent record (`PUT /v2/lists/{list}/entries`).
 */
export async function upsertListEntry(
  listId: string,
  recordId: string,
  objectType: string,
  entryValues?: ListEntryValues
): Promise<AttioListEntry> {
  if (!listId || typeof listId !== 'string' || !listId.trim()) {
    throw new UniversalValidationError(
      'Invalid list ID: Must be a non-empty string'
    );
  }
  if (!recordId || typeof recordId !== 'string' || !recordId.trim()) {
    throw new UniversalValidationError(
      'Invalid record ID: Must be a non-empty string'
    );
  }
  const normalizedObjectType = validateObjectType(objectType);
  return upsertGenericListEntry(
    listId.trim(),
    recordId.trim(),
    normalizedObjectType,
    entryValues
  );
}

/**
 * Gets entries for a specific list.
 */
export async function getListEntries(
  listId: string,
  limit: number = 20,
  offset: number = 0,
  filters?: ListEntryFilters,
  retryConfig?: Partial<RetryConfig>
): Promise<AttioListEntry[]> {
  return getGenericListEntries(listId, limit, offset, filters, retryConfig);
}

/**
 * Adds a record to a list.
 */
export async function addRecordToList(
  listId: string,
  recordId: string,
  objectType: string,
  initialValues?: ListEntryValues
): Promise<AttioListEntry> {
  if (!listId || typeof listId !== 'string') {
    throw new UniversalValidationError(
      'Invalid list ID: Must be a non-empty string'
    );
  }

  if (!recordId || typeof recordId !== 'string') {
    throw new UniversalValidationError(
      'Invalid record ID: Must be a non-empty string'
    );
  }

  const normalizedObjectType = validateObjectType(objectType);

  try {
    return await addGenericRecordToList(
      listId,
      recordId,
      normalizedObjectType,
      initialValues
    );
  } catch (error: unknown) {
    if (isMutationCompletionUncertain(error)) throw error;
    if (process.env.NODE_ENV === 'development') {
      const log = createScopedLogger('objects.lists', 'addRecordToList');
      log.warn(
        'Generic addRecordToList failed; falling back to direct implementation',
        {
          listId,
          recordId,
          message: error instanceof Error ? error.message : 'Unknown error',
        }
      );
    }

    const api = getLazyAttioClient();
    const path = `/lists/${listId}/entries`;

    const payload: ListEntryCreatePayload = {
      data: {
        parent_record_id: recordId,
        parent_object: normalizedObjectType,
      },
    };

    if (initialValues && Object.keys(initialValues).length > 0) {
      payload.data.entry_values = initialValues;
    }

    if (process.env.NODE_ENV === 'development') {
      const log = createScopedLogger('objects.lists', 'addRecordToList');
      log.info('Fallback request payload', { path, payload });
      log.debug('Object Type', { objectType });
      if (initialValues) {
        log.debug('Initial Values', { initialValues });
      }
    }

    try {
      const response = await api.post(path, payload);

      if (process.env.NODE_ENV === 'development') {
        const log = createScopedLogger('objects.lists', 'addRecordToList');
        log.info('Fallback success response', {
          data: response.data || {},
        });
      }

      return decodeMutationResult(() => extract<AttioListEntry>(response));
    } catch (fallbackError: unknown) {
      if (process.env.NODE_ENV === 'development') {
        const log = createScopedLogger('objects.lists', 'addRecordToList');
        log.warn('Error adding record to list (fallback path)', {
          listId,
          recordId,
          message:
            fallbackError instanceof Error
              ? fallbackError.message
              : 'Unknown error',
          status: hasErrorResponse(fallbackError)
            ? fallbackError.response?.status
            : undefined,
          data: hasErrorResponse(fallbackError)
            ? fallbackError.response?.data || {}
            : undefined,
          validationErrors: hasErrorResponse(fallbackError)
            ? fallbackError.response?.data?.validation_errors
            : undefined,
        });
      }

      throw fallbackError;
    }
  }
}

/**
 * Updates a list entry (e.g., changing stage).
 */
export async function updateListEntry(
  listId: string,
  entryId: string,
  attributes: Record<string, unknown>,
  overwriteMultiselect: boolean = false
): Promise<AttioListEntry> {
  if (!listId || typeof listId !== 'string') {
    throw new UniversalValidationError(
      'Invalid list ID: Must be a non-empty string'
    );
  }

  if (!entryId || typeof entryId !== 'string') {
    throw new UniversalValidationError(
      'Invalid entry ID: Must be a non-empty string'
    );
  }

  if (
    !attributes ||
    typeof attributes !== 'object' ||
    Array.isArray(attributes)
  ) {
    throw new UniversalValidationError(
      'Invalid attributes: Must be a non-empty object'
    );
  }

  try {
    return await updateGenericListEntry(
      listId,
      entryId,
      attributes,
      undefined,
      overwriteMultiselect
    );
  } catch (error: unknown) {
    if (isMutationCompletionUncertain(error)) throw error;
    if (process.env.NODE_ENV === 'development') {
      const log = createScopedLogger('objects.lists', 'updateListEntry');
      log.warn('Generic updateListEntry failed; falling back', {
        listId,
        entryId,
        message: error instanceof Error ? error.message : 'Unknown error',
      });
    }

    const api = getLazyAttioClient();
    const path = `/lists/${listId}/entries/${entryId}`;

    if (process.env.NODE_ENV === 'development') {
      const log = createScopedLogger('objects.lists', 'updateListEntry');
      log.info('Fallback request payload', { path, attributes });
    }

    const response = await api.patch(path, {
      data: {
        entry_values: attributes,
      },
    });

    if (process.env.NODE_ENV === 'development') {
      const log = createScopedLogger('objects.lists', 'updateListEntry');
      log.info('Fallback success response', {
        data: response.data || {},
      });
    }

    return decodeMutationResult(() => extract<AttioListEntry>(response));
  }
}

/**
 * Removes a record from a list.
 */
export async function removeRecordFromList(
  listId: string,
  entryId: string
): Promise<boolean> {
  if (!listId || typeof listId !== 'string') {
    throw new UniversalValidationError(
      'Invalid list ID: Must be a non-empty string'
    );
  }
  if (!entryId || typeof entryId !== 'string') {
    throw new UniversalValidationError(
      'Invalid entry ID: Must be a non-empty string'
    );
  }

  try {
    return await removeGenericRecordFromList(listId, entryId);
  } catch (error: unknown) {
    if (isMutationCompletionUncertain(error)) throw error;
    if (process.env.NODE_ENV === 'development') {
      createScopedLogger('objects.lists', 'removeRecordFromList').warn(
        'Generic removeRecordFromList failed',
        {
          message: error instanceof Error ? error.message : 'Unknown error',
        }
      );
    }

    const api = getLazyAttioClient();
    const path = `/lists/${listId}/entries/${entryId}`;

    await api.delete(path);
    return true;
  }
}

/**
 * Filters list entries by a specific attribute.
 */
