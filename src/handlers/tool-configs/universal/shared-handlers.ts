/**
 * Shared handler utilities for universal tool consolidation
 *
 * These utilities provide parameter-based routing to delegate universal
 * tool operations to existing resource-specific handlers.
 */

import {
  UniversalResourceType,
  UniversalSearchParams,
  UniversalRecordDetailsParams,
  UniversalCreateParams,
  UniversalUpdateParams,
  UniversalDeleteParams,
  UniversalAttributesParams,
  UniversalDetailedInfoParams,
  UniversalCreateNoteParams,
  UniversalGetNoteParams,
  UniversalGetNotesParams,
  UniversalUpdateNoteParams,
  UniversalSearchNotesParams,
  UniversalDeleteNoteParams,
  UniversalGetAttributeOptionsParams,
} from '@/handlers/tool-configs/universal/types.js';

import type {
  JsonObject,
  UniversalRecord,
  UniversalRecordResult,
} from '@/types/attio.js';

// Import extracted services from Issue #489 Phase 2 & 3
import { UniversalDeleteService } from '@/services/UniversalDeleteService.js';
import { UniversalMetadataService } from '@/services/UniversalMetadataService.js';
import { UniversalUtilityService } from '@/services/UniversalUtilityService.js';
import { UniversalUpdateService } from '@/services/UniversalUpdateService.js';
import { UniversalRetrievalService } from '@/services/UniversalRetrievalService.js';
import { UniversalSearchService } from '@/services/UniversalSearchService.js';
import { UniversalCreateService } from '@/services/UniversalCreateService.js';
import {
  AttributeOptionsService,
  type AttributeOptionsResult,
} from '@/services/metadata/index.js';
import { getLazyAttioClient } from '@/api/lazy-client.js';
import {
  InvalidCursorError,
  issueNextCursor,
  rejectCursorWithOffset,
  resolveCollectionCursor,
  splitLookaheadPage,
} from '@/handlers/tools/result-cursor.js';

// Import existing handlers by resource type

import { getListAttributes, getListDetails } from '@/objects/lists.js';
import { getErrorStatus } from '@/utils/error-utilities.js';

import { getPersonDetails } from '@/objects/people/index.js';

import { getObjectRecord } from '@/objects/records/index.js';

import { getTask } from '@/objects/tasks.js';
import { getNote, listNotes, updateNote } from '@/objects/notes.js';
import { getCreateService } from '@/services/create/index.js';
import { debug, error as logError, OperationType } from '@/utils/logger.js';

// Note: Using direct Attio API client calls instead of object-specific note functions

// Import Attio API client for direct note operations
import {
  normalizeNote,
  normalizeNotes,
  unwrapAttio,
} from '@/utils/attio-response.js';

/**
 * Universal search handler - delegates to UniversalSearchService
 * Issue #1068: Lists returned in list-native format (UniversalRecordResult[])
 */
export async function handleUniversalSearch(
  params: UniversalSearchParams
): Promise<UniversalRecordResult[]> {
  return UniversalSearchService.searchRecords(params);
}

/**
 * Continuation-aware search page handler (U5/KTD6). Cursor-bearing calls
 * resolve, verify, and page through the service seam; the envelope carries
 * the sealed next cursor for the shared boundary to publish.
 */
export async function handleUniversalSearchPage(
  params: UniversalSearchParams,
  operation:
    | 'records_search'
    | 'records_search_advanced'
    | 'records_search_by_timeframe' = 'records_search'
): Promise<{
  data: UniversalRecordResult[];
  next_cursor: string | null;
  pagination: { supported: boolean; truncated: boolean };
}> {
  return UniversalSearchService.searchRecordsPage(params, operation);
}

/**
 * Universal get record details handler with performance optimization
 * Issue #1068: Lists returned in list-native format (UniversalRecord)
 */
