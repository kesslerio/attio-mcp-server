export interface Env {
  // Attio OAuth credentials
  ATTIO_CLIENT_ID: string;
  ATTIO_CLIENT_SECRET: string;

  // Worker configuration
  WORKER_URL: string; // e.g., https://your-worker.your-subdomain.workers.dev

  // Token encryption key (32-byte hex string)
  TOKEN_ENCRYPTION_KEY: string;

  // Shared HTTP cursor keyring JSON secret for cross-replica pagination continuation:
  // {"activeKeyId":"k1","keys":{"k1":"<64-char hex or base64url 32+ byte secret>"}}
  // Optional "deployment" overrides WORKER_URL as the cryptographic deployment binding.
  CURSOR_KEYRING: string;

  // KV namespace for token storage
  TOKEN_STORE: KVNamespace;

  // Optional: Legacy session storage
  OAUTH_SESSIONS?: KVNamespace;

  // Optional: Additional allowed redirect URIs (comma-separated)
  // Known MCP clients (Claude.ai, ChatGPT) and localhost are pre-approved
  ALLOWED_REDIRECT_URIS?: string;

  // Optional: Exact allowed browser Origin values (comma-separated, e.g.
  // "https://claude.ai,https://chatgpt.com"). When omitted, known MCP web
  // clients (Claude.ai, ChatGPT) are pre-approved. Originless non-browser
  // clients are always allowed.
  ALLOWED_ORIGINS?: string;
}
