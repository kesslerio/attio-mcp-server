/**
 * List operation handlers for tool execution
 *
 * Handles list-related operations including adding/removing records from lists
 */

import { CallToolRequest } from '@modelcontextprotocol/server';
import { createErrorResult } from '@/utils/error-handler.js';
import { ToolConfig, GetListsToolConfig } from '@/handlers/tool-types.js';
import {
  buildStructuredToolResult,
  ResultEncodingError,
} from '@/handlers/tools/result-contract.js';
import { hasResponseData } from '@/handlers/tools/error-types.js';
import {
  filterListEntries,
  advancedFilterListEntries,
  filterListEntriesByParent,
  filterListEntriesByParentId,
} from '@/objects/lists/filtering.js';
import {
  addRecordToList,
  removeRecordFromList,
  updateListEntry,
} from '@/objects/lists/entries.js';
import { ListEntryFilters } from '@/api/operations/index.js';
import { warn, OperationType } from '@/utils/logger.js';
import { ListConfigurationValidator } from '@/services/lists/ListConfigurationValidator.js';
import { createList, updateList } from '@/objects/lists/base.js';
import {
  UniversalValidationError,
  ErrorType,
} from '@/handlers/tool-configs/universal/errors/validation-errors.js';

// Deprecation metadata constants (Issue #1071)
const DEPRECATION_VERSION = 'v2.0.0';
const MIGRATION_GUIDE_PATH = '/docs/migration/v2-list-tools.md';

function listToolResult(
  toolConfig: ToolConfig,
  request: CallToolRequest,
  rawResult: unknown
) {
  const args = (request.params.arguments ?? {}) as Record<string, unknown>;
  return buildStructuredToolResult(toolConfig, rawResult, args);
}

/**
 * Shared error handler for list configuration tool catch blocks.
 * Preserves 4xx status for validation errors and categorizes for actionable guidance.
 */
function handleListToolError(
  error: unknown,
  path: string,
  method: string
): ReturnType<typeof createErrorResult> {
  if (error instanceof ResultEncodingError) throw error;
  const categorized = ListConfigurationValidator.categorizeError(error);
  const errorMessage = categorized
    ? `${categorized.message} (Next step: ${categorized.suggested_next_step}) [category: ${categorized.category}]`
    : error instanceof Error
      ? error.message
      : 'Unknown error';

  // Structured classification travels in the payload so agents can branch
  // without parsing prose. Copy of any real response data (never the
  // original object) plus status flags for client-side rejections.
  const responseData: Record<string, unknown> = hasResponseData(error)
    ? { ...error.response.data }
    : {};
  if (categorized?.api_error_status) {
    responseData.status = categorized.api_error_status;
    responseData.validation = true;
  }
  if (categorized) {
    responseData.error_category = categorized.category;
  }

  return createErrorResult(
    new Error(errorMessage, { cause: error }),
    path,
    method,
    responseData
  );
}

/**
 * Handle getLists operations
 */
export async function handleGetListsOperation(
  request: CallToolRequest,
  toolConfig: GetListsToolConfig
) {
  // DEPRECATION WARNING (Issue #1071)
  warn(
    'handlers/tools/dispatcher/operations/lists',
    `Deprecated tool 'lists_list' invoked. Use universal 'records_search' with resource_type="lists" instead. Removal in ${DEPRECATION_VERSION}. Migration guide: ${MIGRATION_GUIDE_PATH}`,
    {
      deprecatedTool: 'lists_list',
      replacement: 'records_search',
      migrationMode: 'resource_type="lists"',
      removalVersion: DEPRECATION_VERSION,
      migrationGuide: MIGRATION_GUIDE_PATH,
    },
    'lists_list',
    OperationType.TOOL_EXECUTION
  );

  try {
    const args = (request.params?.arguments ?? {}) as Record<string, unknown>;
    const lists = await toolConfig.handler(args.cursor);
    return listToolResult(toolConfig, request, lists);
  } catch (error: unknown) {
    // Encoding failures belong to the shared boundary, not to local prose.
    if (error instanceof ResultEncodingError) throw error;
    return createErrorResult(
      error,
      '/lists',
      'GET',
      hasResponseData(error) ? error.response.data : {}
    );
  }
}

/**
 * Handle addRecordToList operations
 *
 * This function extracts parameters from the tool request and passes them to the handler.
 * It supports both required parameters (listId, recordId) and optional parameters
 * (objectType, initialValues) needed for proper API payload construction.
 *
 * @param request - The tool request containing parameters
 * @param toolConfig - The tool configuration with handler function
 * @returns Formatted response with success or error information
 */
export async function handleAddRecordToListOperation(
  request: CallToolRequest,
  toolConfig: ToolConfig
) {
  // DEPRECATION WARNING (Issue #1071)
  warn(
    'handlers/tools/dispatcher/operations/lists',
    `Deprecated tool 'list_entries_add' invoked. Use 'list_entries_manage' Mode 1 (Add) instead. Removal in ${DEPRECATION_VERSION}. Migration guide: ${MIGRATION_GUIDE_PATH}`,
    {
      deprecatedTool: 'list_entries_add',
      replacement: 'list_entries_manage',
      migrationMode: 'Mode 1 (Add)',
      removalVersion: DEPRECATION_VERSION,
      migrationGuide: MIGRATION_GUIDE_PATH,
    },
    'list_entries_add',
    OperationType.TOOL_EXECUTION
  );

  const listId = request.params.arguments?.listId as string;
  const recordId = request.params.arguments?.recordId as string;
  const objectType = request.params.arguments?.objectType as string | undefined;
  const initialValues = request.params.arguments?.initialValues as
    | Record<string, unknown>
    | undefined;

  if (!listId) {
    return createErrorResult(
      new Error('listId parameter is required'),
      '/lists',
      'POST',
      { status: 400, message: 'Missing required parameter: listId' }
    );
  }

  if (!recordId) {
    return createErrorResult(
      new Error('recordId parameter is required'),
      `/lists/${listId}/records`,
      'POST',
      { status: 400, message: 'Missing required parameter: recordId' }
    );
  }

  try {
    // Pass objectType and initialValues to the handler function
    const result = await toolConfig.handler(
      listId,
      recordId,
      objectType,
      initialValues
    );
    return listToolResult(toolConfig, request, result);
  } catch (error: unknown) {
    // Encoding failures belong to the shared boundary, not to local prose.
    if (error instanceof ResultEncodingError) throw error;
    return createErrorResult(
      error,
      `/lists/${listId}/records`,
      'POST',
      hasResponseData(error) ? error.response.data : {}
    );
  }
}

