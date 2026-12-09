/**
 * Cloudflare Worker Remote MCP Server for Attio
 *
 * Generic OAuth 2.1 endpoints (RFC 8414 discovery, RFC 9728 protected resource
 * metadata, RFC 7591 dynamic client registration, token exchange/refresh/
 * revocation, and bearer token validation) are owned by Cloudflare's maintained
 * `@cloudflare/workers-oauth-provider`.
 *
 * Application adapters handle:
 * - Outer-boundary exact `Origin` validation (403 before preflight/dispatch)
 * - Attio upstream sign-in and per-client consent (`/oauth/authorize`, `/oauth/callback`)
 * - Read-only legacy KV session compatibility during the explicit sunset window
 * - Shared `@modelcontextprotocol/server` HTTP MCP handler (`/mcp`, `/`)
 *
 * @see https://docs.attio.com/rest-api/tutorials/connect-an-app-through-oauth
 * @see https://modelcontextprotocol.io/docs/develop/connect-remote-servers
 */

import { OAuthProvider } from '@cloudflare/workers-oauth-provider';
import type { Env } from './src/env.js';
import {
  createMcpHandler,
  MCP_PROTOCOL_VERSION,
  mcpCorsHeaders,
  resolveWorkerCursorKeyring,
  validateExactOrigin,
} from './src/mcp-handler.js';
import { CursorKeyringConfigError } from '../../dist/handlers/tools/result-cursor.js';
import {
  resolveWorkerRequestToolsets,
  ToolsetConfigError,
} from '../../dist/config/toolsets.js';
import {
  ATTIO_OAUTH_SCOPES,
  handleAuthorizeGet,
  handleAuthorizePost,
  handleUpstreamCallback,
  isAllowedRedirectUri,
  normalizeUrl,
  parseStrictRedirectAllowlist,
  refreshAttioToken,
  type AttioAuthProps,
} from './src/attio-oauth-adapter.js';
import {
  DEFAULT_LEGACY_SESSION_COMPAT_UNTIL,
  isLegacySessionCompatActive,
  resolveLegacySessionToken,
} from './src/legacy-session-compat.js';
import {
  deriveTenantKey,
  isRequestBodyWithinLimit,
  resolveMultiTenantConfig,
  TenantQuotaGuard,
} from './src/tenant-rate-limiter.js';

type ProviderEnv = Env & { OAUTH_KV: KVNamespace };
type AuthenticatedContext = ExecutionContext & { props?: AttioAuthProps };

const ACCESS_TOKEN_TTL_SECONDS = 3600;
const REFRESH_TOKEN_TTL_SECONDS = 30 * 24 * 60 * 60; // 30 days

const providerCache = new Map<string, OAuthProvider<ProviderEnv>>();
const tenantQuotaGuard = new TenantQuotaGuard();

function isLoopbackHost(hostname: string): boolean {
  return (
    hostname === 'localhost' || hostname === '127.0.0.1' || hostname === '[::1]'
  );
}

/**
 * Resolve the canonical Worker origin for RFC 8414 / RFC 9728 / RFC 8707.
 * Production requests always anchor on `env.WORKER_URL`; loopback hosts
 * (`wrangler dev`, local Miniflare sockets) use the request's loopback origin.
 */
function resolveCanonicalBaseUrl(request: Request, env: Env): string {
  const requestUrl = new URL(request.url);
  if (isLoopbackHost(requestUrl.hostname)) {
    return normalizeUrl(requestUrl.origin);
  }
  if (env.WORKER_URL && env.WORKER_URL.trim().length > 0) {
    return normalizeUrl(env.WORKER_URL.trim());
  }
  return normalizeUrl(requestUrl.origin);
}

function hasValidCursorKeyring(env: Env): boolean {
  try {
    resolveWorkerCursorKeyring(env.CURSOR_KEYRING, env.WORKER_URL);
    return true;
  } catch {
    return false;
  }
}

