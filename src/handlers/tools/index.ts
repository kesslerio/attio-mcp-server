/**
 * Main entry point for tool handlers - maintains backward compatibility
 */
import { Server } from '@modelcontextprotocol/server';
import {
  CallToolRequest,
  CallToolResult,
  ProtocolError,
  ProtocolErrorCode,
} from '@modelcontextprotocol/server';
import {
  warn,
  clearLogContext,
  getLogContext,
  withLogContext,
  OperationType,
} from '@/utils/logger.js';
import {
  runWithProgressContext,
  type ProgressNotifyFn,
  type ProgressToken,
} from '@/utils/mcp-progress.js';
import {
  evaluateToolElicitationGate,
  type ElicitationRequestExtra,
} from '@/utils/mcp-elicitation.js';
import { ServerContext } from '@/server/createServer.js';
import { withGlobalContext } from '@/api/lazy-client.js';

// Import from modular components
import { findToolConfig, isReadOnlyTool } from '@/handlers/tools/registry.js';
import { isToolAllowed } from '@/config/tool-mode.js';
import {
  createDeletesDisabledError,
  createReadOnlyModeError,
  isDeleteOnlyTool,
  isDeletesDisabled,
  isReadOnlyMode,
} from '@/config/write-governance.js';
import { resolveActiveToolsets } from '@/config/toolsets.js';
import {
  getToolsListPayload,
  isNonCacheableModernRequest,
  NON_CACHEABLE_HINT,
} from '@/utils/mcp-discovery.js';
import { executeToolRequest } from '@/handlers/tools/dispatcher.js';
import { initializeToolContext } from '@/handlers/tools/dispatcher/logging.js';
import { createSecureToolErrorResult } from '@/utils/secure-error-handler.js';

// Constants for configuration
const DEBUG_ENV_VAR = 'MCP_DEBUG_REQUESTS';
const MAX_ARGUMENT_SIZE = 1024 * 1024; // 1MB limit for arguments

/**
 * Extended type to handle requests with loose arguments
 */
interface LooseCallToolRequest extends Omit<CallToolRequest, 'params'> {
  params: {
    name: string;
    arguments?: Record<string, unknown>;
    _meta?: CallToolRequest['params']['_meta'];
    inputResponses?: Record<string, unknown>;
    requestState?: string;
    [key: string]: unknown; // Allow additional properties
  };
}

/**
 * Extract reserved MCP protocol fields so they remain outside business/CRM arguments.
 */
function pickReservedProtocolParams(
  params: LooseCallToolRequest['params']
): Record<string, unknown> {
  const protocolParams: Record<string, unknown> = {};
  if ('_meta' in params && params._meta !== undefined) {
    protocolParams._meta = params._meta;
  }
  if ('inputResponses' in params && params.inputResponses !== undefined) {
    protocolParams.inputResponses = params.inputResponses;
  }
  if ('requestState' in params && params.requestState !== undefined) {
    protocolParams.requestState = params.requestState;
  }
  return protocolParams;
}

/**
 * Normalize tool request to handle missing arguments wrapper
 * Fixes Issue #344: MCP protocol mismatch where arguments are not wrapped
 *
 * This function handles two cases:
 * 1. Standard format: { name: "tool", arguments: { query: "value" } }
 * 2. Loose format: { name: "tool", query: "value" }
 *
 * Reserved protocol fields (`_meta`, `inputResponses`, `requestState`) are
 * always preserved on `params` outside `arguments` so they never leak into
 * business/CRM attributes.
 *
 * @param request - The incoming tool request (may have loose arguments)
 * @returns Normalized request with proper arguments structure
 */
