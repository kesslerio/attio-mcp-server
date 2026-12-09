import type { OAuthHelpers } from '@cloudflare/workers-oauth-provider';

export interface Env {
  // Attio OAuth credentials
  ATTIO_CLIENT_ID: string;
  ATTIO_CLIENT_SECRET: string;

  // Worker configuration
  WORKER_URL: string; // e.g., https://your-worker.your-subdomain.workers.dev

  // KV namespace used by @cloudflare/workers-oauth-provider for grants,
  // encrypted props, tokens, and DCR clients. Falls back to TOKEN_STORE when
  // OAUTH_KV is not separately bound.
  OAUTH_KV?: KVNamespace;

  // Legacy KV namespace for pre-consolidation encrypted sessions (and fallback
  // binding for OAUTH_KV during migration).
  TOKEN_STORE?: KVNamespace;

  // Shared HTTP cursor keyring JSON secret for cross-replica pagination continuation:
  // {"activeKeyId":"k1","keys":{"k1":"<64-char hex or base64url 32+ byte secret>"}}
  // Optional "deployment" overrides WORKER_URL as the cryptographic deployment binding.
  CURSOR_KEYRING: string;

  // Legacy AES-256-GCM encryption key (32-byte hex string). Used strictly for
  // read-only compatibility with pre-consolidation TOKEN_STORE sessions during
  // their explicit compatibility lifetime.
  TOKEN_ENCRYPTION_KEY?: string;

  // Optional explicit compatibility cutoff (ISO-8601 timestamp or Unix epoch
  // seconds) after which pre-consolidation TOKEN_STORE sessions are rejected.
  // Legacy sessions are strictly read-only and never issued via the retired flow.
  LEGACY_SESSION_COMPAT_UNTIL?: string;

  // Optional: Additional allowed redirect URIs (comma-separated)
  // Known MCP clients (Claude.ai, ChatGPT) and localhost are pre-approved
  // unless STRICT_REDIRECT_ALLOWLIST is enabled.
  ALLOWED_REDIRECT_URIS?: string;

  // Optional: When "true" or "1", disables built-in default redirect hosts
  // (claude.ai, chatgpt.com, localhost) and requires redirect_uri to match
  // ALLOWED_REDIRECT_URIS exactly (or a trailing-slash prefix entry) or the
  // Worker's own /oauth/callback. Fails closed if ALLOWED_REDIRECT_URIS is empty.
  STRICT_REDIRECT_ALLOWLIST?: string;

  // Optional: Exact allowed browser Origin values (comma-separated, e.g.
  // "https://claude.ai,https://chatgpt.com"). When omitted, known MCP web
  // clients (Claude.ai, ChatGPT) are pre-approved. Originless non-browser
  // clients are always allowed.
  ALLOWED_ORIGINS?: string;

  // Optional MCP-boundary write governance (Issue #1383, #1424):
  // - MCP_READ_ONLY_MODE: set to "true" to advertise and allow only read-only tools.
  // - MCP_DISABLE_DELETES: set to "true" to hide and block all destructive delete operations.
  // - MCP_PROTECTED_FIELDS: comma-separated global or object-scoped field slugs
  //   (e.g. "owner,companies.owner,deals.arr,people.consent_to_contact").
  MCP_READ_ONLY_MODE?: string;
  MCP_DISABLE_DELETES?: string;
  MCP_PROTECTED_FIELDS?: string;
  // Composable v3.0 toolsets (default active set and optional Worker ceiling):
  MCP_TOOLSETS?: string;
  MCP_ALLOWED_TOOLSETS?: string;

  // Optional semantic rerank for notes_search_content & transcripts_search (#1423):
  // - AI: Cloudflare Workers AI binding (runs @cf/baai/bge-small-en-v1.5 at edge).
  // - MCP_EMBEDDINGS_API_URL / MCP_EMBEDDINGS_API_KEY / MCP_EMBEDDINGS_MODEL:
  //   OpenAI-compatible /v1/embeddings endpoint (OpenAI, OpenRouter, AI Gateway).
  AI?: {
    run(
      model: string,
      inputs: { text: string[] }
    ): Promise<{ data?: number[][] } | number[][]>;
  };
  MCP_EMBEDDINGS_API_URL?: string;
  MCP_EMBEDDINGS_API_KEY?: string;
  MCP_EMBEDDINGS_MODEL?: string;

  // Optional hosted multi-tenant deployment profile & abuse guardrails (#1387):
  // - DEPLOYMENT_MODE: "self-hosted" (default) | "multi-tenant"
  // - TENANT_RATE_LIMIT_MAX_REQUESTS: max requests per tenant per window (default 120 in multi-tenant, 0/off in self-hosted)
  // - TENANT_RATE_LIMIT_WINDOW_SECONDS: sliding/fixed window duration in seconds (default 60)
  // - TENANT_MAX_CONCURRENT_REQUESTS: max simultaneous in-flight MCP calls per tenant (default 10 in multi-tenant, 0/off in self-hosted)
  // - MAX_REQUEST_BODY_BYTES: max HTTP request payload size in bytes (default 262144 in multi-tenant, 0/off in self-hosted)
  DEPLOYMENT_MODE?: string;
  TENANT_RATE_LIMIT_MAX_REQUESTS?: string;
  TENANT_RATE_LIMIT_WINDOW_SECONDS?: string;
  TENANT_MAX_CONCURRENT_REQUESTS?: string;
  MAX_REQUEST_BODY_BYTES?: string;

  // Injected at request time by @cloudflare/workers-oauth-provider
  OAUTH_PROVIDER?: OAuthHelpers;
}