function evaluateReadiness(env: Env): {
  ready: boolean;
  checks: Record<string, boolean>;
  missingChecks: string[];
} {
  const mtConfig = resolveMultiTenantConfig(env);
  const checks: Record<string, boolean> = {
    has_client_id: Boolean(env.ATTIO_CLIENT_ID),
    has_client_secret: Boolean(env.ATTIO_CLIENT_SECRET),
    has_oauth_kv: Boolean(env.OAUTH_KV || env.TOKEN_STORE),
    has_cursor_keyring: hasValidCursorKeyring(env),
  };
  if (mtConfig.deploymentMode === 'multi-tenant') {
    checks.has_worker_url = Boolean(
      env.WORKER_URL && env.WORKER_URL.trim().length > 0
    );
  }
  const missingChecks = Object.entries(checks)
    .filter(([, ok]) => !ok)
    .map(([name]) => name);
  return {
    ready: missingChecks.length === 0,
    checks,
    missingChecks,
  };
}

function handleHealth(
  env: Env,
  canonicalBaseUrl: string,
  origin?: string
): Response {
  const mtConfig = resolveMultiTenantConfig(env);
  const readiness = evaluateReadiness(env);
  return new Response(
    JSON.stringify({
      status: 'healthy',
      ready: readiness.ready,
      deployment_mode: mtConfig.deploymentMode,
      timestamp: new Date().toISOString(),
      worker_url: canonicalBaseUrl,
      has_client_id: readiness.checks.has_client_id,
      has_client_secret: readiness.checks.has_client_secret,
      has_oauth_kv: readiness.checks.has_oauth_kv,
      has_token_storage: Boolean(env.TOKEN_STORE),
      has_encryption_key: Boolean(env.TOKEN_ENCRYPTION_KEY),
      has_cursor_keyring: readiness.checks.has_cursor_keyring,
      tenant_rate_limit_enabled: mtConfig.rateLimitMaxRequests > 0,
      tenant_rate_limit_max_requests: mtConfig.rateLimitMaxRequests,
      tenant_rate_limit_window_seconds: mtConfig.rateLimitWindowSeconds,
      tenant_max_concurrent_requests: mtConfig.maxConcurrentRequests,
      max_request_body_bytes: mtConfig.maxRequestBodyBytes,
      legacy_session_compat_active: isLegacySessionCompatActive(env),
      legacy_session_compat_until:
        env.LEGACY_SESSION_COMPAT_UNTIL || DEFAULT_LEGACY_SESSION_COMPAT_UNTIL,
      endpoints: {
        oauth_discovery: '/.well-known/oauth-authorization-server',
        protected_resource: '/.well-known/oauth-protected-resource',
        authorize: '/oauth/authorize',
        callback: '/oauth/callback',
        token: '/oauth/token',
        register: '/oauth/register',
        health: '/health',
        ready: '/ready',
        mcp: '/mcp',
      },
    }),
    {
      status: 200,
      headers: {
        'Content-Type': 'application/json',
        ...mcpCorsHeaders(origin),
      },
    }
  );
}

function handleReady(
  env: Env,
  canonicalBaseUrl: string,
  origin?: string
): Response {
  const mtConfig = resolveMultiTenantConfig(env);
  const readiness = evaluateReadiness(env);
  return new Response(
    JSON.stringify({
      ready: readiness.ready,
      deployment_mode: mtConfig.deploymentMode,
      worker_url: canonicalBaseUrl,
      checks: readiness.checks,
      missing_checks: readiness.missingChecks,
      timestamp: new Date().toISOString(),
    }),
    {
      status: readiness.ready ? 200 : 503,
      headers: {
        'Content-Type': 'application/json',
        ...mcpCorsHeaders(origin),
      },
    }
  );
}