export async function handleUniversalGetDetails(
  params: UniversalRecordDetailsParams
): Promise<UniversalRecordResult> {
  return UniversalRetrievalService.getRecordDetails(params);
}

/**
 * Universal create record handler with enhanced field validation
 */

/**
 * Universal note creation handler - uses Attio notes API directly
 */
export async function handleUniversalCreateNote(
  params: UniversalCreateNoteParams
): Promise<JsonObject> {
  const { resource_type, record_id, title, content, format } = params;

  try {
    // Use factory service for consistent behavior
    const service = getCreateService();
    const rawResult = await service.createNote({
      resource_type,
      record_id,
      title,
      content,
      format,
    });

    const { unwrapAttio, normalizeNote } =
      await import('@/utils/attio-response.js');

    const result = normalizeNote(unwrapAttio<JsonObject>(rawResult));
    debug(
      'universal.createNote',
      'Create note result',
      { hasResult: !!result },
      'handleUniversalCreateNote',
      OperationType.TOOL_EXECUTION
    );
    return result;
  } catch (error: unknown) {
    logError(
      'universal.createNote',
      'Failed to create note',
      error,
      // eslint-disable-next-line @typescript-eslint/no-explicit-any -- Error object structure varies, need flexible access
      { errorMessage: (error as any)?.message },
      'handleUniversalCreateNote',
      OperationType.TOOL_EXECUTION
    );
    return {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any -- Error object structure varies, need flexible access
      error: (error as any)?.message,
      success: false,
    };
  }
}

/**
 * Continuation-aware notes page (U5/KTD6).
 *
 * The /notes endpoint carries a native cursor in meta.next_cursor; it is
 * preserved sealed inside the issued token and replayed upstream on the next
 * page. Cursor+offset combinations are rejected and cursors are verified
 * against the caller's credential scope and record scope before any request.
 */
export async function handleUniversalGetNotesPage(
  params: UniversalGetNotesParams
): Promise<{
  data: JsonObject[];
  next_cursor: string | null;
  pagination: { supported: boolean; truncated: boolean };
}> {
  const { resource_type, record_id, limit = 20, offset = 0, cursor } = params;

  rejectCursorWithOffset(params);
  const scope = {
    operation: 'notes_list',
    resource: resource_type ?? 'notes',
    query: { record_id: record_id ?? null },
  };
  let upstreamCursor: string | undefined;
  let requestOffset = offset;
  if (cursor) {
    const resolved = resolveCollectionCursor(cursor, scope);
    if (resolved.pageSize !== limit) {
      throw new InvalidCursorError(
        'Continuation cursor page size does not match this request'
      );
    }
    requestOffset = resolved.offset;
    upstreamCursor = resolved.upstreamCursor;
  }

  // Validate key inputs early for clearer messages
  if (record_id && !resource_type) {
    throw new Error('Attio notes_list failed (400): invalid request');
  }

  try {
    // E2E-friendly fallback: when running E2E with mock mode, avoid real API calls
    // This enables retrieval tests to pass without ATTIO_API_KEY while still validating shapes
    if (
      process.env.E2E_MODE === 'true' &&
      process.env.USE_MOCK_DATA !== 'false'
    ) {
      return {
        data: [],
        next_cursor: null,
        pagination: { supported: true, truncated: false },
      };
    }

    const collected: JsonObject[] = [];
    let nextUpstreamCursor: string | undefined;
    while (collected.length < limit + 1) {
      const fetchSize = Math.min(limit + 1 - collected.length, 50);
      const response = await listNotes({
        ...(resource_type ? { parent_object: resource_type } : {}),
        ...(record_id ? { parent_record_id: record_id } : {}),
        limit: fetchSize,
        offset: requestOffset + collected.length,
        ...(upstreamCursor && collected.length === 0
          ? { cursor: upstreamCursor }
          : {}),
      });
      collected.push(
        ...normalizeNotes(response.data as Parameters<typeof normalizeNotes>[0])
      );
      nextUpstreamCursor = response.meta?.next_cursor;
      if (response.data.length < fetchSize || nextUpstreamCursor) break;
    }
    const { page: notes, hasMore } = splitLookaheadPage(collected, limit);
    const issued = issueNextCursor({
      scope,
      pageSize: limit,
      offset: requestOffset + notes.length,
      hasMore: hasMore || Boolean(nextUpstreamCursor),
      upstreamCursor:
        collected.length <= limit ? nextUpstreamCursor : undefined,
    });
    return {
      data: notes,
      next_cursor: issued.next_cursor,
      pagination: issued.pagination,
    };
  } catch (error: unknown) {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any -- Error object structure varies, need flexible access
    const anyErr = error as any;
    const status = anyErr?.response?.status;
    const message =
      anyErr?.response?.data?.error?.message ||
      anyErr?.message ||
      'Unknown error';
    const semanticMessage =
      status === 404
        ? 'record not found'
        : status === 400
          ? 'invalid request'
          : message.includes('not found')
            ? message
            : `invalid: ${message}`;
    throw new Error(
      `Attio notes_list failed${
        status ? ` (${status})` : ''
      }: ${semanticMessage}`
    );
  }
}

