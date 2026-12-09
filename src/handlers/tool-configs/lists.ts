/**
 * Lists-related tool configurations
 */
import { defineOperationTool } from '@/handlers/tools/operation-descriptor.js';

import { AttioList, AttioListEntry } from '@/types/attio.js';
import { isValidUUID } from '@/utils/validation/uuid-validation.js';
import {
  getLists,
  getListDetails,
  getListAttributes,
  getListEntries,
  getListEntry,
  addRecordToList,
  upsertListEntry,
  removeRecordFromList,
  updateListEntry,
  getRecordListMemberships,
} from '@/objects/lists.js';
import {
  GetListsToolConfig,
  ToolConfig,
  GetListEntriesToolConfig,
  ListActionToolConfig,
  CreateListToolConfig,
  UpdateListConfigurationToolConfig,
} from '@/handlers/tool-types.js';
import {
  listCollectionResultContract,
  listConfigResultContract,
  listDetailsResultContract,
  listEntryCollectionResultContract,
  listEntryDeleteResultContract,
  listEntryResultContract,
  listMembershipCollectionResultContract,
  metadataResultContract,
} from '@/handlers/tools/result-schemas.js';
import {
  normalizeListCollection,
  normalizeListConfig,
  normalizeListDetails,
  normalizeListEntry,
  normalizeListEntryCollection,
  normalizeListEntryDelete,
  normalizeListMemberships,
} from '@/handlers/tool-configs/list-result-adapters.js';
import { normalizeMetadata } from '@/handlers/tool-configs/universal/read-result-adapters.js';
import {
  InvalidCursorError,
  issueNextCursor,
  rejectCursorWithOffset,
  resolveCollectionCursor,
  splitLookaheadPage,
} from '@/handlers/tools/result-cursor.js';
import {
  formatListAttributes,
  formatListCreate,
  formatListDetails,
  formatListEntriesPage,
  formatListEntryGet,
  formatListEntryUpsert,
  formatListEntryAdd,
  formatListEntryRemove,
  formatListEntryUpdate,
  formatListMemberships,
  formatListsCollection,
  formatListUpdateConfiguration,
} from '@/handlers/tool-configs/list-formatters.js';

/**
 * lists_list reports a finite, bounded directory. A cursor argument is a
 * continuation request against a family that cannot continue: reject it before
 * any Attio request (KTD6) instead of silently returning the first page.
 */
async function handleGetListsCursorAware(
  cursor?: unknown
): Promise<AttioList[]> {
  if (typeof cursor === 'string' && cursor.length > 0) {
    throw new InvalidCursorError(
      'lists_list is a finite bounded collection and does not support continuation cursors'
    );
  }
  return getLists();
}

/**
 * U5 continuation page for list entries (KTD6): offset-backed body pagination
 * with a one-item lookahead. The cursor is verified against the caller's
 * credential scope and list scope before any Attio request.
 */
async function handleListEntriesCursorPage(input: {
  listId: string;
  limit?: number;
  offset?: number;
  cursor?: string;
}): Promise<{
  data: AttioListEntry[];
  next_cursor: string | null;
  pagination: { supported: boolean; truncated: boolean };
}> {
  rejectCursorWithOffset({ cursor: input.cursor, offset: input.offset });
  const pageSize = input.limit ?? 20;
  const scope = {
    operation: 'list_entries_list',
    resource: input.listId,
    query: null,
  };
  let offset = input.offset ?? 0;
  if (input.cursor) {
    const resolved = resolveCollectionCursor(input.cursor, scope);
    if (resolved.pageSize !== pageSize) {
      throw new InvalidCursorError(
        'Continuation cursor page size does not match this request'
      );
    }
    offset = resolved.offset;
  }
  const page = await getListEntries(input.listId, pageSize + 1, offset);
  const { page: entries, hasMore } = splitLookaheadPage(page, pageSize);
  const issued = issueNextCursor({
    scope,
    pageSize,
    offset: offset + entries.length,
    hasMore,
  });
  return {
    data: entries,
    next_cursor: issued.next_cursor,
    pagination: issued.pagination,
  };
}