function getOAuthProvider(
  canonicalBaseUrl: string,
  allowedRedirectUris?: string,
  strictRedirectAllowlist = false
): OAuthProvider<ProviderEnv> {
  const cacheKey = `${canonicalBaseUrl}\0${allowedRedirectUris ?? ''}\0${strictRedirectAllowlist ? '1' : '0'}`;
  const cached = providerCache.get(cacheKey);
  if (cached) {
    return cached;
  }

  const provider = new OAuthProvider<ProviderEnv>({
    apiRoute: ['/mcp', '/'],
    apiHandler: {
      async fetch(request: Request, env: ProviderEnv, ctx: ExecutionContext) {
        const props = (ctx as AuthenticatedContext).props;
        const attioToken = props?.attioAccessToken;
        if (!attioToken) {
          return new Response(
            JSON.stringify({
              jsonrpc: '2.0',
              id: null,
              error: { code: -32600, message: 'Unauthorized' },
            }),
            {
              status: 401,
              headers: {
                'Content-Type': 'application/json',
                'WWW-Authenticate':
                  'Bearer realm="OAuth", error="invalid_token"',
              },
            }
          );
        }

        let cursorKeyring;
        try {
          cursorKeyring = resolveWorkerCursorKeyring(
            env.CURSOR_KEYRING,
            env.WORKER_URL
          );
        } catch (error) {
          if (error instanceof CursorKeyringConfigError) {
            const originCheck = validateExactOrigin(
              request,
              env.ALLOWED_ORIGINS
            );
            const origin = originCheck.ok ? originCheck.origin : undefined;
            return new Response(
              JSON.stringify({
                jsonrpc: '2.0',
                id: null,
                error: {
                  code: -32600,
                  message: `Server misconfigured: ${error.message}`,
                },
              }),
              {
                status: 503,
                headers: {
                  'Content-Type': 'application/json',
                  ...mcpCorsHeaders(origin),
                },
              }
            );
          }
          throw error;
        }

        const originCheck = validateExactOrigin(request, env.ALLOWED_ORIGINS);
        const origin = originCheck.ok ? originCheck.origin : undefined;
        const mtConfig = resolveMultiTenantConfig(env);

        if (
          mtConfig.maxRequestBodyBytes > 0 &&
          !(await isRequestBodyWithinLimit(
            request,
            mtConfig.maxRequestBodyBytes
          ))
        ) {
          return new Response(
            JSON.stringify({
              jsonrpc: '2.0',
              id: null,
              error: {
                code: -32013,
                message: `Request body exceeds maximum allowed size (${mtConfig.maxRequestBodyBytes} bytes)`,
              },
            }),
            {
              status: 413,
              headers: {
                'Content-Type': 'application/json',
                ...mcpCorsHeaders(origin),
              },
            }
          );
        }

        let resolvedToolsets;
        try {
          resolvedToolsets = resolveWorkerRequestToolsets({
            url: new URL(request.url),
            headers: request.headers,
            defaultToolsetsEnv: env.MCP_TOOLSETS,
            allowedToolsetsEnv: env.MCP_ALLOWED_TOOLSETS,
          });
        } catch (error) {
          if (error instanceof ToolsetConfigError) {
            return new Response(
              JSON.stringify({
                jsonrpc: '2.0',
                id: null,
                error: {
                  code: -32602,
                  message: error.message,
                },
              }),
              {
                status: 400,
                headers: {
                  'Content-Type': 'application/json',
                  ...mcpCorsHeaders(origin),
                },
              }
            );
          }
          throw error;
        }

        const tenantKey = await deriveTenantKey(attioToken);
        const quota = tenantQuotaGuard.acquire(tenantKey, mtConfig);
        if (!quota.allowed) {
          const message =
            quota.reason === 'concurrency'
              ? 'Too many concurrent requests for this tenant; retry shortly.'
              : 'Tenant rate limit exceeded; retry after the indicated interval.';
          return new Response(
            JSON.stringify({
              jsonrpc: '2.0',
              id: null,
              error: {
                code: -32029,
                message,
              },
            }),
            {
              status: 429,
              headers: {
                'Content-Type': 'application/json',
                'Retry-After': String(quota.retryAfterSeconds),
                'X-RateLimit-Limit': String(quota.limit),
                'X-RateLimit-Remaining': '0',
                'X-RateLimit-Reset': String(quota.resetAtSeconds),
                ...mcpCorsHeaders(origin),
              },
            }
          );
        }

        try {
          const mcpHandler = createMcpHandler({
            attioToken,
            allowedOrigins: env.ALLOWED_ORIGINS,
            cursorKeyring,
            readOnlyMode: env.MCP_READ_ONLY_MODE,
            disableDeletes: env.MCP_DISABLE_DELETES,
            protectedFields: env.MCP_PROTECTED_FIELDS,
            aiBinding: env.AI,
            embeddingsApiUrl: env.MCP_EMBEDDINGS_API_URL,
            embeddingsApiKey: env.MCP_EMBEDDINGS_API_KEY,
            embeddingsModel: env.MCP_EMBEDDINGS_MODEL,
            activeToolsets: resolvedToolsets.activeToolsets,
            toolsetsIncludeAll: resolvedToolsets.includesAll,
            toolsetSelectedByHeader: resolvedToolsets.selectedByHeader,
          });
          const response = await mcpHandler.handleHttpRequest(request);
          if (quota.limit > 0) {
            const headers = new Headers(response.headers);
            headers.set('X-RateLimit-Limit', String(quota.limit));
            headers.set('X-RateLimit-Remaining', String(quota.remaining));
            headers.set('X-RateLimit-Reset', String(quota.resetAtSeconds));
            return new Response(response.body, {
              status: response.status,
              statusText: response.statusText,
              headers,
            });
          }
          return response;
        } finally {
          quota.release();
        }
      },
    },
    defaultHandler: {
      async fetch(request: Request, env: ProviderEnv) {
        const url = new URL(request.url);
        const originCheck = validateExactOrigin(request, env.ALLOWED_ORIGINS);
        const origin = originCheck.ok ? originCheck.origin : undefined;

        if (url.pathname === '/health' || url.pathname === '/ping') {
          return handleHealth(env, canonicalBaseUrl, origin);
        }
        if (url.pathname === '/ready') {
          return handleReady(env, canonicalBaseUrl, origin);
        }

        const oauth = env.OAUTH_PROVIDER;
        if (url.pathname === '/oauth/authorize') {
          if (!oauth) {
            return new Response(
              JSON.stringify({ error: 'OAuth provider unavailable' }),
              {
                status: 503,
                headers: {
                  'Content-Type': 'application/json',
                  ...mcpCorsHeaders(origin),
                },
              }
            );
          }
          if (request.method === 'GET') {
            return handleAuthorizeGet(request, env, oauth, canonicalBaseUrl);
          }
          if (request.method === 'POST') {
            return handleAuthorizePost(request, env, oauth, canonicalBaseUrl);
          }
          return new Response('Method not allowed', {
            status: 405,
            headers: { Allow: 'GET, POST', ...mcpCorsHeaders(origin) },
          });
        }

        if (url.pathname === '/oauth/callback') {
          if (!oauth) {
            return new Response(
              JSON.stringify({ error: 'OAuth provider unavailable' }),
              {
                status: 503,
                headers: {
                  'Content-Type': 'application/json',
                  ...mcpCorsHeaders(origin),
                },
              }
            );
          }
          if (request.method !== 'GET') {
            return new Response('Method not allowed', {
              status: 405,
              headers: { Allow: 'GET', ...mcpCorsHeaders(origin) },
            });
          }
          return handleUpstreamCallback(request, env, oauth, canonicalBaseUrl);
        }

        return new Response(JSON.stringify({ error: 'Not found' }), {
          status: 404,
          headers: {
            'Content-Type': 'application/json',
            ...mcpCorsHeaders(origin),
          },
        });
      },
    },
    authorizeEndpoint: '/oauth/authorize',
    tokenEndpoint: '/oauth/token',
    clientRegistrationEndpoint: '/oauth/register',
    clientIdMetadataDocumentEnabled: true,
    scopesSupported: [...ATTIO_OAUTH_SCOPES],
    resourceMetadata: {
      resource: canonicalBaseUrl,
      authorization_servers: [canonicalBaseUrl],
      bearer_methods_supported: ['header'],
      resource_name: 'Attio MCP Server',
    },
    accessTokenTTL: ACCESS_TOKEN_TTL_SECONDS,
    refreshTokenTTL: REFRESH_TOKEN_TTL_SECONDS,
    clientRegistrationCallback: async ({ clientMetadata }) => {
      const redirectUris = Array.isArray(clientMetadata.redirect_uris)
        ? clientMetadata.redirect_uris
        : [];
      for (const uri of redirectUris) {
        if (
          typeof uri !== 'string' ||
          !isAllowedRedirectUri(
            uri,
            allowedRedirectUris,
            canonicalBaseUrl,
            strictRedirectAllowlist
          )
        ) {
          return {
            code: 'invalid_redirect_uri',
            description: strictRedirectAllowlist
              ? 'redirect_uri is not in STRICT_REDIRECT_ALLOWLIST / ALLOWED_REDIRECT_URIS.'
              : 'redirect_uri is not in the allowlist. Only known MCP clients (Claude.ai, ChatGPT), localhost, and explicitly configured URIs are allowed.',
            status: 400,
          };
        }
      }
      return undefined;
    },
    tokenExchangeCallback: async ({ grantType, props, env }) => {
      if (grantType !== 'refresh_token') {
        return undefined;
      }
      const attioProps = props as AttioAuthProps | undefined;
      if (!attioProps?.attioRefreshToken) {
        return undefined;
      }
      const refreshed = await refreshAttioToken(
        attioProps.attioRefreshToken,
        env
      );
      const nextProps: AttioAuthProps = {
        attioAccessToken: refreshed.accessToken,
        attioRefreshToken:
          refreshed.refreshToken || attioProps.attioRefreshToken,
        attioTokenType:
          refreshed.tokenType || attioProps.attioTokenType || 'Bearer',
      };
      return {
        newProps: nextProps,
        accessTokenProps: nextProps,
      };
    },
    resolveExternalToken: async ({ token, env }) => {
      const legacy = await resolveLegacySessionToken(token, env);
      if (!legacy) {
        return null;
      }
      const props: AttioAuthProps = {
        attioAccessToken: legacy.attioAccessToken,
        legacySession: true,
      };
      return {
        props,
        audience: canonicalBaseUrl,
      };
    },
    onError: ({ status, code, internal }) => {
      // Structured redacted diagnostic only: never log tokens, codes, or secrets.
      console.warn(
        '[OAuth Provider] Error response:',
        JSON.stringify({
          status,
          code,
          category: internal?.category,
          reason: internal?.reason,
        })
      );
    },
  });

  providerCache.set(cacheKey, provider);
  return provider;
}

