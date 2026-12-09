# Cloudflare Remote MCP Server for Attio

A full remote MCP server that runs on Cloudflare Workers, enabling Claude.ai and ChatGPT to access Attio CRM through the Model Context Protocol.

## Overview

This Cloudflare Worker provides:

- **Shared MCP HTTP Serving (`2026-07-28` + Legacy Compatibility)**: Routes `/mcp` and `/` through `@modelcontextprotocol/server`'s `createMcpHandler` and the shared `createServer` factory
- **OAuth 2.1 Authentication (`@cloudflare/workers-oauth-provider`)**: Consolidated RFC 8414 discovery, RFC 9728 protected resource metadata, RFC 7591 dynamic client registration, PKCE S256 token exchange/refresh/revocation, and bearer validation owned by Cloudflare's maintained provider, with Attio-specific upstream sign-in and per-client consent as application adapters
- **Encrypted Token Storage**: Provider-encrypted `props` in Workers KV (`OAUTH_KV`, with `TOKEN_STORE` fallback) plus explicit read-only compatibility for pre-consolidation AES-256-GCM sessions until `LEGACY_SESSION_COMPAT_UNTIL`
- **Exact Origin Validation**: Validates `Origin` at the outer request boundary (including `OPTIONS` preflight), allowing configured exact origins and documented originless clients
- **Claude.ai & ChatGPT Compatible**: Works with modern `2026-07-28` and legacy `2025-era` stateless HTTP MCP clients
- **Full Tool, Resource, and Prompt Parity**: Mirrors the shared `createServer` capabilities (`tools`, `resources`, `prompts`)

## Tool result contract