/**
 * Handle removeRecordFromList operations
 */
export async function handleRemoveRecordFromListOperation(
  request: CallToolRequest,
  toolConfig: ToolConfig
) {
  // DEPRECATION WARNING (Issue #1071)
  warn(
    'handlers/tools/dispatcher/operations/lists',
    `Deprecated tool 'list_entries_remove' invoked. Use 'list_entries_manage' Mode 2 (Remove) instead. Removal in ${DEPRECATION_VERSION}. Migration guide: ${MIGRATION_GUIDE_PATH}`,
    {
      deprecatedTool: 'list_entries_remove',
      replacement: 'list_entries_manage',
      migrationMode: 'Mode 2 (Remove)',
      removalVersion: DEPRECATION_VERSION,
      migrationGuide: MIGRATION_GUIDE_PATH,
    },
    'list_entries_remove',
    OperationType.TOOL_EXECUTION
  );

  const listId = request.params.arguments?.listId as string;
  const entryId = request.params.arguments?.entryId as string;

  if (!listId) {
    return createErrorResult(
      new Error('listId parameter is required'),
      '/lists',
      'DELETE',
      { status: 400, message: 'Missing required parameter: listId' }
    );
  }

  if (!entryId) {
    return createErrorResult(
      new Error('entryId parameter is required'),
      `/lists/${listId}/entries`,
      'DELETE',
      { status: 400, message: 'Missing required parameter: entryId' }
    );
  }

  try {
    const result = await toolConfig.handler(listId, entryId);
    return listToolResult(toolConfig, request, result);
  } catch (error: unknown) {
    // Encoding failures belong to the shared boundary, not to local prose.
    if (error instanceof ResultEncodingError) throw error;
    return createErrorResult(
      error,
      `/lists/${listId}/entries/${entryId}`,
      'DELETE',
      hasResponseData(error) ? error.response.data : {}
    );
  }
}

/**
 * Handle updateListEntry operations
 */
export async function handleUpdateListEntryOperation(
  request: CallToolRequest,
  toolConfig: ToolConfig
) {
  // DEPRECATION WARNING (Issue #1071)
  warn(
    'handlers/tools/dispatcher/operations/lists',
    `Deprecated tool 'list_entries_update' invoked. Use 'list_entries_manage' Mode 3 (Update) instead. Removal in ${DEPRECATION_VERSION}. Migration guide: ${MIGRATION_GUIDE_PATH}`,
    {
      deprecatedTool: 'list_entries_update',
      replacement: 'list_entries_manage',
      migrationMode: 'Mode 3 (Update)',
      removalVersion: DEPRECATION_VERSION,
      migrationGuide: MIGRATION_GUIDE_PATH,
    },
    'list_entries_update',
    OperationType.TOOL_EXECUTION
  );

  const listId = request.params.arguments?.listId as string;
  const entryId = request.params.arguments?.entryId as string;
  const attributes = request.params.arguments?.attributes;
  const overwriteMultiselect =
    request.params.arguments?.overwrite_multiselect === true;

  if (!listId) {
    return createErrorResult(
      new Error('listId parameter is required'),
      '/lists',
      'PUT',
      { status: 400, message: 'Missing required parameter: listId' }
    );
  }

  if (!entryId) {
    return createErrorResult(
      new Error('entryId parameter is required'),
      `/lists/${listId}/entries`,
      'PUT',
      { status: 400, message: 'Missing required parameter: entryId' }
    );
  }

  if (!attributes || typeof attributes !== 'object') {
    return createErrorResult(
      new Error('attributes parameter is required and must be an object'),
      `/lists/${listId}/entries/${entryId}`,
      'PUT',
      { status: 400, message: 'Missing or invalid attributes parameter' }
    );
  }

  try {
    const result = await toolConfig.handler(
      listId,
      entryId,
      attributes,
      overwriteMultiselect
    );
    return listToolResult(toolConfig, request, result);
  } catch (error: unknown) {
    // Encoding failures belong to the shared boundary, not to local prose.
    if (error instanceof ResultEncodingError) throw error;
    return createErrorResult(
      error,
      `/lists/${listId}/entries/${entryId}`,
      'PUT',
      hasResponseData(error) ? error.response.data : {}
    );
  }
}

/**
 * Management mode type for unified list_entries_manage tool
 */
type ManagementMode = 'add' | 'remove' | 'update';

/**
 * Detects which management mode to use based on parameters provided
 *
 * Mode detection priority (most specific to least specific):
 * 1. Add (recordId + objectType) - Mode 1
 * 2. Update (entryId + attributes) - Mode 3
 * 3. Remove (entryId only) - Mode 2
 *
 * @param params - Request parameters
 * @returns ManagementMode
 * @throws Error if no mode or multiple modes detected
 */