// Lists tool configurations
export const listsToolConfigs = {
  getLists: {
    name: 'lists_list',
    ...listCollectionResultContract,
    structuredOutput: normalizeListCollection,
    handler: handleGetListsCursorAware,
    formatResult: formatListsCollection,
  } as GetListsToolConfig,
  getRecordListMemberships: {
    name: 'records_get_list_memberships',
    ...listMembershipCollectionResultContract,
    structuredOutput: normalizeListMemberships,
    handler: getRecordListMemberships,
    formatResult: formatListMemberships,
  } as ToolConfig,
  getListDetails: {
    name: 'lists_get',
    ...listDetailsResultContract,
    structuredOutput: normalizeListDetails,
    handler: async (listId: string) => {
      // Let Attio API decide if list ID is valid (supports UUIDs and slugs)
      return await getListDetails(listId);
    },
    formatResult: formatListDetails,
  } as ToolConfig,
  getListAttributes: {
    name: 'lists_get_attributes',
    ...metadataResultContract,
    structuredOutput: normalizeMetadata,
    handler: async (listId: string) => {
      return await getListAttributes(listId);
    },
    formatResult: formatListAttributes,
  } as ToolConfig,
  getListEntries: {
    name: 'list_entries_list',
    ...listEntryCollectionResultContract,
    structuredOutput: normalizeListEntryCollection,
    handler: async (
      listId: string,
      limit?: number,
      offset?: number,
      _filters?: unknown,
      cursor?: unknown
    ) => {
      // UUID validation - hard fail for invalid list IDs
      if (!isValidUUID(listId)) {
        throw Object.assign(
          new Error(`Invalid list_id: must be a UUID. Got: ${listId}`),
          {
            code: 'VALIDATION_ERROR',
          }
        );
      }
      return handleListEntriesCursorPage({
        listId,
        limit,
        offset,
        cursor: typeof cursor === 'string' ? cursor : undefined,
      });
    },
    formatResult: formatListEntriesPage,
  } as GetListEntriesToolConfig,
  getListEntry: {
    name: 'list_entries_get',
    ...listEntryResultContract,
    structuredOutput: normalizeListEntry,
    handler: async (listId: string, entryId: string) => {
      if (!listId || typeof listId !== 'string' || !listId.trim()) {
        throw Object.assign(new Error('Invalid listId: must be non-empty'), {
          code: 'VALIDATION_ERROR',
        });
      }
      if (!isValidUUID(entryId)) {
        throw Object.assign(
          new Error(`Invalid entryId: must be a UUID. Got: ${entryId}`),
          { code: 'VALIDATION_ERROR' }
        );
      }
      return await getListEntry(listId.trim(), entryId);
    },
    idParams: ['listId', 'entryId'],
    formatResult: formatListEntryGet,
  } as ToolConfig,
  upsertListEntry: {
    name: 'list_entries_upsert',
    ...listEntryResultContract,
    structuredOutput: normalizeListEntry,
    handler: async (
      listId: string,
      recordId: string,
      objectType: string,
      entryValues?: Record<string, unknown>
    ) => {
      if (!listId || typeof listId !== 'string' || !listId.trim()) {
        throw Object.assign(new Error('Invalid listId: must be non-empty'), {
          code: 'VALIDATION_ERROR',
        });
      }
      if (!isValidUUID(recordId)) {
        throw Object.assign(
          new Error(`Invalid recordId: must be a UUID. Got: ${recordId}`),
          { code: 'VALIDATION_ERROR' }
        );
      }
      return await upsertListEntry(
        listId.trim(),
        recordId,
        objectType,
        entryValues
      );
    },
    idParams: ['listId', 'recordId'],
    formatResult: formatListEntryUpsert,
  } as ToolConfig,
  addRecordToList: {
    name: 'list_entries_add',
    ...listEntryResultContract,
    structuredOutput: normalizeListEntry,
    handler: async (
      listId: string,
      recordId: string,
      objectType: string,
      values?: Record<string, unknown>
    ) => {
      // UUID validation - hard fail for invalid list IDs
      if (!isValidUUID(listId)) {
        throw Object.assign(
          new Error(`Invalid list_id: must be a UUID. Got: ${listId}`),
          {
            code: 'VALIDATION_ERROR',
          }
        );
      }
      return await addRecordToList(listId, recordId, objectType, values);
    },
    idParams: ['listId', 'recordId'],
    formatResult: formatListEntryAdd,
  } as ToolConfig,
  removeRecordFromList: {
    name: 'list_entries_remove',
    ...listEntryDeleteResultContract,
    structuredOutput: normalizeListEntryDelete,
    handler: async (listId: string, entryId: string) => {
      // UUID validation - hard fail for invalid list IDs
      if (!isValidUUID(listId)) {
        throw Object.assign(
          new Error(`Invalid list_id: must be a UUID. Got: ${listId}`),
          {
            code: 'VALIDATION_ERROR',
          }
        );
      }
      return await removeRecordFromList(listId, entryId);
    },
    idParams: ['listId', 'entryId'],
    formatResult: formatListEntryRemove,
  } as ListActionToolConfig<boolean>,
  updateListEntry: {
    name: 'list_entries_update',
    ...listEntryResultContract,
    structuredOutput: normalizeListEntry,
    handler: updateListEntry,
    formatResult: formatListEntryUpdate,
  } as ToolConfig,

  // Dedicated list configuration tools (Issue #1195)
  createList: {
    name: 'lists_create',
    type: 'createList' as const,
    ...listConfigResultContract,
    structuredOutput: normalizeListConfig,
    handler: () => {
      // Placeholder - actual routing happens in dispatcher
      throw new Error('Direct handler call not supported - use dispatcher');
    },
    formatResult: formatListCreate,
  } as CreateListToolConfig,

  updateListConfiguration: {
    name: 'lists_update_configuration',
    type: 'updateListConfiguration' as const,
    ...listConfigResultContract,
    structuredOutput: normalizeListConfig,
    handler: () => {
      // Placeholder - actual routing happens in dispatcher
      throw new Error('Direct handler call not supported - use dispatcher');
    },
    formatResult: formatListUpdateConfiguration,
  } as UpdateListConfigurationToolConfig,
};