/**
 * Universal get note handler - fetches a single note and its full body by ID
 */
export async function handleUniversalGetNote(
  params: UniversalGetNoteParams
): Promise<JsonObject> {
  const rawResult = await getNote(params.note_id);
  return normalizeNote(unwrapAttio<JsonObject>(rawResult));
}

/**
 * Universal update note handler - updates an existing note via PATCH /v2/notes/{note_id}
 */
export async function handleUniversalUpdateNote(
  params: UniversalUpdateNoteParams
): Promise<JsonObject> {
  const { note_id, title, content, format } = params;
  const mode =
    (params as { mode?: 'replace' | 'append' | 'prepend' }).mode ?? 'replace';

  let effectiveContent = content;
  if (
    effectiveContent !== undefined &&
    (mode === 'append' || mode === 'prepend')
  ) {
    const existing = await handleUniversalGetNote({ note_id });
    const existingBody =
      (format === 'markdown'
        ? (existing.content_markdown as string | null)
        : (existing.content_plaintext as string | null)) ??
      (existing.content as string | null) ??
      '';
    const trimmedExisting =
      typeof existingBody === 'string' ? existingBody.trim() : '';
    if (trimmedExisting.length > 0) {
      effectiveContent =
        mode === 'append'
          ? `${trimmedExisting}\n\n${effectiveContent}`
          : `${effectiveContent}\n\n${trimmedExisting}`;
    }
  }

  const rawResult = await updateNote(note_id, {
    ...(title !== undefined ? { title } : {}),
    ...(effectiveContent !== undefined ? { content: effectiveContent } : {}),
    ...(format !== undefined ? { format } : {}),
  });
  return normalizeNote(unwrapAttio<JsonObject>(rawResult));
}

/**
 * Universal search notes handler - searches notes by content/title
 */
export async function handleUniversalSearchNotes(
  params: UniversalSearchNotesParams
): Promise<JsonObject[]> {
  const { resource_type, record_id, query, limit = 20, offset = 0 } = params;
  const client = getLazyAttioClient();

  const searchParams: Record<string, string> = {
    limit: limit.toString(),
    offset: offset.toString(),
  };

  if (record_id) searchParams.record_id = record_id;
  if (query) searchParams.q = query;

  const queryParams = new URLSearchParams(searchParams);
  const response = await client.get(`/notes?${queryParams}`);
  let notes = response.data.data || [];

  // Filter by resource type if specified
  if (resource_type) {
    const resourceTypeMap: Record<string, string> = {
      [UniversalResourceType.COMPANIES]: 'companies',
      [UniversalResourceType.PEOPLE]: 'people',
      [UniversalResourceType.DEALS]: 'deals',
    };
    const parentObject = resourceTypeMap[resource_type];
    if (parentObject) {
      notes = notes.filter(
        (note: JsonObject) => note.parent_object === parentObject
      );
    }
  }

  return notes;
}

