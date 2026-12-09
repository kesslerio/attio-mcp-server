/**
 * MCP Protocol Handler for Cloudflare Workers
 *
 * Routes authenticated HTTP requests through the maintained
 * `@modelcontextprotocol/server` web-standard `createMcpHandler` entry and the
 * shared `createServer` factory, preserving per-request credential isolation
 * and exact Origin validation at the outer request boundary.
 */

import {
  createMcpHandler as createSdkMcpHandler,
  LATEST_PROTOCOL_VERSION,
  type McpHttpHandler,
} from '@modelcontextprotocol/server';
import { createServer } from '../../../dist/server/createServer.js';
import {
  getClientContext,
  runWithClientContext,
} from '../../../dist/api/client-context.js';
import {
  ensureCompiledCursorKeyring,
  parseCursorKeyringEnv,
  type CompiledCursorKeyring,
  type CursorKeyringInput,
} from '../../../dist/handlers/tools/result-cursor.js';

export const MCP_PROTOCOL_VERSION = LATEST_PROTOCOL_VERSION;

/**
 * Default exact browser origins allowed when `ALLOWED_ORIGINS` is not set.
 * Originless non-browser clients (CLI, curl, server-to-server) are allowed
 * separately because they omit the `Origin` header.
 */
export const DEFAULT_ALLOWED_ORIGINS: readonly string[] = [
  'https://claude.ai',
  'https://www.claude.ai',
  'https://chatgpt.com',
  'https://chat.openai.com',
];

const MCP_ALLOW_METHODS = 'GET, POST, HEAD, DELETE, OPTIONS';
const MCP_ALLOW_HEADERS =
  'Content-Type, Authorization, Accept, MCP-Protocol-Version, Mcp-Method, Mcp-Name, Mcp-Session-Id, X-MCP-Toolsets';
const MCP_EXPOSE_HEADERS = 'MCP-Protocol-Version, Mcp-Session-Id';

function normalizeExactOrigin(candidate: string): string | null {
  const trimmed = candidate.trim();
  if (!trimmed || trimmed === '*' || trimmed === 'null') {
    return null;
  }
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return null;
    }
    // Require exact origin syntax: no trailing slash, path, query, fragment, or userinfo.
    if (parsed.origin !== trimmed) {
      return null;
    }
    return parsed.origin;
  } catch {
    return null;
  }
}

/**
 * Resolve the configured exact Origin allowlist.
 * When `allowedOriginsEnv` is set and non-blank, only valid exact origins
 * listed there are allowed (fail-closed on invalid entries).
 */
export function parseAllowedOrigins(
  allowedOriginsEnv?: string
): ReadonlySet<string> {
  if (allowedOriginsEnv !== undefined && allowedOriginsEnv.trim().length > 0) {
    const configured = new Set<string>();
    for (const rawEntry of allowedOriginsEnv.split(',')) {
      const normalized = normalizeExactOrigin(rawEntry);
      if (normalized) {
        configured.add(normalized);
      }
    }
    return configured;
  }
  return new Set(DEFAULT_ALLOWED_ORIGINS);
}

export type OriginValidationResult =
  | { ok: true; origin?: string }
  | { ok: false; response: Response };

/**
 * Validate the `Origin` header at the outer request boundary (including
 * `OPTIONS` preflight). Missing `Origin` passes for documented originless
 * clients; any present `Origin` must exactly match the configured allowlist or
 * fail with HTTP 403 before dispatch.
 */
export function validateExactOrigin(
  request: Request,
  allowedOriginsEnv?: string
): OriginValidationResult {
  if (!request.headers.has('Origin')) {
    return { ok: true };
  }

  const rawOrigin = request.headers.get('Origin') ?? '';
  const normalized = normalizeExactOrigin(rawOrigin);
  const allowed = parseAllowedOrigins(allowedOriginsEnv);

  if (!normalized || !allowed.has(normalized)) {
    return {
      ok: false,
      response: new Response(
        JSON.stringify({
          jsonrpc: '2.0',
          id: null,
          error: {
            code: -32000,
            message: 'Origin not allowed',
          },
        }),
        {
          status: 403,
          headers: {
            'Content-Type': 'application/json',
            Vary: 'Origin',
          },
        }
      ),
    };
  }

  return { ok: true, origin: normalized };
}