function detectManagementMode(params: Record<string, unknown>): ManagementMode {
  const hasRecordId = 'recordId' in params && params.recordId !== undefined;
  const hasObjectType =
    'objectType' in params && params.objectType !== undefined;
  const hasEntryId = 'entryId' in params && params.entryId !== undefined;
  const hasAttributes =
    'attributes' in params && params.attributes !== undefined;

  // Count mode indicators
  const isAddMode = hasRecordId && hasObjectType;
  const isUpdateMode = hasEntryId && hasAttributes;
  const isRemoveMode = hasEntryId && !hasAttributes;

  const modesDetected = [isAddMode, isUpdateMode, isRemoveMode].filter(
    Boolean
  ).length;

  if (modesDetected === 0) {
    // Provide more helpful error messages for common edge cases
    if (hasRecordId && !hasObjectType) {
      throw new UniversalValidationError(
        'Mode 1 (Add) requires both recordId AND objectType.\n' +
          'You provided recordId but missing objectType (must be "companies" or "people").\n' +
          'Example: { listId: "...", recordId: "...", objectType: "companies" }'
      );
    }
    if (hasObjectType && !hasRecordId) {
      throw new UniversalValidationError(
        'Mode 1 (Add) requires both recordId AND objectType.\n' +
          'You provided objectType but missing recordId.\n' +
          'Example: { listId: "...", recordId: "...", objectType: "companies" }'
      );
    }

    throw new UniversalValidationError(
      'No management mode detected. Must provide parameters for one of:\n' +
        '  - Mode 1 (Add): recordId, objectType, [initialValues]\n' +
        '  - Mode 2 (Remove): entryId (only)\n' +
        '  - Mode 3 (Update): entryId, attributes\n' +
        'See tool description for details on each mode.'
    );
  }

  if (modesDetected > 1) {
    throw new UniversalValidationError(
      'Multiple management modes detected. Provide parameters for exactly ONE mode.\n' +
        'See tool description for details on parameter requirements for each mode.'
    );
  }

  // Priority: add > update > remove
  if (isAddMode) return 'add';
  if (isUpdateMode) return 'update';
  return 'remove';
}

/**
 * Handle manageListEntry operations (unified with 3 action modes)
 *
 * This unified handler supports 3 management modes:
 * - Mode 1 (Add): Add record to list
 * - Mode 2 (Remove): Remove entry from list
 * - Mode 3 (Update): Update entry attributes
 *
 * Mode is auto-detected based on parameters provided.
 */
export async function handleManageListEntryOperation(
  request: CallToolRequest,
  toolConfig: ToolConfig
) {
  const params = request.params.arguments || {};
  const listId = params.listId as string;

  // Validate required listId parameter (common to all modes)
  if (!listId) {
    return createErrorResult(
      new Error('listId parameter is required'),
      '/lists',
      'POST',
      { status: 400, message: 'Missing required parameter: listId' }
    );
  }

  // Track HTTP method for error reporting (will be set based on detected mode)
  let httpMethod: 'POST' | 'DELETE' | 'PATCH' = 'POST';

  try {
    // Detect management mode
    const mode = detectManagementMode(params);

    // Map mode to HTTP method for error reporting
    httpMethod =
      mode === 'add' ? 'POST' : mode === 'remove' ? 'DELETE' : 'PATCH';

    // Route to appropriate handler based on mode
    let result;

    switch (mode) {
      case 'add': {
        // Mode 1: Add record to list
        const recordId = params.recordId as string;
        const objectType = params.objectType as string;
        const initialValues = params.initialValues as
          | Record<string, unknown>
          | undefined;

        // Validate Mode 1 parameters
        if (!recordId) {
          return createErrorResult(
            new Error('Mode 1 (Add): recordId parameter is required'),
            `/lists/${listId}/entries`,
            'POST',
            { status: 400, message: 'Mode 1 requires: recordId, objectType' }
          );
        }
        if (!objectType) {
          return createErrorResult(
            new Error('Mode 1 (Add): objectType parameter is required'),
            `/lists/${listId}/entries`,
            'POST',
            { status: 400, message: 'Mode 1 requires: recordId, objectType' }
          );
        }

        result = await addRecordToList(
          listId,
          recordId,
          objectType,
          initialValues
        );
        break;
      }

      case 'remove': {
        // Mode 2: Remove entry from list
        const entryId = params.entryId as string;

        // Validate Mode 2 parameters
        if (!entryId) {
          return createErrorResult(
            new Error('Mode 2 (Remove): entryId parameter is required'),
            `/lists/${listId}/entries`,
            'DELETE',
            { status: 400, message: 'Mode 2 requires: entryId' }
          );
        }

        result = await removeRecordFromList(listId, entryId);
        break;
      }

      case 'update': {
        // Mode 3: Update entry attributes
        const entryId = params.entryId as string;
        const attributes = params.attributes as Record<string, unknown>;

        // Validate Mode 3 parameters
        if (!entryId) {
          return createErrorResult(
            new Error('Mode 3 (Update): entryId parameter is required'),
            `/lists/${listId}/entries`,
            'PATCH',
            { status: 400, message: 'Mode 3 requires: entryId, attributes' }
          );
        }
        if (
          !attributes ||
          typeof attributes !== 'object' ||
          Array.isArray(attributes)
        ) {
          return createErrorResult(
            new Error(
              'Mode 3 (Update): attributes parameter is required and must be an object'
            ),
            `/lists/${listId}/entries`,
            'PATCH',
            {
              status: 400,
              message: 'Mode 3 requires: entryId, attributes (object)',
            }
          );
        }

        result = await updateListEntry(listId, entryId, attributes);
        break;
      }
    }

    return listToolResult(toolConfig, request, result);
  } catch (error: unknown) {
    // Encoding failures belong to the shared boundary, not to local prose.
    if (error instanceof ResultEncodingError) throw error;
    return createErrorResult(
      error,
      `/lists/${listId}/entries`,
      httpMethod,
      hasResponseData(error) ? error.response.data : {}
    );
  }
}

/**
 * Handle filterListEntriesByParent operations
 *
 * This handler extracts the required parameters from the tool request and passes them
 * to the handler function for filtering list entries based on parent record properties.
 */