/**
 * Universal delete note handler - deletes notes
 */
export async function handleUniversalDeleteNote(
  params: UniversalDeleteNoteParams
): Promise<{ success: boolean; note_id: string }> {
  const { note_id } = params;
  const client = getLazyAttioClient();

  await client.delete(`/notes/${note_id}`);
  return { success: true, note_id };
}

/**
 * Universal create record handler - delegates to UniversalCreateService
 */
export async function handleUniversalCreate(
  params: UniversalCreateParams
): Promise<UniversalRecord> {
  if (params.resource_type === UniversalResourceType.LISTS) {
    // List access controls (workspace_access, workspace_member_access) ship
    // on the dedicated list tools; the strategy wiring stays live for the
    // moment this gate is lifted.
    throw new Error(
      'resource_type "lists" is not supported by records_create. Use dedicated list tools for administrative list operations.'
    );
  }
  return UniversalCreateService.createRecord(params);
}

/**
 * Universal update record handler with enhanced field validation
 */
export async function handleUniversalUpdate(
  params: UniversalUpdateParams
): Promise<UniversalRecord> {
  if (params.resource_type === UniversalResourceType.LISTS) {
    // Dedicated list tools own list access controls (see create gate above).
    throw new Error(
      'resource_type "lists" is not supported by records_update. Use dedicated list tools for administrative list operations.'
    );
  }
  return UniversalUpdateService.updateRecord(params);
}

/**
 * Universal delete record handler - delegates to UniversalDeleteService
 */
export async function handleUniversalDelete(
  params: UniversalDeleteParams
): Promise<{ success: boolean; record_id: string }> {
  if (params.resource_type === UniversalResourceType.LISTS) {
    throw new Error(
      'resource_type "lists" is not supported by records_delete. Use dedicated list tools for administrative list operations.'
    );
  }
  return UniversalDeleteService.deleteRecord(params);
}

/**
 * Universal get attributes handler
 */
export async function handleUniversalGetAttributes(
  params: UniversalAttributesParams
): Promise<JsonObject> {
  return UniversalMetadataService.getAttributes(params);
}

/**
 * Universal discover attributes handler
 */
export async function handleUniversalDiscoverAttributes(
  resource_type: string,
  options?: {
    categories?: string[]; // NEW: Category filtering support
  }
): Promise<JsonObject> {
  return UniversalMetadataService.discoverAttributes(resource_type, options);
}

/**
 * Object slug mapping for resource types
 */
const OBJECT_SLUG_MAP: Record<string, string> = {
  companies: 'companies',
  people: 'people',
  deals: 'deals',
  tasks: 'tasks',
  records: 'records',
  lists: 'lists',
  notes: 'notes',
};

export const normalizeAttributeValue = (value: string): string =>
  value.trim().toLowerCase();

const levenshteinDistance = (a: string, b: string): number => {
  const matrix: number[][] = [];

  for (let i = 0; i <= a.length; i++) {
    matrix[i] = [i];
  }

  for (let j = 0; j <= b.length; j++) {
    matrix[0][j] = j;
  }

  for (let i = 1; i <= a.length; i++) {
    for (let j = 1; j <= b.length; j++) {
      if (a[i - 1] === b[j - 1]) {
        matrix[i][j] = matrix[i - 1][j - 1];
      } else {
        matrix[i][j] = Math.min(
          matrix[i - 1][j - 1] + 1,
          matrix[i][j - 1] + 1,
          matrix[i - 1][j] + 1
        );
      }
    }
  }

  return matrix[a.length][b.length];
};

const getAttributeSchema = async (
  objectSlug: string
): Promise<
  Array<{
    name?: string;
    title?: string;
    api_slug?: string;
  }>