/**
 * Build CORS response headers for MCP responses.
 * Never emits wildcard `Access-Control-Allow-Origin` when `Origin` is absent.
 */
export function mcpCorsHeaders(
  validatedOrigin?: string
): Record<string, string> {
  if (!validatedOrigin) {
    return {
      Vary: 'Origin, X-MCP-Toolsets',
    };
  }
  return {
    'Access-Control-Allow-Origin': validatedOrigin,
    'Access-Control-Allow-Methods': MCP_ALLOW_METHODS,
    'Access-Control-Allow-Headers': MCP_ALLOW_HEADERS,
    'Access-Control-Expose-Headers': MCP_EXPOSE_HEADERS,
    'Access-Control-Max-Age': '86400',
    Vary: 'Origin, X-MCP-Toolsets',
  };
}

function appendVaryOrigin(headers: Headers): void {
  const existing = headers.get('Vary');
  if (!existing) {
    headers.set('Vary', 'Origin, X-MCP-Toolsets');
    return;
  }
  const values = existing.split(',').map((value) => value.trim().toLowerCase());
  const additions: string[] = [];
  if (!values.includes('origin')) additions.push('Origin');
  if (!values.includes('x-mcp-toolsets')) additions.push('X-MCP-Toolsets');
  if (additions.length > 0) {
    headers.set('Vary', `${existing}, ${additions.join(', ')}`);
  }
}