export async function handleFilterListEntriesByParentOperation(
  request: CallToolRequest,
  toolConfig: ToolConfig
) {
  // DEPRECATION WARNING (Issue #1071)
  warn(
    'handlers/tools/dispatcher/operations/lists',
    `Deprecated tool 'list_entries_filter_by_parent' invoked. Use 'list_entries_filter' Mode 3 (Parent Attr) instead. Removal in ${DEPRECATION_VERSION}. Migration guide: ${MIGRATION_GUIDE_PATH}`,
    {
      deprecatedTool: 'list_entries_filter_by_parent',
      replacement: 'list_entries_filter',
      migrationMode: 'Mode 3 (Parent Attr)',
      removalVersion: DEPRECATION_VERSION,
      migrationGuide: MIGRATION_GUIDE_PATH,
    },
    'list_entries_filter_by_parent',
    OperationType.TOOL_EXECUTION
  );

  const listId = request.params.arguments?.listId as string;
  const parentObjectType = request.params.arguments?.parentObjectType as string;
  const parentAttributeSlug = request.params.arguments
    ?.parentAttributeSlug as string;
  const condition = request.params.arguments?.condition as string;
  const value = request.params.arguments?.value;
  const limit = request.params.arguments?.limit as number;
  const offset = request.params.arguments?.offset as number;

  // Validate required parameters
  if (!listId) {
    return createErrorResult(
      new Error('listId parameter is required'),
      '/lists',
      'GET',
      { status: 400, message: 'Missing required parameter: listId' }
    );
  }

  if (!parentObjectType) {
    return createErrorResult(
      new Error('parentObjectType parameter is required'),
      `/lists/${listId}/entries`,
      'GET',
      { status: 400, message: 'Missing required parameter: parentObjectType' }
    );
  }

  if (!parentAttributeSlug) {
    return createErrorResult(
      new Error('parentAttributeSlug parameter is required'),
      `/lists/${listId}/entries`,
      'GET',
      {
        status: 400,
        message: 'Missing required parameter: parentAttributeSlug',
      }
    );
  }

  if (!condition) {
    return createErrorResult(
      new Error('condition parameter is required'),
      `/lists/${listId}/entries`,
      'GET',
      { status: 400, message: 'Missing required parameter: condition' }
    );
  }

  if (value === undefined) {
    return createErrorResult(
      new Error('value parameter is required'),
      `/lists/${listId}/entries`,
      'GET',
      { status: 400, message: 'Missing required parameter: value' }
    );
  }

  try {
    // Call the handler function with all parameters
    const result = await toolConfig.handler(
      listId,
      parentObjectType,
      parentAttributeSlug,
      condition,
      value,
      limit,
      offset
    );

    return listToolResult(toolConfig, request, result);
  } catch (error: unknown) {
    // Encoding failures belong to the shared boundary, not to local prose.
    if (error instanceof ResultEncodingError) throw error;
    return createErrorResult(
      error,
      `/lists/${listId}/entries`,
      'GET',
      hasResponseData(error) ? error.response.data : {}
    );
  }
}

/**
 * Handle filterListEntriesByParentId operations
 *
 * This handler extracts the required parameters from the tool request and passes them
 * to the handler function for filtering list entries by parent record ID.
 */
export async function handleFilterListEntriesByParentIdOperation(
  request: CallToolRequest,
  toolConfig: ToolConfig
) {
  // DEPRECATION WARNING (Issue #1071)
  warn(
    'handlers/tools/dispatcher/operations/lists',
    `Deprecated tool 'list_entries_filter_by_parent_id' invoked. Use 'list_entries_filter' Mode 4 (Parent UUID) instead. Removal in ${DEPRECATION_VERSION}. Migration guide: ${MIGRATION_GUIDE_PATH}`,
    {
      deprecatedTool: 'list_entries_filter_by_parent_id',
      replacement: 'list_entries_filter',
      migrationMode: 'Mode 4 (Parent UUID)',
      removalVersion: DEPRECATION_VERSION,
      migrationGuide: MIGRATION_GUIDE_PATH,
    },
    'list_entries_filter_by_parent_id',
    OperationType.TOOL_EXECUTION
  );

  const listId = request.params.arguments?.listId as string;
  const recordId = request.params.arguments?.recordId as string;
  const limit = request.params.arguments?.limit as number;
  const offset = request.params.arguments?.offset as number;

  // Validate required parameters
  if (!listId) {
    return createErrorResult(
      new Error('listId parameter is required'),
      '/lists',
      'GET',
      { status: 400, message: 'Missing required parameter: listId' }
    );
  }

  if (!recordId) {
    return createErrorResult(
      new Error('recordId parameter is required'),
      `/lists/${listId}/entries`,
      'GET',
      { status: 400, message: 'Missing required parameter: recordId' }
    );
  }

  try {
    // Call the handler function with all parameters
    const result = await toolConfig.handler(listId, recordId, limit, offset);

    return listToolResult(toolConfig, request, result);
  } catch (error: unknown) {
    // Encoding failures belong to the shared boundary, not to local prose.
    if (error instanceof ResultEncodingError) throw error;
    return createErrorResult(
      error,
      `/lists/${listId}/entries`,
      'GET',
      hasResponseData(error) ? error.response.data : {}
    );
  }
}

/**
 * Handle getListDetails operations
 */
export async function handleGetListDetailsOperation(
  request: CallToolRequest,
  toolConfig: ToolConfig
) {
  // DEPRECATION WARNING (Issue #1071)
  warn(
    'handlers/tools/dispatcher/operations/lists',
    `Deprecated tool 'lists_get' invoked. Use universal 'records_get_details' with resource_type="lists" instead. Removal in ${DEPRECATION_VERSION}. Migration guide: ${MIGRATION_GUIDE_PATH}`,
    {
      deprecatedTool: 'lists_get',
      replacement: 'records_get_details',
      migrationMode: 'resource_type="lists"',
      removalVersion: DEPRECATION_VERSION,
      migrationGuide: MIGRATION_GUIDE_PATH,
    },
    'lists_get',
    OperationType.TOOL_EXECUTION
  );

  const listId = request.params.arguments?.listId as string;

  if (!listId) {
    return createErrorResult(
      new Error('listId parameter is required'),
      '/lists',
      'GET',
      { status: 400, message: 'Missing required parameter: listId' }
    );
  }

  try {
    const result = await toolConfig.handler(listId);
    return listToolResult(toolConfig, request, result);
  } catch (error: unknown) {
    // Encoding failures belong to the shared boundary, not to local prose.
    if (error instanceof ResultEncodingError) throw error;
    return createErrorResult(
      error,
      `/lists/${listId}`,
      'GET',
      hasResponseData(error) ? error.response.data : {}
    );
  }
}

/**
 * Handle getListEntries operations
 */