> => {
  const schema = await handleUniversalDiscoverAttributes(
    objectSlug as UniversalResourceType
  );
  return ((schema as Record<string, unknown>).all || []) as Array<{
    name?: string;
    title?: string;
    api_slug?: string;
  }>;
};

/**
 * Resolve display name to API slug for an attribute
 * Fetches attribute metadata and finds the slug by title match
 *
 * @param objectSlug - The object slug (e.g., "deals", "companies")
 * @param displayName - The display name to resolve (e.g., "Deal stage")
 * @returns The API slug if found, or null
 */
export async function resolveAttributeDisplayName(
  objectSlug: string,
  displayName: string
): Promise<string | null> {
  try {
    const allAttrs = await getAttributeSchema(objectSlug);
    const normalizedInput = normalizeAttributeValue(displayName);

    const exactMatch = allAttrs.find((attr) => {
      const candidates = [attr.title, attr.name, attr.api_slug].filter(Boolean);
      return candidates.some(
        (candidate) =>
          normalizeAttributeValue(candidate as string) === normalizedInput
      );
    });
    if (exactMatch?.api_slug) {
      debug(
        'shared-handlers',
        `Resolved display name "${displayName}" to API slug "${exactMatch.api_slug}"`,
        { attribute: displayName, resolvedSlug: exactMatch.api_slug },
        'resolveDisplayName',
        OperationType.DATA_PROCESSING
      );
      return exactMatch.api_slug;
    }

    const partialMatch = allAttrs.find((attr) => {
      const title = attr.title ? normalizeAttributeValue(attr.title) : null;
      const slug = attr.api_slug
        ? normalizeAttributeValue(attr.api_slug)
        : null;
      return (
        (title && title.includes(normalizedInput)) ||
        (slug && slug.includes(normalizedInput)) ||
        (title && normalizedInput.includes(title)) ||
        (slug && normalizedInput.includes(slug))
      );
    });
    if (partialMatch?.api_slug) {
      debug(
        'shared-handlers',
        `Resolved display name "${displayName}" to API slug "${partialMatch.api_slug}" via partial match`,
        { attribute: displayName, resolvedSlug: partialMatch.api_slug },
        'resolveDisplayName',
        OperationType.DATA_PROCESSING
      );
      return partialMatch.api_slug;
    }

    const typoCandidates = allAttrs
      .filter((attr) => attr.api_slug)
      .map((attr) => {
        const slug = attr.api_slug as string;
        const title = attr.title || attr.name || slug;
        return {
          slug,
          distance: Math.min(
            levenshteinDistance(normalizedInput, normalizeAttributeValue(slug)),
            levenshteinDistance(
              normalizedInput,
              normalizeAttributeValue(title as string)
            )
          ),
        };
      })
      .filter((candidate) => candidate.distance <= 2)
      .sort((a, b) => a.distance - b.distance);

    if (typoCandidates.length > 0) {
      debug(
        'shared-handlers',
        `Resolved display name "${displayName}" to API slug "${typoCandidates[0].slug}" via typo tolerance`,
        { attribute: displayName, resolvedSlug: typoCandidates[0].slug },
        'resolveDisplayName',
        OperationType.DATA_PROCESSING
      );
      return typoCandidates[0].slug;
    }

    return null;
  } catch {
    // If discovery fails, return null - the original error will be shown
    return null;
  }
}

