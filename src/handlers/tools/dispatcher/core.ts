/**
 * Core dispatcher module - main tool execution dispatcher with modular operation handlers
 */
import {
  CallToolRequest,
  ProtocolError,
  ProtocolErrorCode,
} from '@modelcontextprotocol/server';

import { ConversationReadError } from '@/api/operations/conversations.js';
import { ObjectReadError } from '@/api/operations/objects.js';
import { ActivityOperationError } from '@/api/operations/activities.js';
import { ViewOperationError } from '@/api/operations/views.js';
import { EmailBodyAdapterError } from '@/services/emails/email-body-adapter.js';
import { FileReadError } from '@/api/operations/files.js';
import { PowerUserOperationError } from '@/api/operations/power-user.js';
import { ThreadReadError } from '@/api/operations/threads.js';
import { BriefingReadError } from '@/services/briefings/types.js';

// Import utilities
import {
  initializeToolContext,
  logToolRequest,
  logToolSuccess,
  logToolError,
  logToolConfigError,
} from '@/handlers/tools/dispatcher/logging.js';

// Import tool configurations
import { findToolConfig, isReadOnlyTool } from '@/handlers/tools/registry.js';

// Type for format result function that may accept additional parameters
type FormatResultFunction =
  | ((results: unknown) => string)
  | ((results: unknown, resourceType?: unknown, infoType?: unknown) => string);
import {
  PerformanceTimer,
  OperationType,
  getLogContext,
} from '@/utils/logger.js';
import {
  buildStructuredToolResult,
  finalizeLegacyToolResult,
  ResultEncodingError,
} from '@/handlers/tools/result-contract.js';
import { isSearchOnlyMode, isToolAllowed } from '@/config/tool-mode.js';
import {
  assertDeletesAllowed,
  assertProtectedFieldsAllowed,
  createDeletesDisabledError,
  createReadOnlyModeError,
  isDeleteOnlyTool,
  isDeletesDisabled,
  isReadOnlyMode,
  WriteGovernanceError,
} from '@/config/write-governance.js';
import { createSecureToolErrorResult } from '@/utils/secure-error-handler.js';

// Import operation handlers
import {
  handleGetListsOperation,
  handleCreateListOperation,
  handleUpdateListConfigurationOperation,
} from '@/handlers/tools/dispatcher/operations/lists.js';

// Import List operation handlers (additional operations from emergency fix)
import {
  handleAddRecordToListOperation,
  handleRemoveRecordFromListOperation,
  handleUpdateListEntryOperation,
  handleManageListEntryOperation,
  handleGetListDetailsOperation,
  handleGetListAttributesOperation,
  handleGetListEntryOperation,
  handleUpsertListEntryOperation,
  handleGetListEntriesOperation,
  handleFilterListEntriesOperation,
  handleAdvancedFilterListEntriesOperation,
  handleFilterListEntriesByParentOperation,
  handleFilterListEntriesByParentIdOperation,
  handleGetRecordListMembershipsOperation,
} from '@/handlers/tools/dispatcher/operations/lists.js';

// Import tool type definitions
import {
  ToolConfig,
  GetListsToolConfig,
  CreateListToolConfig,
  UpdateListConfigurationToolConfig,
} from '@/handlers/tool-types.js';

/**
 * Normalize error messages by stripping tool execution prefixes
 * This improves test compatibility and error message clarity
 */
import { canonicalizeResourceType } from '@/handlers/tools/dispatcher/utils.js';

/**
 * Execute a tool request and return formatted results
 *
 * @param request - The tool request to execute
 * @returns Tool execution result
 */