export async function handleGetListEntriesOperation(
  request: CallToolRequest,
  toolConfig: ToolConfig
) {
  const args = request.params.arguments ?? {};
  const hasFilterParams =
    args.filters !== undefined ||
    args.attributeSlug !== undefined ||
    args.parentObjectType !== undefined ||
    args.parentRecordId !== undefined;

  if (hasFilterParams) {
    return handleFilterListEntriesOperation(request, toolConfig);
  }

  const listId = args.listId as string;
  const limit = args.limit as number;
  const offset = args.offset as number;
  const cursor = args.cursor as string | undefined;
  const filters = args.filters;

  if (!listId) {
    return createErrorResult(
      new Error('listId parameter is required'),
      '/lists',
      'GET',
      { status: 400, message: 'Missing required parameter: listId' }
    );
  }

  try {
    const result = await toolConfig.handler(
      listId,
      limit,
      offset,
      filters,
      cursor
    );
    return listToolResult(toolConfig, request, result);
  } catch (error: unknown) {
    // Encoding failures belong to the shared boundary, not to local prose.
    if (error instanceof ResultEncodingError) throw error;
    return createErrorResult(
      error,
      `/lists/${listId}/entries`,
      'GET',
      hasResponseData(error) ? error.response.data : {}
    );
  }
}

/**
 * Filter mode type for unified list_entries_filter tool
 */
type FilterMode = 'simple' | 'advanced' | 'parent-attribute' | 'parent-uuid';

/**
 * Detects which filter mode to use based on parameters provided
 *
 * Mode detection priority (most specific to least specific):
 * 1. Parent UUID (parentRecordId) - Mode 4
 * 2. Parent Attribute (parentObjectType + parentAttributeSlug) - Mode 3
 * 3. Advanced (filters object) - Mode 2
 * 4. Simple (attributeSlug) - Mode 1
 *
 * @param params - Request parameters
 * @returns FilterMode
 * @throws Error if no mode or multiple modes detected
 */
function detectFilterMode(params: Record<string, unknown>): FilterMode {
  const hasParentRecordId =
    'parentRecordId' in params && params.parentRecordId !== undefined;
  const hasParentAttrs =
    'parentObjectType' in params &&
    params.parentObjectType !== undefined &&
    'parentAttributeSlug' in params &&
    params.parentAttributeSlug !== undefined;
  const hasFilters =
    'filters' in params &&
    typeof params.filters === 'object' &&
    params.filters !== null;
  const hasAttributeSlug =
    'attributeSlug' in params && params.attributeSlug !== undefined;

  // Count how many modes detected
  const modesDetected = [
    hasParentRecordId,
    hasParentAttrs,
    hasFilters,
    hasAttributeSlug,
  ].filter(Boolean).length;

  if (modesDetected === 0) {
    throw new UniversalValidationError(
      'No filter mode detected. Must provide parameters for one of:\n' +
        '  - Mode 1 (Simple): attributeSlug, condition, value\n' +
        '  - Mode 2 (Advanced): filters (object with filters array)\n' +
        '  - Mode 3 (Parent Attribute): parentObjectType, parentAttributeSlug, condition, value\n' +
        '  - Mode 4 (Parent UUID): parentRecordId\n' +
        'See tool description for details on each mode.'
    );
  }

  if (modesDetected > 1) {
    throw new UniversalValidationError(
      'Multiple filter modes detected. Provide parameters for exactly ONE mode.\n' +
        'See tool description for details on parameter requirements for each mode.'
    );
  }

  // Return detected mode (priority order: most specific to least specific)
  if (hasParentRecordId) return 'parent-uuid';
  if (hasParentAttrs) return 'parent-attribute';
  if (hasFilters) return 'advanced';
  return 'simple';
}

/**
 * Handle filterListEntries operations (unified with 4 parameter modes)
 *
 * This unified handler supports 4 filtering modes:
 * - Mode 1 (Simple): Single attribute filtering
 * - Mode 2 (Advanced): Multi-condition AND/OR filtering
 * - Mode 3 (Parent Attribute): Filter by parent record attributes
 * - Mode 4 (Parent UUID): Filter by exact parent record UUID
 *
 * Mode is auto-detected based on parameters provided.
 */