export function normalizeToolRequest(
  request: CallToolRequest | LooseCallToolRequest
): CallToolRequest {
  // Validate request structure
  if (!request.params || typeof request.params.name !== 'string') {
    throw new Error('Invalid tool request: missing params or tool name');
  }

  const rawParams = request.params as LooseCallToolRequest['params'];
  const protocolParams = pickReservedProtocolParams(rawParams);

  // Type guard to check if arguments are already properly wrapped
  if ('arguments' in rawParams && rawParams.arguments !== undefined) {
    // Validate argument size to prevent DoS
    const argSize = JSON.stringify(rawParams.arguments).length;
    if (argSize > MAX_ARGUMENT_SIZE) {
      throw new Error(
        `Tool arguments too large: ${argSize} bytes (max: ${MAX_ARGUMENT_SIZE})`
      );
    }

    // Preserve reserved protocol fields outside business arguments
    return {
      ...request,
      params: {
        ...protocolParams,
        name: rawParams.name,
        arguments: rawParams.arguments,
      },
    };
  }

  // Handle loose arguments format, keeping reserved protocol fields out of arguments
  const {
    name,
    _meta: _ignoredMeta,
    inputResponses: _ignoredInputResponses,
    requestState: _ignoredRequestState,
    ...potentialArgs
  } = rawParams;
  void _ignoredMeta;
  void _ignoredInputResponses;
  void _ignoredRequestState;

  // If there are additional business params beyond 'name' and protocol fields,
  // treat them as arguments
  const hasAdditionalParams = Object.keys(potentialArgs).length > 0;

  if (hasAdditionalParams) {
    // Validate argument size
    const argSize = JSON.stringify(potentialArgs).length;
    if (argSize > MAX_ARGUMENT_SIZE) {
      throw new Error(
        `Tool arguments too large: ${argSize} bytes (max: ${MAX_ARGUMENT_SIZE})`
      );
    }

    // Use structured logging instead of console.error
    if (process.env[DEBUG_ENV_VAR] === 'true') {
      warn(
        'tool:normalization',
        'Normalizing loose arguments format (Issue #344)',
        {
          tool: name,
          originalParamKeys: Object.keys(request.params),
          normalizedArgKeys: Object.keys(potentialArgs),
          argumentCount: Object.keys(potentialArgs).length,
        },
        'normalization'
      );
    }

    // Create normalized request with wrapped arguments and preserved protocol fields
    return {
      ...request,
      params: {
        ...protocolParams,
        name,
        arguments: potentialArgs,
      },
    };
  }

  // No additional business params, tool might not need arguments
  return {
    ...request,
    params: {
      ...protocolParams,
      name: rawParams.name,
      arguments: undefined,
    },
  };
}

/**
 * Registers tool-related request handlers with the server
 *
 * @param server - The MCP server instance
 * @param context - Server context with configuration
 */