export const getSimilarAttributeSlugs = async (
  objectSlug: string,
  attribute: string,
  maxResults = 3
): Promise<string[]> => {
  try {
    const allAttrs = await getAttributeSchema(objectSlug);
    const normalizedInput = normalizeAttributeValue(attribute);
    const candidates = allAttrs
      .filter((attr) => attr.api_slug)
      .map((attr) => {
        const slug = attr.api_slug as string;
        const title = attr.title || attr.name || slug;
        return {
          slug,
          distance: Math.min(
            levenshteinDistance(normalizedInput, normalizeAttributeValue(slug)),
            levenshteinDistance(
              normalizedInput,
              normalizeAttributeValue(title as string)
            )
          ),
        };
      })
      .sort((a, b) => a.distance - b.distance);

    const partials = allAttrs
      .filter((attr) => attr.api_slug)
      .filter((attr) => {
        const title = attr.title ? normalizeAttributeValue(attr.title) : '';
        const slug = attr.api_slug
          ? normalizeAttributeValue(attr.api_slug)
          : '';
        return (
          title.includes(normalizedInput) ||
          slug.includes(normalizedInput) ||
          normalizedInput.includes(title) ||
          normalizedInput.includes(slug)
        );
      })
      .map((attr) => attr.api_slug as string);

    const combined = [
      ...partials,
      ...candidates.map((candidate) => candidate.slug),
    ];
    const unique: string[] = [];
    for (const slug of combined) {
      if (!unique.includes(slug)) {
        unique.push(slug);
      }
    }
    return unique.slice(0, maxResults);
  } catch {
    return [];
  }
};

/**
 * Universal get attribute options handler
 * Retrieves valid options for select, multi-select, and status attributes
 *
 * Supports both API slugs (e.g., "stage") and display names (e.g., "Deal stage")
 */
export async function handleUniversalGetAttributeOptions(
  params: UniversalGetAttributeOptionsParams
): Promise<AttributeOptionsResult> {
  const { resource_type, attribute, list_id, show_archived } = params;

  const normalizedType = resource_type.trim().toLowerCase();
  const isListTarget = normalizedType === UniversalResourceType.LISTS;

  if (isListTarget) {
    const trimmedListId = typeof list_id === 'string' ? list_id.trim() : '';
    if (!trimmedListId) {
      throw Object.assign(
        new Error(
          'list_id is required when resource_type is "lists". Use lists_list to discover list IDs or slugs.'
        ),
        { code: 'VALIDATION_ERROR', status: 400 }
      );
    }

    return fetchOptionsWithDisplayNameFallback({
      targetLabel: `list "${trimmedListId}"`,
      discoverHint: `lists_get_attributes(listId="${trimmedListId}")`,
      attribute,
      fetchOptions: (attrSlug) =>
        AttributeOptionsService.getListOptions(
          trimmedListId,
          attrSlug,
          show_archived
        ),
      loadAttributes: async () => {
        const attrs = await getListAttributes(trimmedListId);
        return attrs as Array<{
          name?: string;
          title?: string;
          api_slug?: string;
        }>;
      },
    });
  }

  // Map standard resource type or keep custom object slug/UUID as-is
  const objectSlug = OBJECT_SLUG_MAP[normalizedType] || resource_type.trim();

  return fetchOptionsWithDisplayNameFallback({
    targetLabel: objectSlug,
    discoverHint: `records_discover_attributes(resource_type="${objectSlug}")`,
    attribute,
    fetchOptions: (attrSlug) =>
      AttributeOptionsService.getOptions(objectSlug, attrSlug, show_archived),
    loadAttributes: async () => {
      try {
        return await getAttributeSchema(objectSlug);
      } catch {
        // Custom object slugs not registered in static mapping config can still
        // be discovered via the records object-attribute endpoint.
        const schema =
          await UniversalMetadataService.discoverAttributesForResourceType(
            UniversalResourceType.RECORDS,
            { objectSlug }
          );
        return ((schema as Record<string, unknown>).attributes ||
          (schema as Record<string, unknown>).all ||
          []) as Array<{
          name?: string;
          title?: string;
          api_slug?: string;
        }>;
      }
    },
  });
}

