/**
 * List filtering operations.
 */
import { UniversalValidationError } from '@/handlers/tool-configs/universal/errors/validation-errors.js';
import { getLazyAttioClient } from '@/api/lazy-client.js';
import { FilterValue } from '@/types/api-operations.js';
import type { AttioListEntry } from '@/types/attio.js';
import {
  executeScoreAwarePaginatedListRead,
  ListEntryFilters,
  type RetryConfig,
} from '@/api/operations/index.js';
import { hasErrorResponse } from '@/types/list-types.js';
import { createScopedLogger } from '@/utils/logger.js';
import {
  createPathBasedFilter,
  processListEntries,
} from '@/utils/record-utils.js';
import { getListEntries } from '@/objects/lists/entries.js';

/**
 * Filters list entries by a specific attribute.
 */
export async function filterListEntries(
  listId: string,
  attributeSlug: string,
  condition: string,
  value: unknown,
  limit: number = 20,
  offset: number = 0,
  retryConfig?: Partial<RetryConfig>
): Promise<AttioListEntry[]> {
  if (!listId || typeof listId !== 'string') {
    throw new UniversalValidationError(
      'Invalid list ID: Must be a non-empty string'
    );
  }

  if (!attributeSlug || typeof attributeSlug !== 'string') {
    throw new UniversalValidationError(
      'Invalid attribute slug: Must be a non-empty string'
    );
  }

  if (!condition || typeof condition !== 'string') {
    throw new UniversalValidationError(
      'Invalid condition: Must be a non-empty string'
    );
  }

  const filters: ListEntryFilters = {
    filters: [
      {
        attribute: { slug: attributeSlug },
        condition,
        value: value as FilterValue,
      },
    ],
    matchAny: false,
  };

  return getListEntries(listId, limit, offset, filters, retryConfig);
}

/**
 * Advanced filtering of list entries with multiple conditions.
 */
export async function advancedFilterListEntries(
  listId: string,
  filters: ListEntryFilters,
  limit: number = 20,
  offset: number = 0,
  retryConfig?: Partial<RetryConfig>
): Promise<AttioListEntry[]> {
  if (!listId || typeof listId !== 'string') {
    throw new UniversalValidationError(
      'Invalid list ID: Must be a non-empty string'
    );
  }

  if (!filters || typeof filters !== 'object') {
    throw new UniversalValidationError('Invalid filters: Must be an object');
  }

  if (!filters.filters || !Array.isArray(filters.filters)) {
    throw new UniversalValidationError(
      'Invalid filters: Must contain a filters array'
    );
  }

  return getListEntries(listId, limit, offset, filters, retryConfig);
}

/**
 * Filters list entries based on parent record properties using path-based filtering.
 */
export async function filterListEntriesByParent(
  listId: string,
  parentObjectType: string,
  parentAttributeSlug: string,
  condition: string,
  value: unknown,
  limit: number = 20,
  offset: number = 0,
  retryConfig?: Partial<RetryConfig>
): Promise<AttioListEntry[]> {
  if (!listId || typeof listId !== 'string') {
    throw new UniversalValidationError(
      'Invalid list ID: Must be a non-empty string'
    );
  }

  if (!parentObjectType || typeof parentObjectType !== 'string') {
    throw new UniversalValidationError(
      'Invalid parent object type: Must be a non-empty string'
    );
  }

  if (!parentAttributeSlug || typeof parentAttributeSlug !== 'string') {
    throw new UniversalValidationError(
      'Invalid parent attribute slug: Must be a non-empty string'
    );
  }

  if (!condition || typeof condition !== 'string') {
    throw new UniversalValidationError(
      'Invalid condition: Must be a non-empty string'
    );
  }

  try {
    const api = getLazyAttioClient();
    const { path, constraints } = createPathBasedFilter(
      listId,
      parentObjectType,
      parentAttributeSlug,
      condition,
      value
    );

    const endpoint = `/lists/${listId}/entries/query`;

    const entries = await executeScoreAwarePaginatedListRead(
      async (pageLimit, pageOffset) => {
        const payload = {
          limit: pageLimit,
          offset: pageOffset,
          expand: ['record'],
          path,
          constraints,
        };

        if (process.env.NODE_ENV === 'development') {
          const log = createScopedLogger(
            'objects.lists',
            'filterListEntriesByParent'
          );
          log.info('Filtering with path-based filter', {
            listId,
            parentObjectType,
            parentAttributeSlug,
            condition,
            value,
            payload,
          });
        }

        const response = await api.post(endpoint, payload);
        return processListEntries(response.data.data || []);
      },
      {
        limit,
        offset,
        retryConfig,
        operationName: 'filterListEntriesByParent',
      }
    );

    if (process.env.NODE_ENV === 'development') {
      createScopedLogger('objects.lists', 'filterListEntriesByParent').info(
        'Matching entries found',
        { count: entries.length }
      );
    }

    return entries;
  } catch (error) {
    if (process.env.NODE_ENV === 'development') {
      const log = createScopedLogger(
        'objects.lists',
        'filterListEntriesByParent'
      );
      log.warn('Error filtering list entries', {
        message: error instanceof Error ? error.message : 'Unknown error',
        status: hasErrorResponse(error) ? error.response?.status : undefined,
        data: hasErrorResponse(error) ? error.response?.data || {} : undefined,
      });
    }

    throw error;
  }
}

/**
 * Filters list entries by parent record ID.
 */
export async function filterListEntriesByParentId(
  listId: string,
  recordId: string,
  limit: number = 20,
  offset: number = 0,
  retryConfig?: Partial<RetryConfig>
): Promise<AttioListEntry[]> {
  return filterListEntriesByParent(
    listId,
    'record',
    'record_id',
    'equals',
    recordId,
    limit,
    offset,
    retryConfig
  );
}