function withMcpResponseHeaders(
  response: Response,
  validatedOrigin?: string
): Response {
  const headers = new Headers(response.headers);
  appendVaryOrigin(headers);
  if (validatedOrigin) {
    headers.set('Access-Control-Allow-Origin', validatedOrigin);
    headers.set('Access-Control-Expose-Headers', MCP_EXPOSE_HEADERS);
  }
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

let sharedSdkHandler: McpHttpHandler | undefined;
let cachedKeyringSource:
  | {
      rawJson: string;
      deployment: string | undefined;
      compiled: CompiledCursorKeyring;
    }
  | undefined;

/**
 * Parse and cache the deployment-owned shared cursor keyring for this Worker.
 * Throws CursorKeyringConfigError when CURSOR_KEYRING is missing or invalid;
 * never falls back to ephemeral replica-local keys.
 */
export function resolveWorkerCursorKeyring(
  rawJson: string | undefined,
  defaultDeployment: string | undefined
): CompiledCursorKeyring {
  if (
    cachedKeyringSource &&
    rawJson !== undefined &&
    cachedKeyringSource.rawJson === rawJson &&
    cachedKeyringSource.deployment === defaultDeployment
  ) {
    return cachedKeyringSource.compiled;
  }
  const compiled = parseCursorKeyringEnv(rawJson, defaultDeployment);
  if (rawJson !== undefined) {
    cachedKeyringSource = {
      rawJson,
      deployment: defaultDeployment,
      compiled,
    };
  }
  return compiled;
}

function getSharedSdkHandler(): McpHttpHandler {
  if (!sharedSdkHandler) {
    sharedSdkHandler = createSdkMcpHandler(
      ({ authInfo }) => {
        const requestCtx = getClientContext();
        return createServer({
          getApiKey: () => authInfo?.token,
          cursorKeyMode: 'shared',
          cursorKeyring: requestCtx?.cursorKeyring as
            | CompiledCursorKeyring
            | undefined,
          ...(requestCtx?.readOnlyMode !== undefined
            ? { readOnlyMode: requestCtx.readOnlyMode as boolean | string }
            : {}),
          ...(requestCtx?.disableDeletes !== undefined
            ? { disableDeletes: requestCtx.disableDeletes as boolean | string }
            : {}),
          ...(requestCtx?.protectedFields !== undefined
            ? {
                protectedFields: requestCtx.protectedFields as
                  | string
                  | readonly string[],
              }
            : {}),
          ...(requestCtx?.activeToolsets !== undefined
            ? {
                activeToolsets: requestCtx.activeToolsets as readonly string[],
              }
            : {}),
          ...(requestCtx?.toolsetsIncludeAll !== undefined
            ? {
                toolsetsIncludeAll: requestCtx.toolsetsIncludeAll as boolean,
              }
            : {}),
          ...(requestCtx?.toolsetSelectedByHeader !== undefined
            ? {
                toolsetSelectedByHeader:
                  requestCtx.toolsetSelectedByHeader as boolean,
              }
            : {}),
        });
      },
      {
        legacy: 'stateless',
      }
    );
  }
  return sharedSdkHandler;
}

export interface WorkerMcpHandlerConfig {
  attioToken: string;
  allowedOrigins?: string;
  cursorKeyring: CompiledCursorKeyring | CursorKeyringInput;
  readOnlyMode?: boolean | string;
  disableDeletes?: boolean | string;
  protectedFields?: string;
  aiBinding?: {
    run(
      model: string,
      inputs: { text: string[] }
    ): Promise<{ data?: number[][] } | number[][]>;
  };
  embeddingsApiUrl?: string;
  embeddingsApiKey?: string;
  embeddingsModel?: string;
  activeToolsets?: readonly string[];
  toolsetsIncludeAll?: boolean;
  toolsetSelectedByHeader?: boolean;
}

/**
 * Create a request-scoped Cloudflare Worker MCP handler backed by the shared
 * `@modelcontextprotocol/server` HTTP handler and `createServer` factory.
 */
export function createMcpHandler(config: WorkerMcpHandlerConfig) {
  const {
    attioToken,
    allowedOrigins,
    readOnlyMode,
    disableDeletes,
    protectedFields,
    aiBinding,
    embeddingsApiUrl,
    embeddingsApiKey,
    embeddingsModel,
    activeToolsets,
    toolsetsIncludeAll,
    toolsetSelectedByHeader,
  } = config;
  const compiledKeyring = ensureCompiledCursorKeyring(config.cursorKeyring);

  async function handleHttpRequest(request: Request): Promise<Response> {
    const originCheck = validateExactOrigin(request, allowedOrigins);
    if (!originCheck.ok) {
      return originCheck.response;
    }

    if (request.method === 'OPTIONS') {
      return new Response(null, {
        status: 204,
        headers: mcpCorsHeaders(originCheck.origin),
      });
    }

    // Bind the verified session credential, deployment cursor keyring, and
    // write-governance policy to this request's AsyncLocalStorage context so
    // concurrent tenant calls remain isolated without mutating process.env.
    const response = await runWithClientContext(
      {
        getApiKey: () => attioToken,
        cursorKeyMode: 'shared',
        cursorKeyring: compiledKeyring,
        ...(readOnlyMode !== undefined ? { readOnlyMode } : {}),
        ...(disableDeletes !== undefined ? { disableDeletes } : {}),
        ...(protectedFields !== undefined ? { protectedFields } : {}),
        ...(aiBinding !== undefined ? { aiBinding } : {}),
        ...(embeddingsApiUrl !== undefined ? { embeddingsApiUrl } : {}),
        ...(embeddingsApiKey !== undefined ? { embeddingsApiKey } : {}),
        ...(embeddingsModel !== undefined ? { embeddingsModel } : {}),
        ...(activeToolsets !== undefined ? { activeToolsets } : {}),
        ...(toolsetsIncludeAll !== undefined ? { toolsetsIncludeAll } : {}),
        ...(toolsetSelectedByHeader !== undefined
          ? { toolsetSelectedByHeader }
          : {}),
      },
      () =>
        getSharedSdkHandler().fetch(request, {
          authInfo: {
            token: attioToken,
            clientId: 'cloudflare-worker',
            scopes: [],
          },
        })
    );

    return withMcpResponseHeaders(response, originCheck.origin);
  }

  return {
    handleHttpRequest,
  };
}