export function registerToolHandlers(
  server: Server,
  context?: ServerContext
): void {
  // Handler for listing available tools
  server.setRequestHandler('tools/list', async (_request, extra) => {
    const { tools } = context
      ? await withGlobalContext(context, async () => getToolsListPayload())
      : getToolsListPayload();
    if (isNonCacheableModernRequest(extra)) {
      return {
        tools,
        ...NON_CACHEABLE_HINT,
      };
    }
    if (resolveActiveToolsets().selectedByHeader) {
      return {
        tools,
        _meta: {
          cacheHint: { ttlMs: 60_000, cacheScope: 'private' as const },
        },
      };
    }
    return {
      tools,
    };
  });

  // Handler for calling tools
  server.setRequestHandler('tools/call', async (request, extra) =>
    withLogContext(
      {
        requestId:
          extra?.mcpReq.id === undefined ? undefined : String(extra.mcpReq.id),
      },
      async () => {
        const toolName =
          typeof request.params?.name === 'string'
            ? request.params.name
            : 'unknown_tool';
        if (!findToolConfig(toolName, { enforceMode: false })) {
          throw new ProtocolError(
            ProtocolErrorCode.InvalidParams,
            `Tool not found: ${toolName}`
          );
        }
        // Fail-closed toolset and governance check BEFORE elicitation or dispatch (R15).
        const readOnly = isReadOnlyTool(toolName);
        const evaluateAccess = () => {
          if (isToolAllowed(toolName, { readOnly })) {
            return { allowed: true as const };
          }
          if (!readOnly && isReadOnlyMode()) {
            return {
              allowed: false as const,
              message: createReadOnlyModeError(toolName).message,
            };
          }
          if (isDeletesDisabled() && isDeleteOnlyTool(toolName)) {
            return {
              allowed: false as const,
              message: createDeletesDisabledError(toolName).message,
            };
          }
          return {
            allowed: false as const,
            message: `Tool "${toolName}" is not enabled in the active toolset or mode.`,
          };
        };
        const access = context
          ? await withGlobalContext(context, async () => evaluateAccess())
          : evaluateAccess();
        if (!access.allowed) {
          return {
            content: [
              {
                type: 'text' as const,
                text: access.message,
              },
            ],
            structuredContent: {
              error: {
                code: 'PERMISSION_DENIED',
                message: access.message,
                retryable: false,
              },
            },
            isError: true,
          };
        }
        const correlationId = initializeToolContext(toolName);

        try {
          // Normalize request to handle missing arguments wrapper (Issue #344)
          // Cast is safe because we're handling the protocol mismatch
          const normalizedRequest = normalizeToolRequest(
            request as CallToolRequest | LooseCallToolRequest
          );
          const elicitationGate = evaluateToolElicitationGate({
            toolName: normalizedRequest.params.name,
            args: (normalizedRequest.params.arguments ?? {}) as Record<
              string,
              unknown
            >,
            extra: extra as unknown as ElicitationRequestExtra,
            server,
          });
          if (elicitationGate.action === 'elicit') {
            return elicitationGate.result;
          }
          if (elicitationGate.action === 'cancelled') {
            return elicitationGate.result;
          }
          const effectiveRequest: CallToolRequest = elicitationGate.updatedArgs
            ? {
                ...normalizedRequest,
                params: {
                  ...normalizedRequest.params,
                  arguments: elicitationGate.updatedArgs,
                },
              }
            : normalizedRequest;

          const rawToken = (
            request.params as { _meta?: { progressToken?: unknown } }
          )?._meta?.progressToken;
          const progressToken: ProgressToken | undefined =
            typeof rawToken === 'string' || typeof rawToken === 'number'
              ? rawToken
              : undefined;
          const notifyFn: ProgressNotifyFn | undefined =
            typeof extra?.mcpReq?.notify === 'function'
              ? (n) => extra.mcpReq.notify(n)
              : undefined;

          const execute = () =>
            context
              ? withGlobalContext(context, async () =>
                  executeToolRequest(effectiveRequest)
                )
              : executeToolRequest(effectiveRequest);

          const result = (await runWithProgressContext(
            progressToken,
            notifyFn,
            execute
          )) as CallToolResult;
          return result;
        } catch (error: unknown) {
          if (error instanceof ProtocolError) throw error;
          warn(
            'tool:normalization',
            'Tool request failed before execution',
            {
              tool: toolName,
              correlationId,
              errorMessage:
                error instanceof Error ? error.message : String(error),
            },
            'call_tool',
            OperationType.TOOL_EXECUTION
          );

          const { requestId, userId } = getLogContext();
          return createSecureToolErrorResult(error, {
            module: 'handlers.tools',
            operation: `callTool:${toolName}`,
            resourceType: toolName,
            correlationId,
            requestId,
            userId,
            errorType: 'normalization_error',
            clientMessage:
              error instanceof Error
                ? error.message
                : 'Tool request normalization failed',
            fallbackMessage: 'Tool request normalization failed',
            suggestion:
              'Ensure the MCP request includes a tool name and wraps arguments inside the "arguments" object.',
          });
        } finally {
          clearLogContext();
        }
      }
    )
  );
}

// Re-export commonly used components for backward compatibility
export { TOOL_DEFINITIONS, TOOL_CONFIGS } from '@/handlers/tools/registry.js';
export { findToolConfig } from '@/handlers/tools/registry.js';
export { executeToolRequest } from '@/handlers/tools/dispatcher.js';
export {
  formatSearchResults,
  formatRecordDetails,
  formatListEntries,
  formatBatchResults,
  formatResponse,
} from '@/handlers/tools/formatters.js';