async function fetchOptionsWithDisplayNameFallback(params: {
  targetLabel: string;
  discoverHint: string;
  attribute: string;
  fetchOptions: (attrSlug: string) => Promise<AttributeOptionsResult>;
  loadAttributes: () => Promise<
    Array<{ name?: string; title?: string; api_slug?: string }>
  >;
}): Promise<AttributeOptionsResult> {
  const { targetLabel, discoverHint, attribute, fetchOptions, loadAttributes } =
    params;

  try {
    return await fetchOptions(attribute);
  } catch (firstError) {
    const firstStatus = getErrorStatus(firstError);
    if (firstStatus === 401 || firstStatus === 403) {
      throw firstError;
    }

    let latestError: unknown = firstError;
    const mightBeDisplayName =
      attribute.includes(' ') || /[A-Z]/.test(attribute);

    let allAttrs: Array<{
      name?: string;
      title?: string;
      api_slug?: string;
    }> | null = null;

    const getAttrs = async () => {
      if (allAttrs === null) {
        allAttrs = await loadAttributes();
      }
      return allAttrs;
    };

    if (mightBeDisplayName) {
      try {
        const attrs = await getAttrs();
        const normalizedInput = normalizeAttributeValue(attribute);
        const resolved = findBestAttributeSlugMatch(attrs, normalizedInput);
        if (resolved && resolved !== attribute) {
          debug(
            'shared-handlers',
            `Resolved display name "${attribute}" to API slug "${resolved}"`,
            { attribute, resolvedSlug: resolved },
            'resolveDisplayName',
            OperationType.DATA_PROCESSING
          );
          try {
            return await fetchOptions(resolved);
          } catch (retryError) {
            if (
              getErrorStatus(retryError) === 401 ||
              getErrorStatus(retryError) === 403
            ) {
              throw retryError;
            }
            latestError = retryError;
          }
        }
      } catch (discoveryError) {
        if (
          getErrorStatus(discoveryError) === 401 ||
          getErrorStatus(discoveryError) === 403
        ) {
          throw discoveryError;
        }
      }
    }

    const errorMsg =
      latestError instanceof Error ? latestError.message : String(latestError);
    const latestStatus = getErrorStatus(latestError);

    try {
      const attrs = await getAttrs();
      const normalizedAttr = normalizeAttributeValue(attribute);
      const displayNameMatch = attrs.find((attr) => {
        const title = attr.title ? normalizeAttributeValue(attr.title) : '';
        const name = attr.name ? normalizeAttributeValue(attr.name) : '';
        return title === normalizedAttr || name === normalizedAttr;
      });
      if (
        displayNameMatch?.api_slug &&
        displayNameMatch.api_slug !== attribute
      ) {
        try {
          return await fetchOptions(displayNameMatch.api_slug);
        } catch (retryError) {
          latestError = retryError;
        }
      }

      const slugExists = attrs.some(
        (attr) =>
          attr.api_slug &&
          normalizeAttributeValue(attr.api_slug) === normalizedAttr
      );
      if (attrs.length > 0 && !slugExists) {
        const suggestions = findSimilarAttributeSlugsFromList(attrs, attribute);
        const suggestionText =
          suggestions.length > 0
            ? ` Did you mean: ${suggestions.map((s) => `"${s}"`).join(', ')}?`
            : '';
        const notFoundError = new Error(
          `Attribute "${attribute}" not found on ${targetLabel}.${suggestionText}\n\n` +
            `Use API slugs (e.g., "stage" not "Deal stage"). Run ${discoverHint} to see available attribute slugs.`
        );
        Object.assign(notFoundError, { status: 404 });
        throw notFoundError;
      }
    } catch (resolutionError) {
      if (
        resolutionError instanceof Error &&
        resolutionError.message.includes('not found on')
      ) {
        throw resolutionError;
      }
    }

    const finalError = new Error(
      `${errorMsg}\n\nTip: Use the API slug (e.g., "stage") not the display name (e.g., "Deal stage"). ` +
        `Run ${discoverHint} to see available attribute slugs.`
    );
    if (latestStatus !== undefined) {
      Object.assign(finalError, { status: latestStatus });
    }
    throw finalError;
  }
}