export async function executeToolRequest(request: CallToolRequest) {
  const toolName = request.params.name;

  const toolInfo = findToolConfig(toolName, { enforceMode: false });
  if (!toolInfo) {
    logToolConfigError(toolName, 'Tool configuration not found');
    throw new ProtocolError(
      ProtocolErrorCode.InvalidParams,
      `Tool not found: ${toolName}`
    );
  }
  const readOnly = isReadOnlyTool(toolInfo.toolConfig.name);

  // Initialize logging context for this tool execution
  initializeToolContext(toolName);
  let timer: PerformanceTimer | undefined;
  let toolType: string | undefined;

  // Note: Argument normalization is handled in the request handler (Issue #344)
  // This dispatcher expects normalized requests with proper arguments structure

  try {
    if (!isToolAllowed(toolInfo.toolConfig.name, { readOnly })) {
      if (isReadOnlyMode() && !readOnly && !isSearchOnlyMode()) {
        throw createReadOnlyModeError(toolInfo.toolConfig.name, toolName);
      }
      if (
        isDeletesDisabled() &&
        isDeleteOnlyTool(toolInfo.toolConfig.name) &&
        !isSearchOnlyMode()
      ) {
        throw createDeletesDisabledError(toolInfo.toolConfig.name, toolName);
      }
      throw Object.assign(
        new Error('Tool is not permitted in the current mode'),
        { status: 403 }
      );
    }

    const rawArgsForPolicy = (request.params.arguments ?? {}) as Record<
      string,
      unknown
    >;
    assertDeletesAllowed(toolInfo.toolConfig.name, rawArgsForPolicy, toolName);
    assertProtectedFieldsAllowed(
      toolInfo.toolConfig.name,
      rawArgsForPolicy,
      toolName
    );

    const { resourceType, toolConfig } = toolInfo;
    toolType = toolInfo.toolType; // Assign to outer scope variable

    // Start tool execution logging with performance tracking
    timer = logToolRequest(
      toolType,
      toolName,
      request,
      resourceType !== 'CONVERSATIONS' &&
        resourceType !== 'THREADS' &&
        resourceType !== 'OBJECTS' &&
        resourceType !== 'BRIEFINGS' &&
        resourceType !== 'ACTIVITIES' &&
        resourceType !== 'VIEWS' &&
        resourceType !== 'EMAILS' &&
        resourceType !== 'FILES' &&
        resourceType !== 'POWER_USER'
    );

    let result;

    if (
      resourceType === 'UNIVERSAL' ||
      resourceType === 'CONVERSATIONS' ||
      resourceType === 'THREADS' ||
      resourceType === 'OBJECTS' ||
      resourceType === 'BRIEFINGS' ||
      resourceType === 'ACTIVITIES' ||
      resourceType === 'VIEWS' ||
      resourceType === 'EMAILS' ||
      resourceType === 'FILES' ||
      resourceType === 'POWER_USER'
    ) {
      // Shallow-clone to avoid mutating the caller's object (e.g. shared params in Promise.all)
      const rawArgs = (request.params.arguments ?? {}) as Record<
        string,
        unknown
      >;
      const args = { ...rawArgs };

      // Canonicalize and freeze resource_type to prevent mutation.
      // Tools that accept workspace-discovered custom object slugs validate them
      // in their schema validator instead of restricting to static mapping config.
      if (resourceType === 'UNIVERSAL' && 'resource_type' in args) {
        const canonicalValue =
          toolConfig.name === 'records_get_attribute_options' ||
          toolConfig.name === 'notes_list' ||
          toolConfig.name === 'records_merge'
            ? typeof args.resource_type === 'string'
              ? args.resource_type.trim().toLowerCase()
              : args.resource_type
            : canonicalizeResourceType(args.resource_type);
        args.resource_type = canonicalValue;
        Object.defineProperty(args, 'resource_type', {
          value: args.resource_type,
          writable: false,
        });
      }

      const rawResult = await (toolConfig as ToolConfig).handler(
        args as Record<string, unknown>
      );

      if (
        rawResult &&
        typeof rawResult === 'object' &&
        'content' in rawResult &&
        'isError' in rawResult &&
        rawResult.isError === true
      ) {
        return finalizeLegacyToolResult(rawResult, toolName, readOnly);
      }

      if (toolConfig.resultSchema) {
        const structured = buildStructuredToolResult(
          toolConfig,
          rawResult,
          args
        );
        logToolSuccess(toolName, toolType, structured, timer);
        return structured;
      }

      // Non-migrated MCP success projections retain their compatibility channel.
      // Failures still pass through the shared structured error boundary.
      if (
        rawResult &&
        typeof rawResult === 'object' &&
        'content' in rawResult &&
        'isError' in rawResult
      ) {
        return finalizeLegacyToolResult(rawResult, toolName, readOnly);
      }

      // Format the result using the tool's formatResult if available
      let formattedResult: string;
      if (rawResult === null || rawResult === undefined) {
        formattedResult = JSON.stringify(rawResult, null, 2);
      } else if (toolConfig.formatResult) {
        try {
          // Pass full args object as first param for tools that need access to all params
          // (e.g., records_get_attribute_options needs args.attribute)
          // Fall back to resource_type/info_type for backward compatibility
          formattedResult = (toolConfig.formatResult as FormatResultFunction)(
            rawResult,
            args, // Pass full args object
            args?.info_type
          );
        } catch {
          // The handler already completed; never convert a formatter failure
          // into a retryable execution error or invoke the handler again.
          formattedResult = JSON.stringify(rawResult, null, 2);
        }
      } else {
        formattedResult = JSON.stringify(rawResult, null, 2);
      }

      // If structuredOutput is defined, return dual content for programmatic parsing
      // content[0]: JSON string for parsing, content[1]: human-readable text
      if (toolConfig.structuredOutput) {
        try {
          const resourceTypeArg = args?.resource_type as string | undefined;
          const structured = toolConfig.structuredOutput(
            rawResult,
            resourceTypeArg
          );
          result = {
            content: [
              { type: 'text', text: JSON.stringify(structured) },
              { type: 'text', text: formattedResult },
            ],
            isError: false,
          };
        } catch {
          throw new ResultEncodingError();
        }
      } else {
        result = {
          content: [{ type: 'text', text: formattedResult }],
          isError: false,
        };
      }
      // No general-resource branch: the relationship configs that only
      // registered behind the removed legacy flag are gone, so every
      // remaining call is handled by its operation adapter below.
    } else if (toolType === 'getLists') {
      result = await handleGetListsOperation(
        request,
        toolConfig as GetListsToolConfig
      );
    } else if (toolType === 'createList') {
      result = await handleCreateListOperation(
        request,
        toolConfig as CreateListToolConfig
      );
    } else if (toolType === 'updateListConfiguration') {
      result = await handleUpdateListConfigurationOperation(
        request,
        toolConfig as UpdateListConfigurationToolConfig
      );
    } else if (toolType === 'addRecordToList') {
      result = await handleAddRecordToListOperation(request, toolConfig);
    } else if (toolType === 'removeRecordFromList') {
      result = await handleRemoveRecordFromListOperation(request, toolConfig);
    } else if (toolType === 'updateListEntry') {
      result = await handleUpdateListEntryOperation(request, toolConfig);
    } else if (toolType === 'manageListEntry') {
      result = await handleManageListEntryOperation(request, toolConfig);
    } else if (toolType === 'getListDetails') {
      result = await handleGetListDetailsOperation(request, toolConfig);
    } else if (toolType === 'getListAttributes') {
      result = await handleGetListAttributesOperation(request, toolConfig);
    } else if (toolType === 'getListEntry') {
      result = await handleGetListEntryOperation(request, toolConfig);
    } else if (toolType === 'upsertListEntry') {
      result = await handleUpsertListEntryOperation(request, toolConfig);
    } else if (toolType === 'getListEntries') {
      result = await handleGetListEntriesOperation(request, toolConfig);
    } else if (toolType === 'filterListEntries') {
      result = await handleFilterListEntriesOperation(request, toolConfig);
    } else if (toolType === 'advancedFilterListEntries') {
      result = await handleAdvancedFilterListEntriesOperation(
        request,
        toolConfig
      );
    } else if (toolType === 'filterListEntriesByParent') {
      result = await handleFilterListEntriesByParentOperation(
        request,
        toolConfig
      );
    } else if (toolType === 'filterListEntriesByParentId') {
      result = await handleFilterListEntriesByParentIdOperation(
        request,
        toolConfig
      );
    } else if (toolType === 'getRecordListMemberships') {
      result = await handleGetRecordListMembershipsOperation(
        request,
        toolConfig
      );
      // Handle workspace member operations (Issue #684)
    } else if (
      toolType === 'listWorkspaceMembers' ||
      toolType === 'searchWorkspaceMembers' ||
      toolType === 'getWorkspaceMember' ||
      toolType === 'getWorkspaceIdentity'
    ) {
      // Workspace member tools publish the same envelope as every other family.
      const args = (request.params.arguments ?? {}) as Record<string, unknown>;
      const rawResult = await (toolConfig as ToolConfig).handler(args);
      if (toolConfig.resultSchema) {
        result = buildStructuredToolResult(toolConfig, rawResult, args);
      } else {
        const formattedResult =
          toolConfig.formatResult?.(rawResult) ||
          JSON.stringify(rawResult, null, 2);
        result = {
          content: [{ type: 'text', text: formattedResult }],
          isError: false,
        };
      }
    } else {
      // Placeholder for other operations - will be extracted to modules later
      throw new Error(
        `Tool handler not implemented for tool type: ${toolType}`
      );
    }

    // Families that publish through the shared boundary already carry a
    // validated, sanitized envelope; re-sanitizing it would rewrite the very
    // compatibility channel the contract defines. Failure results keep their
    // existing path through the structured error boundary below.
    if (
      result &&
      typeof result === 'object' &&
      'structuredContent' in result &&
      'isError' in result &&
      result.isError === false
    ) {
      logToolSuccess(toolName, toolType, result, timer);
      return result;
    }

    // Log successful execution
    logToolSuccess(toolName, toolType, result, timer);

    // Ensure the response is safely serializable
    return finalizeLegacyToolResult(result, toolName, readOnly);
  } catch (error: unknown) {
    // Get additional error details for better debugging
    const errorDetails = {
      tool: toolName,
      errorType:
        error && typeof error === 'object'
          ? error.constructor.name
          : typeof error,
      stack: error instanceof Error ? error.stack : undefined,
      additionalInfo:
        error && typeof error === 'object' && 'details' in error
          ? (error as { details: unknown }).details
          : undefined,
    };

    // Log error using enhanced structured logging
    const finalTimer = timer
      ? timer
      : new PerformanceTimer(
          'dispatcher_error_fallback',
          toolName,
          OperationType.TOOL_EXECUTION
        );

    logToolError(
      toolName,
      toolType || 'unknown_type_on_error',
      error,
      finalTimer,
      errorDetails
    );
    const { correlationId, requestId, userId } = getLogContext();
    return createSecureToolErrorResult(error, {
      module: 'handlers.tools.dispatcher',
      ...(error instanceof WriteGovernanceError
        ? {
            errorType: 'authorization_error',
            clientMessage: error.message,
            trustedClientMessage: true,
            suggestion: error.suggestion,
            uncertainMutation: false,
          }
        : {
            suggestion:
              error instanceof ConversationReadError ||
              error instanceof ThreadReadError ||
              error instanceof ObjectReadError ||
              error instanceof ActivityOperationError ||
              error instanceof ViewOperationError ||
              error instanceof EmailBodyAdapterError ||
              error instanceof FileReadError ||
              error instanceof PowerUserOperationError ||
              error instanceof BriefingReadError
                ? error.message
                : undefined,
            uncertainMutation: !readOnly,
          }),
      operation: `execute:${toolName}`,
      resourceType: toolType,
      correlationId,
      requestId,
      userId,
    });
  }
}