export async function handleFilterListEntriesOperation(
  request: CallToolRequest,
  toolConfig: ToolConfig
) {
  const params = request.params.arguments || {};
  const listId = params.listId as string;
  const limit = params.limit as number;
  const offset = params.offset as number;

  // Validate required listId parameter (common to all modes)
  if (!listId) {
    return createErrorResult(
      new Error('listId parameter is required'),
      '/lists',
      'GET',
      { status: 400, message: 'Missing required parameter: listId' }
    );
  }

  try {
    // Detect filter mode
    const mode = detectFilterMode(params);

    // Route to appropriate handler based on mode
    let result;

    switch (mode) {
      case 'simple': {
        // Mode 1: Simple filtering
        const attributeSlug = params.attributeSlug as string;
        const condition = params.condition as string;
        const value = params.value;

        // Validate Mode 1 parameters
        if (!attributeSlug) {
          return createErrorResult(
            new Error('Mode 1 (Simple): attributeSlug parameter is required'),
            `/lists/${listId}/entries`,
            'GET',
            {
              status: 400,
              message: 'Mode 1 requires: attributeSlug, condition, value',
            }
          );
        }
        if (!condition) {
          return createErrorResult(
            new Error('Mode 1 (Simple): condition parameter is required'),
            `/lists/${listId}/entries`,
            'GET',
            {
              status: 400,
              message: 'Mode 1 requires: attributeSlug, condition, value',
            }
          );
        }
        if (value === undefined) {
          return createErrorResult(
            new Error('Mode 1 (Simple): value parameter is required'),
            `/lists/${listId}/entries`,
            'GET',
            {
              status: 400,
              message: 'Mode 1 requires: attributeSlug, condition, value',
            }
          );
        }

        result = await filterListEntries(
          listId,
          attributeSlug,
          condition,
          value,
          limit,
          offset
        );
        break;
      }

      case 'advanced': {
        // Mode 2: Advanced multi-condition filtering
        const filters = params.filters as ListEntryFilters;

        // Validate Mode 2 parameters
        if (!filters || typeof filters !== 'object') {
          return createErrorResult(
            new Error(
              'Mode 2 (Advanced): filters parameter is required and must be an object'
            ),
            `/lists/${listId}/entries`,
            'GET',
            {
              status: 400,
              message: 'Mode 2 requires: filters (object with filters array)',
            }
          );
        }

        result = await advancedFilterListEntries(
          listId,
          filters,
          limit,
          offset
        );
        break;
      }

      case 'parent-attribute': {
        // Mode 3: Parent attribute filtering
        const parentObjectType = params.parentObjectType as string;
        const parentAttributeSlug = params.parentAttributeSlug as string;
        const condition = params.condition as string;
        const value = params.value;

        // Validate Mode 3 parameters
        if (!parentObjectType) {
          return createErrorResult(
            new Error(
              'Mode 3 (Parent Attribute): parentObjectType parameter is required'
            ),
            `/lists/${listId}/entries`,
            'GET',
            {
              status: 400,
              message:
                'Mode 3 requires: parentObjectType, parentAttributeSlug, condition, value',
            }
          );
        }
        if (!parentAttributeSlug) {
          return createErrorResult(
            new Error(
              'Mode 3 (Parent Attribute): parentAttributeSlug parameter is required'
            ),
            `/lists/${listId}/entries`,
            'GET',
            {
              status: 400,
              message:
                'Mode 3 requires: parentObjectType, parentAttributeSlug, condition, value',
            }
          );
        }
        if (!condition) {
          return createErrorResult(
            new Error(
              'Mode 3 (Parent Attribute): condition parameter is required'
            ),
            `/lists/${listId}/entries`,
            'GET',
            {
              status: 400,
              message:
                'Mode 3 requires: parentObjectType, parentAttributeSlug, condition, value',
            }
          );
        }
        if (value === undefined) {
          return createErrorResult(
            new Error('Mode 3 (Parent Attribute): value parameter is required'),
            `/lists/${listId}/entries`,
            'GET',
            {
              status: 400,
              message:
                'Mode 3 requires: parentObjectType, parentAttributeSlug, condition, value',
            }
          );
        }

        result = await filterListEntriesByParent(
          listId,
          parentObjectType,
          parentAttributeSlug,
          condition,
          value,
          limit,
          offset
        );
        break;
      }

      case 'parent-uuid': {
        // Mode 4: Parent UUID filtering
        const parentRecordId = params.parentRecordId as string;

        // Validate Mode 4 parameters
        if (!parentRecordId) {
          return createErrorResult(
            new Error(
              'Mode 4 (Parent UUID): parentRecordId parameter is required'
            ),
            `/lists/${listId}/entries`,
            'GET',
            { status: 400, message: 'Mode 4 requires: parentRecordId (UUID)' }
          );
        }

        result = await filterListEntriesByParentId(
          listId,
          parentRecordId,
          limit,
          offset
        );
        break;
      }
    }

    return listToolResult(toolConfig, request, result);
  } catch (error: unknown) {
    // Encoding failures belong to the shared boundary, not to local prose.
    if (error instanceof ResultEncodingError) throw error;
    return createErrorResult(
      error,
      `/lists/${listId}/entries`,
      'GET',
      hasResponseData(error) ? error.response.data : {}
    );
  }
}

/**
 * Handle advancedFilterListEntries operations
 */
export async function handleAdvancedFilterListEntriesOperation(
  request: CallToolRequest,
  toolConfig: ToolConfig
) {
  // DEPRECATION WARNING (Issue #1071)
  warn(
    'handlers/tools/dispatcher/operations/lists',
    `Deprecated tool 'list_entries_filter_advanced' invoked. Use 'list_entries_filter' Mode 2 (Advanced) instead. Removal in ${DEPRECATION_VERSION}. Migration guide: ${MIGRATION_GUIDE_PATH}`,
    {
      deprecatedTool: 'list_entries_filter_advanced',
      replacement: 'list_entries_filter',
      migrationMode: 'Mode 2 (Advanced)',
      removalVersion: DEPRECATION_VERSION,
      migrationGuide: MIGRATION_GUIDE_PATH,
    },
    'list_entries_filter_advanced',
    OperationType.TOOL_EXECUTION
  );

  const listId = request.params.arguments?.listId as string;
  const filters = request.params.arguments?.filters;
  const limit = request.params.arguments?.limit as number;
  const offset = request.params.arguments?.offset as number;

  if (!listId) {
    return createErrorResult(
      new Error('listId parameter is required'),
      '/lists',
      'GET',
      { status: 400, message: 'Missing required parameter: listId' }
    );
  }

  if (!filters || typeof filters !== 'object') {
    return createErrorResult(
      new Error('filters parameter is required and must be an object'),
      `/lists/${listId}/entries`,
      'GET',
      { status: 400, message: 'Missing or invalid filters parameter' }
    );
  }

  try {
    const result = await toolConfig.handler(listId, filters, limit, offset);
    return listToolResult(toolConfig, request, result);
  } catch (error: unknown) {
    // Encoding failures belong to the shared boundary, not to local prose.
    if (error instanceof ResultEncodingError) throw error;
    return createErrorResult(
      error,
      `/lists/${listId}/entries`,
      'GET',
      hasResponseData(error) ? error.response.data : {}
    );
  }
}

/**
 * Handle getRecordListMemberships operations
 *
 * This handler extracts the required parameters from the tool request and passes them
 * to the handler function for finding all lists that contain a specific record.
 */
export async function handleGetRecordListMembershipsOperation(
  request: CallToolRequest,
  toolConfig: ToolConfig
) {
  const recordId = request.params.arguments?.recordId as string;
  const objectType = request.params.arguments?.objectType as string;
  const includeEntryValues = request.params.arguments
    ?.includeEntryValues as boolean;
  const batchSize = request.params.arguments?.batchSize as number;

  if (!recordId) {
    return createErrorResult(
      new Error('recordId parameter is required'),
      '/lists/memberships',
      'GET',
      { status: 400, message: 'Missing required parameter: recordId' }
    );
  }

  try {
    const result = await toolConfig.handler(
      recordId,
      objectType,
      includeEntryValues,
      batchSize
    );
    return listToolResult(toolConfig, request, result);
  } catch (error: unknown) {
    // Encoding failures belong to the shared boundary, not to local prose.
    if (error instanceof ResultEncodingError) throw error;
    return createErrorResult(
      error,
      '/lists/memberships',
      'GET',
      hasResponseData(error) ? error.response.data : {}
    );
  }
}