export default {
  async fetch(
    request: Request,
    env: Env,
    ctx: ExecutionContext
  ): Promise<Response> {
    const url = new URL(request.url);
    const originCheck = validateExactOrigin(request, env.ALLOWED_ORIGINS);
    if (!originCheck.ok) {
      return originCheck.response;
    }
    const origin = originCheck.origin;

    // Handle CORS preflight (only after exact Origin validation passes)
    if (request.method === 'OPTIONS') {
      return new Response(null, {
        status: 204,
        headers: mcpCorsHeaders(origin),
      });
    }

    // Handle HEAD request for protocol version (Claude.ai)
    if (request.method === 'HEAD' && url.pathname === '/') {
      return new Response(null, {
        status: 200,
        headers: {
          'MCP-Protocol-Version': MCP_PROTOCOL_VERSION,
          ...mcpCorsHeaders(origin),
        },
      });
    }

    const canonicalBaseUrl = resolveCanonicalBaseUrl(request, env);

    // Health & readiness endpoints stay available even when KV is not yet bound
    if (url.pathname === '/health' || url.pathname === '/ping') {
      return handleHealth(env, canonicalBaseUrl, origin);
    }
    if (url.pathname === '/ready') {
      return handleReady(env, canonicalBaseUrl, origin);
    }

    const oauthKv = env.OAUTH_KV ?? env.TOKEN_STORE;
    if (!oauthKv) {
      return new Response(
        JSON.stringify({
          jsonrpc: '2.0',
          id: null,
          error: {
            code: -32600,
            message: 'Server misconfigured: OAuth KV storage unavailable',
          },
        }),
        {
          status: 503,
          headers: {
            'Content-Type': 'application/json',
            ...mcpCorsHeaders(origin),
          },
        }
      );
    }

    const providerEnv: ProviderEnv = {
      ...env,
      OAUTH_KV: oauthKv,
    };

    try {
      const provider = getOAuthProvider(
        canonicalBaseUrl,
        env.ALLOWED_REDIRECT_URIS,
        parseStrictRedirectAllowlist(env.STRICT_REDIRECT_ALLOWLIST)
      );
      const response = await provider.fetch(request, providerEnv, ctx);
      if (!response.headers.has('Vary')) {
        const headers = new Headers(response.headers);
        headers.set('Vary', 'Origin');
        return new Response(response.body, {
          status: response.status,
          statusText: response.statusText,
          headers,
        });
      }
      return response;
    } catch (error) {
      console.error(
        'Worker error:',
        error instanceof Error ? error.message : 'Unknown error'
      );
      return new Response(
        JSON.stringify({
          error: 'Internal server error',
        }),
        {
          status: 500,
          headers: {
            'Content-Type': 'application/json',
            ...mcpCorsHeaders(origin),
          },
        }
      );
    }
  },
};