The Worker serves directly through the shared `createServer` factory and
`@modelcontextprotocol/server` HTTP handler, preserving the complete tool result
including `structuredContent`, `content`, and `isError`. See the shared
[result contract](../../docs/universal-tools/developer-guide.md#structured-results-v2-boundary-a)
for schema validation, execution errors, mutation uncertainty, and
`MCP_TEXT_RESULTS=false`, and
[connector results](../../docs/universal-tools/developer-guide.md#structured-surface-coverage-v2-boundary-d)
for required connector content. Protocol errors remain JSON-RPC errors.

### HTTP Wire Contract (`2026-07-28` & Legacy Compatibility)

- **Stateless modern POST (`2026-07-28`)**: Each POST is independent — no prior `initialize` handshake is required, no `Mcp-Session-Id` header is emitted on modern responses, and standalone `GET` SSE streams / `Last-Event-ID` resumability are not exposed (`405`).
- **Required modern routing headers**: Modern POST requests must include matching `MCP-Protocol-Version` and `Mcp-Method` headers, plus a matching `Mcp-Name` header for `tools/call`, `resources/read`, and `prompts/get`. Missing or mismatched routing headers return HTTP `400` with JSON-RPC error code `-32020`.
- **No downgrade on malformed modern metadata**: Malformed modern `_meta` envelopes or unsupported protocol versions fail with `-32602` / `-32022` and never fall back to legacy handling.
- **Legacy compatibility**: Legacy `2025-era` clients (`initialize`, `tools/list`, `tools/call`, etc.) are served through the SDK's stateless legacy fallback backed by the same `createServer` factory.
- **Origin validation**: Present `Origin` headers are validated at the outer request boundary (including `OPTIONS` preflight) against exact configured origins (`ALLOWED_ORIGINS`, defaulting to `https://claude.ai`, `https://www.claude.ai`, `https://chatgpt.com`, `https://chat.openai.com`). Invalid present origins receive HTTP `403` before dispatch. Non-browser clients that omit `Origin` remain allowed.
- **OAuth independence**: Missing, unknown, or expired Bearer session tokens still return HTTP `401` (`WWW-Authenticate: Bearer`); MCP transport statelessness does not disable OAuth session checks.

### Offline Worker verification

From the repository root, with dependencies installed:

```bash
bun run test:single --no-file-parallelism test/cloudflare/oauth-provider-parity.test.ts test/cloudflare/cursor-replicas.test.ts test/cloudflare/credential-concurrency.test.ts test/cloudflare/structured-results.test.ts test/cloudflare/protocol-2026.test.ts
```

These suites rebuild `dist`, bundle the actual example Worker, and send serialized
HTTP requests through local Miniflare/workerd. Only upstream Attio HTTP responses
are synthetic; encrypted session lookup, origin validation, SDK HTTP dispatch,
schema validation, and Worker serialization execute normally. They check modern
`2026-07-28` direct discovery/calls, required routing headers, malformed-metadata
non-downgrade, stateless legacy parity, `Origin` boundary enforcement, OAuth
session denial, read/write output schemas, prose opt-out, connector content, mode
denials, and one mutation after an invalid or interrupted upstream response.

Each tool call runs with its session's Attio credential in request-local context.
The Worker never writes `ATTIO_API_KEY`/`ATTIO_ACCESS_TOKEN` and does not serialize
tool calls, so tenants do not wait on each other. A request context without a
usable credential fails instead of inheriting a host credential or cached client.
The credential-concurrency suite holds one tenant's upstream call open while
others read, write, and page, and
asserts every upstream request carries its own tenant's credential, a failing tenant
leaves later principals unaffected, and continuation cursors stay bound to the
issuing principal.

The test runtime uses Node.js 22+ and workerd compatibility date `2026-07-30` for
Node built-in support. Live Attio verification and deployment are separate
release gates; this offline suite performs no live CRM writes.

## Prerequisites

1. A Cloudflare account (free tier works)
2. Node.js 18+ installed
3. An Attio OAuth application

## Quick Start

> **Note:** This guide uses the Wrangler CLI. For Cloudflare Dashboard deployment, select "Start with Hello World!", replace code with `worker.ts`, and configure secrets via Settings → Variables.

### 1. Create Attio OAuth App

1. Go to [Attio Developer Portal](https://build.attio.com/)
2. Create a new OAuth application
3. Note your **Client ID** and **Client Secret**
4. Leave the redirect URI empty for now (set after deployment)

### 2. Install Wrangler CLI

```bash
npm install -g wrangler
wrangler login
```

### 3. Clone and Configure

```bash
# From the attio-mcp-server repo
cd examples/cloudflare-mcp-server

# Install dependencies
npm install

# Copy example config
cp wrangler.toml.example wrangler.toml
```

### 4. Create KV Namespace (REQUIRED)

> ⚠️ **CRITICAL**: This step MUST be completed before deploying. The worker will crash (error 1042) without a valid KV namespace.

```bash
wrangler kv:namespace create "TOKEN_STORE"
```

This outputs something like:

```
🌀 Creating namespace with title "attio-mcp-server-TOKEN_STORE"
✨ Success!
Add the following to your wrangler.toml:
[[kv_namespaces]]
binding = "TOKEN_STORE"
id = "abc123def456..."
```

**Copy the `id` value** and update `wrangler.toml`:

```toml
[[kv_namespaces]]
binding = "TOKEN_STORE"
id = "YOUR_ACTUAL_ID_HERE"  # Replace with your ID from above
```

Also update the production section in `wrangler.toml`:

```toml
[[env.production.kv_namespaces]]
binding = "TOKEN_STORE"
id = "YOUR_ACTUAL_ID_HERE"  # Same ID
```

### 5. Generate Encryption Key & Shared Cursor Keyring (REQUIRED)

> ⚠️ **CRITICAL**: The worker requires both a 32-byte hex `TOKEN_ENCRYPTION_KEY` (for KV token storage) and a deployment-owned `CURSOR_KEYRING` JSON secret (so separate HTTP replicas and restarts can continue each other's valid pagination cursors). Missing or invalid `CURSOR_KEYRING` fails `/mcp` explicitly with HTTP `503` instead of minting unusable replica-local cursors.

```bash
# Generate a 32-byte hex key for token encryption
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"

# Generate an initial shared cursor keyring JSON secret
node -e "console.log(JSON.stringify({ activeKeyId: 'k1', keys: { k1: require('crypto').randomBytes(32).toString('hex') } }))"
```

Save both values securely — you'll need them in the next step.

### 6. Set Secrets (REQUIRED)

> ⚠️ **All five secrets are required** before the worker will start properly.

```bash
# Set your Attio OAuth credentials
wrangler secret put ATTIO_CLIENT_ID
wrangler secret put ATTIO_CLIENT_SECRET

# Set the encryption key and shared cursor keyring from step 5
wrangler secret put TOKEN_ENCRYPTION_KEY
wrangler secret put CURSOR_KEYRING
```

#### Rotating `CURSOR_KEYRING` without dropping active pagination

1. Add a new key ID (e.g. `k2`, 32+ bytes hex or base64url) alongside the previous key (`k1`) and switch `activeKeyId` to `k2`:
   ```json
   {
     "activeKeyId": "k2",
     "keys": {
       "k2": "<new-64-char-hex-secret>",
       "k1": { "secret": "<previous-64-char-hex-secret>", "retiredAt": 1764890000000 }
     }
   }
   ```
2. Retain `k1` for at least **31 minutes** (`30m` cursor TTL + `60s` bounded clock skew). Up to 4 previous keys may be retained simultaneously.
3. After the overlap window passes, remove `k1` from `CURSOR_KEYRING` and update the secret. Any remaining `k1` tokens fail with `INVALID_CURSOR` before upstream Attio calls.
4. Each deployment (`WORKER_URL`, or explicit `"deployment"` override) is cryptographically bound via HKDF-SHA256 and AEAD AAD, so staging and production cursors never cross environments.

### 7. First Deploy (to get your Worker URL)

```bash
wrangler deploy
```

Note the URL (e.g., `https://attio-mcp-server.<subdomain>.workers.dev`)

### 8. Set Worker URL and Redeploy

```bash
# Set your worker URL as a secret
wrangler secret put WORKER_URL
# Enter: https://attio-mcp-server.<subdomain>.workers.dev (no trailing slash)

# Redeploy with the URL configured
wrangler deploy
```

### 9. Configure Attio Redirect URI

Update your Attio OAuth app redirect URI in the [Developer Portal](https://build.attio.com/):

```
https://attio-mcp-server.<subdomain>.workers.dev/oauth/callback
```

### 10. Verify Deployment

```bash
curl https://attio-mcp-server.<subdomain>.workers.dev/health
```

You should see:

```json
{"status":"healthy","has_client_id":true,"has_client_secret":true,"has_token_storage":true,"has_encryption_key":true,"has_cursor_keyring":true,...}
```

If you see "error code: 1042", check the [Troubleshooting](#troubleshooting) section.

## Client Configuration

### Claude.ai

1. Go to Claude.ai Settings → Connectors
2. Add new MCP connector
3. Enter your Worker URL: `https://attio-mcp-server.<subdomain>.workers.dev`
4. Complete OAuth authorization when prompted

### ChatGPT

1. Enable Developer Mode or use Custom GPT
2. Add MCP action with URL: `https://attio-mcp-server.<subdomain>.workers.dev`
3. The server provides `/.well-known/oauth-protected-resource` for ChatGPT discovery

## Available Tools

| Tool                          | Description                            |
| ----------------------------- | -------------------------------------- |
| `aaa-health-check`            | Verify server connectivity             |
| `records_search`              | Search companies, people, deals, tasks |
| `records_get_details`         | Get full record details                |
| `records_create`              | Create new records                     |
| `records_update`              | Update existing records                |
| `records_delete`              | Delete records                         |
| `records_discover_attributes` | Discover available attributes          |
| `notes_create`                | Create notes on records                |
| `notes_list`                  | List notes for a record                |

## Endpoints

| Endpoint                                  | Method    | Description                                                       |
| ----------------------------------------- | --------- | ----------------------------------------------------------------- |
| `/mcp`, `/`                               | POST      | MCP JSON-RPC endpoint (Bearer protected)                          |
| `/.well-known/oauth-authorization-server` | GET       | RFC 8414 OAuth discovery (`@cloudflare/workers-oauth-provider`)   |
| `/.well-known/oauth-protected-resource`   | GET       | RFC 9728 protected resource metadata                              |
| `/oauth/authorize`                        | GET, POST | Attio consent page & browser-bound upstream OAuth redirect        |
| `/oauth/callback`                         | GET       | Attio upstream callback & grant completion                        |
| `/oauth/token`                            | POST      | PKCE token exchange, refresh rotation, and RFC 7009 revocation    |
| `/oauth/register`                         | POST      | RFC 7591 dynamic client registration (redirect URI allowlisted)   |
| `/health`, `/ping`                        | GET       | Health check                                                      |

> **Note**: `/oauth/register` enforces the `isAllowedRedirectUri` allowlist (`claude.ai`, `chatgpt.com`, loopback, and `ALLOWED_REDIRECT_URIS`). Pre-consolidation `TOKEN_STORE` sessions remain readable only until `LEGACY_SESSION_COMPAT_UNTIL` (default `2027-06-30T00:00:00Z`) and are never issued through the retired flow.

## Security

- **Encrypted Tokens**: All tokens are AES-256-GCM encrypted in Workers KV
- **Automatic Expiry**: KV entries expire with token TTL
- **No Secrets in Code**: All credentials via `wrangler secret`
- **HTTPS Only**: Cloudflare Workers enforce HTTPS

## Architecture

```
┌─────────────────────────────────────┐
│   Root dist/ (shared dispatcher)     │
│   Built from the repository source   │
└─────────────────────────────────────┘
                 │
                 ▼
┌─────────────────────────────────────┐
│   Cloudflare Worker                 │
│   ┌─────────────────────────────┐   │
│   │  OAuth Handler              │   │
│   │  - Authorization flow       │   │
│   │  - Token exchange          │   │
│   │  - Discovery endpoints      │   │
│   └─────────────────────────────┘   │
│   ┌─────────────────────────────┐   │
│   │  MCP Handler                │   │
│   │  - JSON-RPC processing      │   │
│   │  - Tool execution           │   │
│   │  - Error handling           │   │
│   └─────────────────────────────┘   │
│   ┌─────────────────────────────┐   │
│   │  Token Storage (KV)         │   │
│   │  - AES-256-GCM encryption   │   │
│   │  - Automatic TTL            │   │
│   └─────────────────────────────┘   │
└─────────────────────────────────────┘
```

## Development

```bash
# Local development
wrangler dev

# Type checking
npm run build

# Deploy to staging
npm run deploy:staging

# Deploy to production
npm run deploy:production

# View logs
npm run tail
```

## Troubleshooting

### Error 1042 (Worker Crash)

This means the worker crashed on startup. Common causes:

1. **Missing KV namespace**: Ensure you ran `wrangler kv:namespace create "TOKEN_STORE"` and updated `wrangler.toml` with the actual ID (not a placeholder)
2. **Missing encryption key**: Run `wrangler secret list` to verify `TOKEN_ENCRYPTION_KEY` is set
3. **Invalid wrangler.toml**: Check that KV namespace IDs are valid UUIDs, not placeholder text

To fix:

```bash
# Verify secrets are set
wrangler secret list

# If TOKEN_ENCRYPTION_KEY is missing:
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
wrangler secret put TOKEN_ENCRYPTION_KEY

# Redeploy
wrangler deploy
```

### "Invalid redirect_uri"

Ensure Worker URL in Attio matches exactly:

- Include `https://`
- No trailing slash
- Path: `/oauth/callback`

### "Token decryption failed"

Check that `TOKEN_ENCRYPTION_KEY` is set and matches across deployments.

### MCP Connection Fails

1. Verify `/health` endpoint returns 200 and shows all components as `true`
2. Check `/mcp` accepts POST requests
3. Ensure OAuth token is valid
4. Check Claude.ai Connector URL has no trailing slash

### CORS Errors

The worker validates `Origin` at the outer request boundary (including `OPTIONS` preflight). Verify:

1. If calling from a browser origin not in the defaults (`https://claude.ai`, `https://www.claude.ai`, `https://chatgpt.com`, `https://chat.openai.com`), add the exact origin to `ALLOWED_ORIGINS`
2. Modern `2026-07-28` POST requests include matching `MCP-Protocol-Version`, `Mcp-Method`, and (for `tools/call`, `resources/read`, `prompts/get`) `Mcp-Name` headers

### Pre-Deployment Checklist

Before deploying, verify:

- [ ] KV namespace created: `wrangler kv:namespace create "OAUTH_KV"` (or `TOKEN_STORE` fallback)
- [ ] `wrangler.toml` updated with actual KV namespace ID (not placeholder)
- [ ] Shared cursor keyring generated: `node -e "console.log(JSON.stringify({ activeKeyId: 'k1', keys: { k1: require('crypto').randomBytes(32).toString('hex') } }))"`
- [ ] All secrets set: `ATTIO_CLIENT_ID`, `ATTIO_CLIENT_SECRET`, `CURSOR_KEYRING` (plus `TOKEN_ENCRYPTION_KEY` only if migrating legacy sessions)
- [ ] After first deploy: `WORKER_URL` secret set and redeployed
- [ ] `/ready` returns HTTP `200` with `"ready": true` and `"missing_checks": []`

## Optional Hosted Multi-Tenant Deployment Mode (#1387)

Self-hosting remains the default (`DEPLOYMENT_MODE` omitted or `"self-hosted"`). To operate a shared multi-tenant Worker for zero-setup OAuth adoption, enable `DEPLOYMENT_MODE = "multi-tenant"` and follow this operational runbook.

### Multi-Tenant Configuration

| Variable | Default (`self-hosted`) | Default (`multi-tenant`) | Purpose |
| --- | --- | --- | --- |
| `DEPLOYMENT_MODE` | `self-hosted` | `multi-tenant` | Activates multi-tenant defaults and strict `/ready` checks |
| `TENANT_RATE_LIMIT_MAX_REQUESTS` | `0` (off) | `120` | Per-tenant request cap per window (returns HTTP `429` + `Retry-After`) |
| `TENANT_RATE_LIMIT_WINDOW_SECONDS` | `60` | `60` | Rate-limit window length in seconds |
| `TENANT_MAX_CONCURRENT_REQUESTS` | `0` (off) | `10` | Per-tenant in-flight concurrency cap (returns HTTP `429` before MCP dispatch) |
| `MAX_REQUEST_BODY_BYTES` | `0` (off) | `262144` (256 KiB) | Rejects oversized payloads with HTTP `413` before MCP dispatch |
| `ALLOWED_ORIGINS` | Claude + ChatGPT defaults | Exact allowlist recommended | Exact browser `Origin` allowlist enforced at outer boundary |

Tenant rate-limit keys are derived from a SHA-256 hash of each tenant's credential so raw tokens are never logged or stored in memory maps. Noisy tenants receive HTTP `429` (`X-RateLimit-*`, `Retry-After`) before MCP dispatch without impacting concurrent callers.

### Multi-Tenant Deployment Checklist

- [ ] **Attio OAuth app scopes**: register only the 4 required scopes (`record_permission:read`, `record_permission:read_write`, `user_management:read`, `object:read`) with exact redirect URI `https://<worker-domain>/oauth/callback`
- [ ] **Dedicated `OAUTH_KV` namespace**: bind a dedicated production `OAUTH_KV` namespace (separate from staging) for OAuth grants, encrypted props, refresh tokens, and DCR/CIMD clients
- [ ] **Explicit `WORKER_URL` & `ALLOWED_ORIGINS`**: set `WORKER_URL` to the canonical HTTPS origin (no trailing slash) and explicitly pin `ALLOWED_ORIGINS` for any custom web clients
- [ ] **Zero-downtime `CURSOR_KEYRING` rotation**:
  1. Add `k2` alongside `k1` while keeping `"activeKeyId": "k1"` (or switch `"activeKeyId": "k2"` while keeping `k1` in `keys`) and deploy.
  2. Retain `k1` in `keys` for at least **31 minutes** (30-minute cursor TTL + 60-second clock skew).
  3. Remove `k1` and redeploy; verify `/ready` stays HTTP `200`.
- [ ] **Monitoring**: probe `GET /ready` (HTTP `200` when ready, HTTP `503` with `missing_checks` when misconfigured) and `GET /health` for active deployment mode and quota limits

### Incident & Revocation Runbook

1. **Revoke a single tenant's session/grant**:
   - Use `wrangler kv key list --binding=OAUTH_KV --prefix="grant:"` or `--prefix="token:"` to locate the affected principal's grant/token keys and delete them (`wrangler kv key delete --binding=OAUTH_KV <key>`).
   - If the tenant also needs Attio-side revocation, ask the tenant's Attio workspace admin to disconnect the OAuth app under **Workspace Settings → Integrations**.
2. **Invalidate all in-flight pagination cursors immediately**:
   - Rotate `CURSOR_KEYRING` to a brand-new single key (`{"activeKeyId":"k-emergency","keys":{"k-emergency":"<64-hex>"}}`) and redeploy. All previously issued cursors fail closed before upstream Attio work.
3. **Emergency write freeze (abuse or incident containment)**:
   - Set `MCP_READ_ONLY_MODE = "true"` (or `MCP_DISABLE_DELETES = "true"`) and redeploy to immediately block write/delete operations at the MCP boundary while preserving read access.
4. **OAuth client secret compromise**:
   - Rotate `ATTIO_CLIENT_SECRET` in the Attio Developer Portal, run `wrangler secret put ATTIO_CLIENT_SECRET`, and redeploy.

## License

Apache 2.0 - Same as the main attio-mcp-server project.