/**
 * Handle createList operations (Issue #1195)
 *
 * Dedicated lists_create tool with smart defaults:
 * - Template expansion before validation
 * - Parent-object auto-resolution
 * - Dry-run mode
 * - Normalized response
 */
export async function handleCreateListOperation(
  request: CallToolRequest,
  toolConfig: ToolConfig
) {
  const params = request.params.arguments || {};
  const name = params.name as string;
  const parentObject = params.parent_object as string;
  const description = params.description as string | undefined;
  const workspaceAccess = params.workspace_access as string | undefined;
  const workspaceMemberAccess = params.workspace_member_access as
    | Array<{ workspace_member_id: string; level: string }>
    | undefined;
  const templateName = params.template as string | undefined;
  const attributes = params.attributes as Record<string, unknown> | undefined;
  const dryRun = (params.dry_run as boolean) ?? false;

  // Validate required parameters
  if (!name) {
    return createErrorResult(
      new Error('name parameter is required'),
      '/lists',
      'POST',
      { status: 400, message: 'Missing required parameter: name' }
    );
  }
  if (!parentObject) {
    return createErrorResult(
      new Error('parent_object parameter is required'),
      '/lists',
      'POST',
      { status: 400, message: 'Missing required parameter: parent_object' }
    );
  }

  try {
    // Build attributes from explicit params. Access-field collisions with
    // the attributes bag are rejected up front (Issue #1148): an ambiguous
    // dual supply must never resolve by merge order.
    if (
      attributes &&
      ((workspaceAccess !== undefined && 'workspace_access' in attributes) ||
        (workspaceMemberAccess !== undefined &&
          'workspace_member_access' in attributes))
    ) {
      throw new UniversalValidationError(
        'workspace_access/workspace_member_access supplied both as first-class params and inside the attributes bag.',
        ErrorType.USER_ERROR,
        {
          suggestion:
            'Supply list access controls either as top-level tool params or in the attributes bag, not both.',
          field: 'workspace_access',
        }
      );
    }

    let listAttributes: Record<string, unknown> = {
      name,
      parent_object: parentObject,
    };

    if (description) {
      listAttributes.description = description;
    }

    // Merge first-class access-control fields (Issue #1148)
    if (workspaceAccess !== undefined) {
      listAttributes.workspace_access = workspaceAccess;
    }
    if (workspaceMemberAccess !== undefined) {
      listAttributes.workspace_member_access = workspaceMemberAccess;
    }

    // Template expansion happens before validation (R8). Attributes merge
    // under explicit params so first-class values win on collision; access
    // collisions cannot occur (guarded above), and other keys keep the
    // historical bag-wins semantics.
    if (templateName) {
      const overrides = { ...listAttributes, ...attributes };
      listAttributes = ListConfigurationValidator.expandTemplate(
        templateName,
        overrides
      );
      // Re-assert explicitly supplied access params so a caller's own access
      // values always win over template-provided attributes.
      if (workspaceAccess !== undefined) {
        listAttributes.workspace_access = workspaceAccess;
      }
      if (workspaceMemberAccess !== undefined) {
        listAttributes.workspace_member_access = workspaceMemberAccess;
      }
    } else if (attributes) {
      listAttributes = { ...attributes, ...listAttributes };
    }

    // Validate parent_object against workspace objects
    await ListConfigurationValidator.validateParentObject(
      listAttributes.parent_object as string
    );

    // Shared access policy: full-access default (R3, computed after the
    // merge) -> 'null' sentinel normalization (R2) -> shape + invariant
    listAttributes = ListConfigurationValidator.applyAccessDefaults(
      listAttributes,
      { surface: 'create' }
    );

    // Dry-run: return preview without API call
    if (dryRun) {
      const preview = ListConfigurationValidator.normalizeResponse(
        {
          ...listAttributes,
          id: { list_id: 'dry-run-preview' },
          title: listAttributes.name as string,
          object_slug: listAttributes.parent_object as string,
          workspace_id: 'preview',
          created_at: new Date().toISOString(),
          updated_at: new Date().toISOString(),
        } as import('@/types/attio.js').AttioList,
        true
      );
      return listToolResult(toolConfig, request, preview);
    }

    // Create the list via the API
    const result = await createList(listAttributes);
    const normalized = ListConfigurationValidator.normalizeResponse(result);
    return listToolResult(toolConfig, request, normalized);
  } catch (error: unknown) {
    // Encoding failures belong to the shared boundary, not to local prose.
    if (error instanceof ResultEncodingError) throw error;
    return handleListToolError(error, '/lists', 'POST');
  }
}

/**
 * Handle updateListConfiguration operations (Issue #1195)
 *
 * Dedicated lists_update_configuration tool with:
 * - Immutable field detection (rejects parent_object)
 * - Dry-run mode
 * - Normalized response
 */