function findBestAttributeSlugMatch(
  allAttrs: Array<{ name?: string; title?: string; api_slug?: string }>,
  normalizedInput: string
): string | null {
  const exactMatch = allAttrs.find((attr) => {
    const candidates = [attr.title, attr.name, attr.api_slug].filter(Boolean);
    return candidates.some(
      (candidate) =>
        normalizeAttributeValue(candidate as string) === normalizedInput
    );
  });
  if (exactMatch?.api_slug) return exactMatch.api_slug;

  const partialMatch = allAttrs.find((attr) => {
    const title = attr.title ? normalizeAttributeValue(attr.title) : null;
    const slug = attr.api_slug ? normalizeAttributeValue(attr.api_slug) : null;
    return (
      (title && title.includes(normalizedInput)) ||
      (slug && slug.includes(normalizedInput)) ||
      (title && normalizedInput.includes(title)) ||
      (slug && normalizedInput.includes(slug))
    );
  });
  if (partialMatch?.api_slug) return partialMatch.api_slug;

  const typoCandidates = allAttrs
    .filter((attr) => attr.api_slug)
    .map((attr) => {
      const slug = attr.api_slug as string;
      const title = attr.title || attr.name || slug;
      return {
        slug,
        distance: Math.min(
          levenshteinDistance(normalizedInput, normalizeAttributeValue(slug)),
          levenshteinDistance(
            normalizedInput,
            normalizeAttributeValue(title as string)
          )
        ),
      };
    })
    .filter((candidate) => candidate.distance <= 2)
    .sort((a, b) => a.distance - b.distance);

  return typoCandidates[0]?.slug ?? null;
}

function findSimilarAttributeSlugsFromList(
  allAttrs: Array<{ name?: string; title?: string; api_slug?: string }>,
  attribute: string,
  maxResults = 3
): string[] {
  const normalizedInput = normalizeAttributeValue(attribute);
  return allAttrs
    .filter((attr) => attr.api_slug)
    .map((attr) => {
      const slug = attr.api_slug as string;
      const title = attr.title || attr.name || slug;
      return {
        slug,
        distance: Math.min(
          levenshteinDistance(normalizedInput, normalizeAttributeValue(slug)),
          levenshteinDistance(
            normalizedInput,
            normalizeAttributeValue(title as string)
          )
        ),
      };
    })
    .sort((a, b) => a.distance - b.distance)
    .slice(0, maxResults)
    .map((c) => c.slug);
}

/**
 * Universal get detailed info handler
 */
export async function handleUniversalGetDetailedInfo(
  params: UniversalDetailedInfoParams
): Promise<JsonObject> {
  const { resource_type, record_id } = params;

  // Return the full record for all resource types using standard endpoints
  switch (resource_type) {
    case UniversalResourceType.COMPANIES:
      return getObjectRecord('companies', record_id);
    case UniversalResourceType.PEOPLE:
      return getPersonDetails(record_id);
    case UniversalResourceType.LISTS: {
      return getListDetails(record_id);
    }
    case UniversalResourceType.DEALS:
      return getObjectRecord('deals', record_id);
    case UniversalResourceType.TASKS:
      return getTask(record_id);
    case UniversalResourceType.RECORDS:
      return getObjectRecord('records', record_id);
    default:
      throw new Error(
        `Unsupported resource type for detailed info: ${resource_type}`
      );
  }
}

/**
 * Utility function to format resource type for display
 */
export function formatResourceType(
  resourceType: UniversalResourceType
): string {
  return UniversalUtilityService.formatResourceType(resourceType);
}

/**
 * Utility function to get singular form of resource type
 */
export function getSingularResourceType(resourceType: string): string {
  return UniversalUtilityService.getSingularResourceType(resourceType);
}

/**
 * Utility function to validate resource type
 */
export function isValidResourceType(
  resourceType: string
): resourceType is UniversalResourceType {
  return UniversalUtilityService.isValidResourceType(resourceType);
}
