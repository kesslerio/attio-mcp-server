/**
 * Factory function to create and configure an MCP server instance
 * This centralizes all server setup logic to be reused by different transports
 */

import { Server } from '@modelcontextprotocol/server';
import { createScopedLogger } from '@/utils/logger.js';
import { z } from 'zod';
import { registerResourceHandlers } from '@/handlers/resources.js';
import { registerToolHandlers } from '@/handlers/tools/index.js';
import { registerPromptHandlers } from '@/prompts/handlers.js';
import { registerCompletionHandlers } from '@/handlers/completions.js';
import { setGlobalContext } from '@/api/lazy-client.js';
import {
  ensureCompiledCursorKeyring,
  type CompiledCursorKeyring,
  type CursorKeyMode,
  type CursorKeyringInput,
} from '@/handlers/tools/result-cursor.js';

/**
 * Context interface for passing configuration to the server
 */
export interface ServerContext {
  getApiKey?: () => string | undefined;
  getWorkspaceId?: () => string | undefined;
  /**
   * Cursor key policy:
   * - `'ephemeral'` (default for stdio): process-local keys; restart invalidates cursors.
   * - `'shared'` (HTTP replicas): requires a valid `cursorKeyring` and fails explicitly if missing/invalid.
   */
  cursorKeyMode?: CursorKeyMode;
  /** Deployment-owned shared cursor keyring for HTTP replicas. */
  cursorKeyring?: CompiledCursorKeyring | CursorKeyringInput;
  /**
   * Optional MCP-boundary read-only mode (`MCP_READ_ONLY_MODE`).
   * Restricts discovery and dispatch to read-only tools only.
   */
  readOnlyMode?: boolean | string;
  /**
   * Optional MCP-boundary delete block (`MCP_DISABLE_DELETES`).
   * Hides destructive delete tools from discovery and blocks all delete
   * operations (including batch/manage delete actions) at dispatch.
   */
  disableDeletes?: boolean | string;
  /**
   * Optional MCP-boundary protected field rules (`MCP_PROTECTED_FIELDS`).
   * Supports comma-separated global slugs (`owner`) and object-scoped slugs
   * (`companies.owner,deals.arr`).
   */
  protectedFields?: string | readonly string[];
  [key: string]: unknown;
}

/**
 * Configuration schema for MCP server auto-discovery
 * This allows scanners to build a test configuration without guessing.
 */
export const configSchema = z.object({
  ATTIO_API_KEY: z.string().min(1).optional().describe('Attio API key'),
  ATTIO_WORKSPACE_ID: z
    .string()
    .min(1)
    .optional()
    .describe('Attio workspace ID'),
  ALLOWED_ORIGINS: z
    .string()
    .optional()
    .describe('Comma-separated CORS origins'),
  MCP_READ_ONLY_MODE: z
    .union([z.boolean(), z.string()])
    .optional()
    .describe(
      'When true, restrict discovery and dispatch to read-only tools only'
    ),
  MCP_DISABLE_DELETES: z
    .union([z.boolean(), z.string()])
    .optional()
    .describe(
      'When true, hide destructive delete tools and block all delete operations at dispatch'
    ),
  MCP_PROTECTED_FIELDS: z
    .string()
    .optional()
    .describe(
      'Comma-separated protected field slugs (global or object.field, e.g. owner,companies.owner,deals.arr)'
    ),
  debug: z.boolean().default(false).describe('Enable verbose logging'),
});

const ATTIO_MCP_ICON_SVG =
  'data:image/svg+xml,' +
  encodeURIComponent(
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" rx="14" fill="#111827"/><path d="M18 46L32 16l14 30h-7.5l-6.5-14.5L25.5 46H18z" fill="#FFFFFF"/></svg>'
  );

const SERVER_INFO = {
  name: 'attio-mcp-server',
  version: '2.5.0',
  icons: [
    {
      src: ATTIO_MCP_ICON_SVG,
      mimeType: 'image/svg+xml',
      sizes: ['any'],
    },
  ],
};

/**
 * Per-operation cache hints for protocol revision 2026-07-28.
 * Static discovery surfaces (including static `resources/list` and
 * `resources/templates/list`) are publicly cacheable; `resources/read`
 * defaults to private with a zero TTL so CRM record/list reads never become
 * shared-cache public data (the static catalog URI opts into public caching
 * explicitly on normal modern requests). Legacy 2025-era responses never emit
 * cache fields.
 */