export async function handleUpdateListConfigurationOperation(
  request: CallToolRequest,
  toolConfig: ToolConfig
) {
  const params = request.params.arguments || {};
  const listId = params.listId as string;
  const attributes = params.attributes as Record<string, unknown>;
  const workspaceAccess = params.workspace_access as string | undefined;
  const workspaceMemberAccess = params.workspace_member_access as
    | Array<{ workspace_member_id: string; level: string }>
    | undefined;
  const dryRun = (params.dry_run as boolean) ?? false;

  // Validate required parameters
  if (!listId) {
    return createErrorResult(
      new Error('listId parameter is required'),
      '/lists',
      'PATCH',
      { status: 400, message: 'Missing required parameter: listId' }
    );
  }
  if (!attributes || typeof attributes !== 'object') {
    return createErrorResult(
      new Error('attributes parameter is required and must be an object'),
      `/lists/${listId}`,
      'PATCH',
      { status: 400, message: 'Missing or invalid attributes parameter' }
    );
  }

  try {
    // Reject ambiguous dual supply of access controls up front (Issue #1148),
    // mirroring create-list-configuration: same-named keys in the attributes
    // bag and as first-class params are never resolved by merge order.
    if (
      (workspaceAccess !== undefined && 'workspace_access' in attributes) ||
      (workspaceMemberAccess !== undefined &&
        'workspace_member_access' in attributes)
    ) {
      throw new UniversalValidationError(
        'workspace_access/workspace_member_access supplied both as first-class params and inside the attributes bag.',
        ErrorType.USER_ERROR,
        {
          suggestion:
            'Supply list access controls either as top-level tool params or in the attributes bag, not both.',
          field: 'workspace_access',
        }
      );
    }

    // Merge first-class access-control fields into attributes (Issue #1148)
    let mergedAttributes: Record<string, unknown> = { ...attributes };
    if (workspaceAccess !== undefined) {
      mergedAttributes.workspace_access = workspaceAccess;
    }
    if (workspaceMemberAccess !== undefined) {
      mergedAttributes.workspace_member_access = workspaceMemberAccess;
    }

    // Detect immutable fields before API call
    ListConfigurationValidator.detectImmutableFields(mergedAttributes);

    // Shared access policy: 'null' sentinel normalization (R2) -> stateless
    // shape validation (update: no full-access invariant, R6)
    mergedAttributes = ListConfigurationValidator.applyAccessDefaults(
      mergedAttributes,
      { surface: 'update' }
    );

    // Dry-run: return preview without API call
    if (dryRun) {
      const preview = ListConfigurationValidator.normalizeResponse(
        {
          ...mergedAttributes,
          id: { list_id: listId },
          title: (mergedAttributes.name as string) || 'Preview',
          object_slug: (mergedAttributes.parent_object as string) || '',
          workspace_id: 'preview',
          created_at: '',
          updated_at: new Date().toISOString(),
        } as import('@/types/attio.js').AttioList,
        true
      );
      return listToolResult(toolConfig, request, preview);
    }

    // Update the list via the API
    const result = await updateList(listId, mergedAttributes);
    const normalized = ListConfigurationValidator.normalizeResponse(result);
    return listToolResult(toolConfig, request, normalized);
  } catch (error: unknown) {
    // Encoding failures belong to the shared boundary, not to local prose.
    if (error instanceof ResultEncodingError) throw error;
    return handleListToolError(error, `/lists/${listId}`, 'PATCH');
  }
}

/**
 * Handle getListAttributes operations (GET /v2/lists/{list}/attributes)
 */
export async function handleGetListAttributesOperation(
  request: CallToolRequest,
  toolConfig: ToolConfig
) {
  const listId = request.params.arguments?.listId as string;

  if (!listId || typeof listId !== 'string' || !listId.trim()) {
    return createErrorResult(
      new Error('listId parameter is required'),
      '/lists/attributes',
      'GET',
      { status: 400, message: 'Missing required parameter: listId' }
    );
  }

  try {
    const result = await toolConfig.handler(listId);
    return listToolResult(toolConfig, request, result);
  } catch (error: unknown) {
    if (error instanceof ResultEncodingError) throw error;
    return createErrorResult(
      error,
      `/lists/${encodeURIComponent(listId.trim())}/attributes`,
      'GET',
      hasResponseData(error) ? error.response.data : {}
    );
  }
}

/**
 * Handle getListEntry operations (GET /v2/lists/{list}/entries/{entry_id})
 */
export async function handleGetListEntryOperation(
  request: CallToolRequest,
  toolConfig: ToolConfig
) {
  const listId = request.params.arguments?.listId as string;
  const entryId = request.params.arguments?.entryId as string;

  if (!listId || typeof listId !== 'string' || !listId.trim()) {
    return createErrorResult(
      new Error('listId parameter is required'),
      '/lists/entries',
      'GET',
      { status: 400, message: 'Missing required parameter: listId' }
    );
  }
  if (!entryId || typeof entryId !== 'string' || !entryId.trim()) {
    return createErrorResult(
      new Error('entryId parameter is required'),
      `/lists/${encodeURIComponent(listId.trim())}/entries`,
      'GET',
      { status: 400, message: 'Missing required parameter: entryId' }
    );
  }

  try {
    const result = await toolConfig.handler(listId, entryId);
    return listToolResult(toolConfig, request, result);
  } catch (error: unknown) {
    if (error instanceof ResultEncodingError) throw error;
    return createErrorResult(
      error,
      `/lists/${encodeURIComponent(listId.trim())}/entries/${encodeURIComponent(entryId.trim())}`,
      'GET',
      hasResponseData(error) ? error.response.data : {}
    );
  }
}

/**
 * Handle upsertListEntry operations (PUT /v2/lists/{list}/entries)
 */
export async function handleUpsertListEntryOperation(
  request: CallToolRequest,
  toolConfig: ToolConfig
) {
  const listId = request.params.arguments?.listId as string;
  const recordId = request.params.arguments?.recordId as string;
  const objectType = request.params.arguments?.objectType as string;
  const entryValues = request.params.arguments?.entryValues as
    | Record<string, unknown>
    | undefined;

  if (!listId || typeof listId !== 'string' || !listId.trim()) {
    return createErrorResult(
      new Error('listId parameter is required'),
      '/lists/entries',
      'PUT',
      { status: 400, message: 'Missing required parameter: listId' }
    );
  }
  if (!recordId || typeof recordId !== 'string' || !recordId.trim()) {
    return createErrorResult(
      new Error('recordId parameter is required'),
      `/lists/${encodeURIComponent(listId.trim())}/entries`,
      'PUT',
      { status: 400, message: 'Missing required parameter: recordId' }
    );
  }
  if (!objectType || typeof objectType !== 'string' || !objectType.trim()) {
    return createErrorResult(
      new Error('objectType parameter is required'),
      `/lists/${encodeURIComponent(listId.trim())}/entries`,
      'PUT',
      { status: 400, message: 'Missing required parameter: objectType' }
    );
  }

  try {
    const result = await toolConfig.handler(
      listId,
      recordId,
      objectType,
      entryValues
    );
    return listToolResult(toolConfig, request, result);
  } catch (error: unknown) {
    if (error instanceof ResultEncodingError) throw error;
    return createErrorResult(
      error,
      `/lists/${encodeURIComponent(listId.trim())}/entries`,
      'PUT',
      hasResponseData(error) ? error.response.data : {}
    );
  }
}