// Lists tool definitions
export const listsToolDefinitions = [
  defineOperationTool({
    name: 'lists_list',
    facts: {
      operation: {
        customObjectSlugs: false,
        authRequired: true,
        action: 'read',
        resourceTypes: ['lists'],
        readOnly: true,
        destructive: false,
        idempotent: true,
        pagination: { kind: 'offset', supported: false, cap: null },
      },
      guidance: {
        capability: 'List every CRM list visible to the workspace.',
        boundaries: 'create or modify lists.',
        constraints:
          'Returns all visible lists; no paging controls are exposed.',
        recovery: 'Inspect one list with lists_get for its schema.',
        alternatives: ['lists_get'],
      },
    },
    inputSchema: {
      type: 'object',
      properties: {},
      additionalProperties: false,
    },
  }),
  defineOperationTool({
    name: 'records_get_list_memberships',
    facts: {
      operation: {
        customObjectSlugs: false,
        action: 'read',
        resourceTypes: ['lists', 'companies', 'people'],
        authRequired: true,
        readOnly: true,
        destructive: false,
        idempotent: true,
        pagination: { kind: 'offset', supported: false, cap: null },
      },
      guidance: {
        capability: 'Find every list that contains one record.',
        boundaries: 'change membership, or read list entries themselves.',
        constraints:
          'Requires recordId; walks 5 lists in parallel by default (max 20).',
        recovery: 'Verify the record identifier with records_search first.',
        alternatives: ['list_entries_filter_by_parent_id'],
      },
    },
    inputSchema: {
      type: 'object',
      properties: {
        recordId: {
          type: 'string',
          description: 'ID of the record to find in lists',
          example: '550e8400-e29b-41d4-a716-446655440000',
        },
        objectType: {
          type: 'string',
          description: 'Type of record (e.g., "companies", "people")',
          enum: ['companies', 'people'],
        },
        includeEntryValues: {
          type: 'boolean',
          description:
            'Whether to include entry values in the response (e.g., stage, status)',
          default: false,
        },
        batchSize: {
          type: 'number',
          description:
            'Number of lists to process in parallel (1-20, default: 5)',
          minimum: 1,
          maximum: 20,
          default: 5,
        },
      },
      required: ['recordId'],
      additionalProperties: false,
    },
  }),
  defineOperationTool({
    name: 'lists_get',
    facts: {
      operation: {
        customObjectSlugs: false,
        authRequired: true,
        pagination: { kind: 'none', supported: false, cap: null },
        action: 'read',
        resourceTypes: ['lists'],
        readOnly: true,
        destructive: false,
        idempotent: true,
      },
      guidance: {
        capability: 'Read the schema and configuration of one list.',
        boundaries: 'change list structure or read its entries.',
        constraints: 'Accepts a list UUID or slug.',
        recovery: 'Discover identifiers with lists_list first.',
        alternatives: [
          'list_entries_list',
          'lists_get_attributes',
          'lists_create',
        ],
      },
    },
    inputSchema: {
      type: 'object',
      properties: {
        listId: {
          type: 'string',
          description: 'ID or slug of the list to get details for',
          example: 'sales-pipeline',
        },
      },
      required: ['listId'],
      additionalProperties: false,
    },
  }),
  defineOperationTool({
    name: 'lists_get_attributes',
    facts: {
      operation: {
        customObjectSlugs: false,
        authRequired: true,
        pagination: { kind: 'none', supported: false, cap: null },
        action: 'metadata',
        resourceTypes: ['lists'],
        readOnly: true,
        destructive: false,
        idempotent: true,
      },
      guidance: {
        capability: 'List all attributes configured on a specific CRM list.',
        boundaries: 'modify list attributes, or read list entries.',
        constraints:
          'Accepts a list UUID or API slug; requires list_configuration:read scope.',
        recovery:
          'Discover list IDs or slugs with lists_list; fetch option values with records_get_attribute_options.',
        alternatives: [
          'lists_list',
          'lists_get',
          'records_get_attribute_options',
        ],
      },
    },
    inputSchema: {
      type: 'object',
      properties: {
        listId: {
          type: 'string',
          description: 'UUID or API slug of the list to get attributes for',
          example: 'sales-pipeline',
        },
      },
      required: ['listId'],
      additionalProperties: false,
    },
  }),
  defineOperationTool({
    name: 'list_entries_list',
    facts: {
      operation: {
        customObjectSlugs: false,
        authRequired: true,
        action: 'read',
        resourceTypes: ['lists'],
        readOnly: true,
        destructive: false,
        idempotent: true,
        pagination: { kind: 'cursor', supported: true, cap: null },
      },
      guidance: {
        capability:
          'List or filter entries in a list, including by attribute or parent record.',
        boundaries: 'change memberships; use list entry write tools.',
        constraints:
          'Requires listId UUID; supports optional attributeSlug/condition/value, nested filters, parentObjectType/parentAttributeSlug, or parentRecordId. Cursor applies to unfiltered listing only.',
        recovery: 'Confirm attribute slugs with lists_get_attributes.',
        alternatives: ['list_entries_get', 'records_get_list_memberships'],
      },
    },
    inputSchema: {
      type: 'object',
      properties: {
        listId: {
          type: 'string',
          description: 'UUID of the list',
        },
        attributeSlug: {
          type: 'string',
          description: 'Single-attribute filter slug (e.g., stage, status)',
        },
        condition: {
          type: 'string',
          description:
            'Filter condition for attributeSlug or parentAttributeSlug',
          enum: [
            'equals',
            'not_equals',
            'contains',
            'not_contains',
            'starts_with',
            'ends_with',
            'greater_than',
            'less_than',
            'greater_than_or_equals',
            'less_than_or_equals',
            'is_empty',
            'is_not_empty',
            'is_set',
            'is_not_set',
          ],
        },
        value: {
          description: 'Value for attributeSlug or parentAttributeSlug filter',
        },
        filters: {
          type: 'object',
          description:
            'Multi-condition filters: { filters: [{ attribute: { slug }, condition, value }], matchAny?: boolean }',
          additionalProperties: true,
        },
        parentObjectType: {
          type: 'string',
          enum: ['companies', 'people'],
          description: 'Parent object type for parent-attribute filtering',
        },
        parentAttributeSlug: {
          type: 'string',
          description: 'Parent record attribute slug',
        },
        parentRecordId: {
          type: 'string',
          description: 'Exact parent record UUID to filter by',
        },
        limit: {
          type: 'number',
          description: 'Max entries to fetch (default: 20)',
        },
        offset: {
          type: 'number',
          description: 'Offset for pagination (default: 0)',
        },
        cursor: {
          type: 'string',
          maxLength: 512,
          description: 'Continuation cursor from previous unfiltered page',
        },
      },
      required: ['listId'],
      additionalProperties: false,
    },
  }),
  defineOperationTool({
    name: 'list_entries_get',
    facts: {
      operation: {
        customObjectSlugs: true,
        authRequired: true,
        pagination: { kind: 'none', supported: false, cap: null },
        action: 'read',
        resourceTypes: ['lists'],
        readOnly: true,
        destructive: false,
        idempotent: true,
      },
      guidance: {
        capability:
          'Read a single list entry by entry UUID via GET /v2/lists/{list}/entries/{entry_id}.',
        boundaries: 'modify list entries or return multiple entries.',
        constraints:
          'Requires listId (list slug or UUID) and entryId (entry UUID, not parent record UUID).',
        recovery:
          'Use list_entries_list or list_entries_filter to find valid entry UUIDs.',
        alternatives: ['list_entries_list', 'list_entries_filter'],
      },
    },
    inputSchema: {
      type: 'object',
      properties: {
        listId: {
          type: 'string',
          description: 'List API slug or UUID',
          example: '550e8400-e29b-41d4-a716-446655440000',
        },
        entryId: {
          type: 'string',
          description: 'UUID of the list entry to fetch',
          example: '770e8400-e29b-41d4-a716-446655440002',
        },
      },
      required: ['listId', 'entryId'],
      additionalProperties: false,
    },
  }),
  defineOperationTool({
    name: 'list_entries_upsert',
    facts: {
      operation: {
        customObjectSlugs: true,
        authRequired: true,
        pagination: { kind: 'none', supported: false, cap: null },
        action: 'write',
        resourceTypes: ['lists', 'companies', 'people', 'deals'],
        readOnly: false,
        destructive: false,
        idempotent: true,
      },
      guidance: {
        capability:
          'Atomically create or update a list entry by parent record via PUT /v2/lists/{list}/entries.',
        boundaries:
          'create the underlying parent record or delete list entries.',
        constraints:
          'Requires listId (list slug or UUID), recordId (parent record UUID), and objectType (companies, people, deals, or custom object slug). Never auto-retried on uncertain failure.',
        recovery:
          'Verify list_entry:read-write scope and parent record UUID; inspect with list_entries_list before retrying after an uncertain error.',
        alternatives: ['list_entries_manage', 'list_entries_update'],
      },
    },
    inputSchema: {
      type: 'object',
      properties: {
        listId: {
          type: 'string',
          description: 'List API slug or UUID',
          example: '550e8400-e29b-41d4-a716-446655440000',
        },
        recordId: {
          type: 'string',
          description: 'UUID of the parent record to upsert in the list',
          example: '660e8400-e29b-41d4-a716-446655440001',
        },
        objectType: {
          type: 'string',
          description:
            'Parent object API slug or UUID (e.g., "companies", "people", "deals", or a custom object slug)',
          example: 'deals',
        },
        entryValues: {
          type: 'object',
          description:
            'Attribute values to set on the list entry (e.g., {"stage": "Qualified"})',
          additionalProperties: true,
          example: { stage: 'Qualified' },
        },
      },
      required: ['listId', 'recordId', 'objectType'],
      additionalProperties: false,
    },
  }),
  defineOperationTool({
    name: 'list_entries_add',
    facts: {
      operation: {
        customObjectSlugs: true,
        authRequired: true,
        pagination: { kind: 'none', supported: false, cap: null },
        action: 'write',
        resourceTypes: ['lists', 'companies', 'people', 'deals'],
        readOnly: false,
        destructive: false,
        idempotent: true,
      },
      guidance: {
        capability: 'Add an existing record to a list with initial values.',
        boundaries: 'create the record itself, or delete anything.',
        constraints:
          'May require explicit user approval from the host. Requires list UUID, record UUID, and object type; the record must exist first.',
        recovery: 'Create the record, then add it to the list.',
        alternatives: ['list_entries_upsert', 'records_create'],
      },
    },
    inputSchema: {
      type: 'object',
      properties: {
        listId: {
          type: 'string',
          description: 'UUID of the list to add the record to',
          example: '550e8400-e29b-41d4-a716-446655440000',
        },
        recordId: {
          type: 'string',
          description: 'UUID of the record to add to the list',
          example: '660e8400-e29b-41d4-a716-446655440001',
        },
        objectType: {
          type: 'string',
          description:
            'Parent object API slug or UUID (e.g., "companies", "people", "deals", or a custom object slug)',
          example: 'companies',
        },
        initialValues: {
          type: 'object',
          description:
            'Initial values for the list entry (e.g., {"stage": "Prospect"})',
          example: { stage: 'Qualified' },
        },
      },
      required: ['listId', 'recordId', 'objectType'],
      additionalProperties: false,
    },
  }),
  defineOperationTool({
    name: 'list_entries_remove',
    facts: {
      operation: {
        customObjectSlugs: false,
        authRequired: true,
        pagination: { kind: 'none', supported: false, cap: null },
        action: 'write',
        resourceTypes: ['lists'],
        readOnly: false,
        destructive: true,
        idempotent: true,
      },
      guidance: {
        capability: 'Remove a membership entry from a list.',
        boundaries: 'delete the underlying record; only membership changes.',
        constraints:
          'May require explicit user approval from the host. Requires listId and entryId (not the record UUID).',
        recovery: 'Locate the entry identifier with list_entries_list.',
        alternatives: ['list_entries_list'],
      },
    },
    inputSchema: {
      type: 'object',
      properties: {
        listId: {
          type: 'string',
          description: 'UUID of the list to remove the entry from',
          example: '550e8400-e29b-41d4-a716-446655440000',
        },
        entryId: {
          type: 'string',
          description: 'UUID of the list entry to remove (not the record ID)',
          example: '770e8400-e29b-41d4-a716-446655440002',
        },
      },
      required: ['listId', 'entryId'],
      additionalProperties: false,
    },
  }),
  defineOperationTool({
    name: 'list_entries_update',
    facts: {
      operation: {
        customObjectSlugs: false,
        authRequired: true,
        pagination: { kind: 'none', supported: false, cap: null },
        action: 'write',
        resourceTypes: ['lists'],
        readOnly: false,
        destructive: false,
        idempotent: true,
      },
      guidance: {
        capability: 'Update attributes on an existing list entry.',
        boundaries: 'update record attributes; use records_update for those.',
        constraints:
          'May require explicit user approval from the host. Requires listId, entryId, and an attributes object.',
        recovery: 'Read valid attributes and values with lists_get.',
        alternatives: ['list_entries_upsert', 'records_update'],
      },
    },
    inputSchema: {
      type: 'object',
      properties: {
        listId: {
          type: 'string',
          description: 'UUID of the list containing the entry',
          example: '550e8400-e29b-41d4-a716-446655440000',
        },
        entryId: {
          type: 'string',
          description: 'UUID of the list entry to update',
          example: '770e8400-e29b-41d4-a716-446655440002',
        },
        attributes: {
          type: 'object',
          description: 'Attributes to update on the list entry',
          properties: {
            stage: {
              type: 'string',
              description:
                "New stage value (e.g., 'Demo Scheduling', 'Interested', 'Won')",
              example: 'Demo Scheduling',
            },
          },
          additionalProperties: true,
        },
        overwrite_multiselect: {
          type: 'boolean',
          default: false,
          description:
            'When true, uses PUT /v2/lists/{list}/entries/{entry_id} to overwrite multiselect values instead of PATCH append semantics. Default false (PATCH).',
        },
      },
      required: ['listId', 'entryId', 'attributes'],
      additionalProperties: false,
    },
  }),
  // Dedicated list configuration tools (Issue #1195)
  defineOperationTool({
    name: 'lists_create',
    facts: {
      operation: {
        customObjectSlugs: false,
        authRequired: true,
        pagination: { kind: 'none', supported: false, cap: null },
        action: 'write',
        resourceTypes: ['lists'],
        readOnly: false,
        destructive: false,
        idempotent: false,
      },
      guidance: {
        capability: 'Create a new CRM list, optionally from a template.',
        boundaries: 'update an existing list or manage its entries.',
        constraints:
          'Requires name and parent_object; template defaults apply before validation; dry-run previews without creating.',
        recovery: 'Confirm the result with lists_list, then configure it.',
        alternatives: ['lists_update_configuration'],
      },
    },
    inputSchema: {
      type: 'object',
      properties: {
        name: {
          type: 'string',
          description: 'Name of the list to create',
          example: 'My Sales Pipeline',
        },
        parent_object: {
          type: 'string',
          description:
            'Object type this list is for (e.g., "companies", "people"). Auto-validated against workspace objects.',
          example: 'companies',
        },
        description: {
          type: 'string',
          description: 'Optional description for the list',
        },
        workspace_access: {
          type: 'string',
          description:
            'Workspace-wide access level for this list. Values: full-access, read-and-write, read-only, or "null" (private list; access granted only via workspace_member_access — sent to Attio as JSON null). New lists must have workspace_access=full-access or at least one member with full-access. Omitting both access fields defaults to full-access.',
          enum: ['full-access', 'read-and-write', 'read-only', 'null'],
        },
        workspace_member_access: {
          type: 'array',
          description:
            'Access granted to specific workspace members. Each entry grants a member a level. Member-level access can add access above the workspace default but cannot reduce it below workspace_access.',
          items: {
            type: 'object',
            properties: {
              workspace_member_id: {
                type: 'string',
                description: 'UUID of the workspace member to grant access to.',
              },
              level: {
                type: 'string',
                description: 'Access level for the member.',
                enum: ['full-access', 'read-and-write', 'read-only'],
              },
            },
            required: ['workspace_member_id', 'level'],
          },
        },
        template: {
          type: 'string',
          description:
            'Optional template name for smart defaults. Expands before validation so errors reference actual values.',
          enum: ['sales_pipeline', 'recruiting_tracker', 'support_queue'],
        },
        attributes: {
          type: 'object',
          description:
            'Additional list attributes (e.g., stages, custom fields). Merged onto template defaults if template is specified. Explicit first-class fields (workspace_access, workspace_member_access) take precedence over same-named keys here.',
          additionalProperties: true,
        },
        dry_run: {
          type: 'boolean',
          description:
            'Preview the creation without committing. Returns normalized preview of what would be created.',
          default: false,
        },
      },
      required: ['name', 'parent_object'],
      additionalProperties: false,
    },
  }),
  defineOperationTool({
    name: 'lists_update_configuration',
    facts: {
      operation: {
        customObjectSlugs: false,
        authRequired: true,
        pagination: { kind: 'none', supported: false, cap: null },
        action: 'write',
        resourceTypes: ['lists'],
        readOnly: false,
        destructive: true,
        idempotent: true,
      },
      guidance: {
        capability: 'Update configuration of an existing list.',
        boundaries:
          'change the immutable parent_object, or manage list entries.',
        constraints:
          'Requires listId; immutable fields are rejected before the API call; dry-run previews.',
        recovery: 'Read the current configuration, then retry the patch.',
        alternatives: ['lists_get', 'lists_create'],
      },
    },
    inputSchema: {
      type: 'object',
      properties: {
        listId: {
          type: 'string',
          description: 'UUID of the list to update',
          example: '550e8400-e29b-41d4-a716-446655440000',
        },
        attributes: {
          type: 'object',
          description:
            'Attributes to update. Immutable fields (parent_object) will be rejected with a clear error. Explicit first-class fields (workspace_access, workspace_member_access) take precedence over same-named keys here.',
          additionalProperties: true,
        },
        workspace_access: {
          type: 'string',
          description:
            'Workspace-wide access level for this list. Values: full-access, read-and-write, read-only, or "null" (private list; access granted only via workspace_member_access — sent to Attio as JSON null). Lists must retain workspace_access=full-access or at least one member with full-access (enforced by Attio on update).',
          enum: ['full-access', 'read-and-write', 'read-only', 'null'],
        },
        workspace_member_access: {
          type: 'array',
          description:
            'Access granted to specific workspace members. Each entry grants a member a level. Member-level access can add access above the workspace default but cannot reduce it below workspace_access.',
          items: {
            type: 'object',
            properties: {
              workspace_member_id: {
                type: 'string',
                description: 'UUID of the workspace member to grant access to.',
              },
              level: {
                type: 'string',
                description: 'Access level for the member.',
                enum: ['full-access', 'read-and-write', 'read-only'],
              },
            },
            required: ['workspace_member_id', 'level'],
          },
        },
        dry_run: {
          type: 'boolean',
          description:
            'Preview the update without committing. Returns normalized preview of what would change.',
          default: false,
        },
      },
      required: ['listId', 'attributes'],
      additionalProperties: false,
    },
  }),
];