export const SERVER_CACHE_HINTS = {
  'server/discover': { ttlMs: 60_000, cacheScope: 'public' as const },
  'tools/list': { ttlMs: 60_000, cacheScope: 'public' as const },
  'prompts/list': { ttlMs: 60_000, cacheScope: 'public' as const },
  'resources/templates/list': {
    ttlMs: 60_000,
    cacheScope: 'public' as const,
  },
  'resources/list': { ttlMs: 60_000, cacheScope: 'public' as const },
  'resources/read': { ttlMs: 0, cacheScope: 'private' as const },
} as const;

/**
 * Creates an MCP server instance
 *
 * @param context - Optional context for configuration (e.g. HTTP or Worker runtimes)
 * @returns Configured MCP server instance
 */
export function createServer(context?: ServerContext) {
  const startTime = Date.now();
  const logger = createScopedLogger('mcp.init', 'createServer');
  logger.info('Server creation started');

  // For backward compatibility: if no context provided (STDIO mode),
  // create one that reads from environment variables
  // Issue #928: Support both ATTIO_API_KEY and ATTIO_ACCESS_TOKEN (OAuth alternative)
  const baseCtx: ServerContext = context
    ? { ...context }
    : {
        getApiKey: () =>
          process.env.ATTIO_API_KEY || process.env.ATTIO_ACCESS_TOKEN,
        getWorkspaceId: () => process.env.ATTIO_WORKSPACE_ID,
      };

  // Issue #1321 (U12): Enforce explicit shared cursor keyring configuration for
  // HTTP serving; stdio retains ephemeral process-local keys by default.
  const ctx: ServerContext =
    baseCtx.cursorKeyMode === 'shared' || baseCtx.cursorKeyring !== undefined
      ? {
          ...baseCtx,
          cursorKeyMode: 'shared',
          cursorKeyring: ensureCompiledCursorKeyring(baseCtx.cursorKeyring),
        }
      : baseCtx;

  // Debug logging for Issue #891: Track context setup
  if (process.env.MCP_LOG_LEVEL === 'DEBUG') {
    const typedContext = ctx as {
      getApiKey?: () => string | undefined;
      getWorkspaceId?: () => string | undefined;
    };
    logger.debug('Context configuration', {
      hasContext: Boolean(context),
      contextKeys: context ? Object.keys(context) : [],
      hasGetApiKey: typeof typedContext.getApiKey === 'function',
      hasGetWorkspaceId: typeof typedContext.getWorkspaceId === 'function',
      cursorKeyMode: ctx.cursorKeyMode ?? 'ephemeral',
      hasCursorKeyring: Boolean(ctx.cursorKeyring),
      mode: context ? 'context' : 'stdio',
      timestamp: new Date().toISOString(),
    });
  }

  // Set the global context so lazy client can access it
  setGlobalContext(ctx);
  logger.info('Global context set');

  // Create MCP server with truthful capabilities declaration.
  // Only implemented capabilities are advertised (no listChanged, resource
  // subscriptions, logging/setLevel, or sampling/elicitation).
  // Note: No API key validation here - it's checked when tools are invoked.
  const mcpServer = new Server(SERVER_INFO, {
    capabilities: {
      resources: {},
      tools: {},
      prompts: {},
      completions: {},
    },
    cacheHints: SERVER_CACHE_HINTS,
  });

  // Register all handlers with the context
  // The handlers will use the context to get API key when needed
  logger.info('Registering handlers');
  registerResourceHandlers(mcpServer, ctx);
  registerToolHandlers(mcpServer, ctx);
  registerPromptHandlers(mcpServer, ctx);
  registerCompletionHandlers(mcpServer);

  const duration = Date.now() - startTime;
  logger.info('Server created', {
    durationMs: duration,
  });

  // Final debug summary for Issue #891
  if (process.env.MCP_LOG_LEVEL === 'DEBUG') {
    logger.debug('Server initialization complete', {
      duration: `${duration}ms`,
      serverVersion: SERVER_INFO.version,
      capabilities: ['resources', 'tools', 'prompts'],
      hasContext: Boolean(context),
      timestamp: new Date().toISOString(),
    });
  }

  return mcpServer;
}
