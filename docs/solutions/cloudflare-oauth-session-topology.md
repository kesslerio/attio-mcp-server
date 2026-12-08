---
title: 'Cloudflare Worker OAuth Session Topology, Deployment Target, and Connector Recovery'
date: 2026-09-11
last_updated: 2026-12-07
module: cloudflare-mcp-server
problem_type: integration_issue
component: authentication
symptoms:
  - 'claude.ai Attio MCP connector returns HTTP 401 Unauthorized after session expiry or worker changes'
  - 'Toggling disconnect/reconnect in claude.ai fails to restore connectivity'
  - 'Worker /mcp requests return HTTP 503 when CURSOR_KEYRING is missing or invalid'
root_cause: config_error
resolution_type: config_change
severity: high
tags:
  - attio
  - mcp
  - cloudflare-workers
  - oauth
  - claude
  - session-management
  - cursor-keyring
---

# Cloudflare Worker OAuth Session Topology, Deployment Target, and Connector Recovery

## Problem

The self-hosted `attio-mcp-server` Cloudflare Worker can fail for claude.ai connectors with HTTP 401 Unauthorized errors (which toggling disconnect/reconnect does not clear), deploy to the wrong Cloudflare account if Wrangler defaults are not checked, or fail `/mcp` with HTTP 503 if the shared pagination cursor keyring secret is missing.

## Symptoms

- claude.ai connector calls return HTTP 401 Unauthorized, and toggling disconnect/reconnect reuses the cached expired token.
- `/mcp` returns HTTP 503 with `Server misconfigured` when `CURSOR_KEYRING` is missing or invalid.
- `wrangler deploy` targets the wrong Cloudflare account (`Shape Labs Inc`) instead of the production owner account.

## What Didn't Work

- Toggling disconnect and reconnect in claude.ai reuses the cached session token instead of starting a new OAuth 2.1 handshake.
- The pre-v2.1 custom KV session store (`session:<token>` with manual TTL handling) has been superseded by `@cloudflare/workers-oauth-provider` and is no longer minted by the Worker.

## Solution

### 1. Current OAuth and Transport Architecture

Generic OAuth 2.1 endpoints (discovery, DCR, PKCE S256 token exchange, refresh, revocation, and bearer validation) are owned by `@cloudflare/workers-oauth-provider` in `examples/cloudflare-mcp-server/worker.ts`, and `/mcp` plus `/` route through the shared `createMcpHandler` (`examples/cloudflare-mcp-server/src/mcp-handler.ts`).

- **Layer 1 (claude.ai to Worker)**: OAuth 2.1 through Anthropic's MCP proxy (`https://mcp-proxy.anthropic.com/v1/mcp/...`). `OAuthProvider` issues 1-hour access tokens (`ACCESS_TOKEN_TTL_SECONDS = 3600`) paired with 30-day refresh tokens (`REFRESH_TOKEN_TTL_SECONDS = 30 * 24 * 60 * 60`).
- **Layer 2 (Worker to Attio API)**: Upstream Attio tokens are stored in encrypted provider `props` in Workers KV (`OAUTH_KV`, falling back to `TOKEN_STORE`). Refresh grants run through `tokenExchangeCallback` in `examples/cloudflare-mcp-server/worker.ts`.
- **Legacy KV Compatibility**: Pre-consolidation AES-256-GCM KV sessions (`token:session:<token>`, `token:token:<token>`, `token:<token>`) are read-only via `resolveLegacySessionToken` (`examples/cloudflare-mcp-server/src/legacy-session-compat.ts`) until `LEGACY_SESSION_COMPAT_UNTIL` (default `2027-06-30T00:00:00Z`). The Worker never mints or refreshes legacy sessions.

See `examples/cloudflare-mcp-server/README.md` for full endpoint, secret generation, and `CURSOR_KEYRING` rotation steps.

### 2. Connector Recovery in claude.ai

After deploying Worker OAuth or session fixes, **fully remove and re-add** the connector in claude.ai rather than toggling disconnect/reconnect. Removing and re-adding forces a fresh OAuth 2.1 authorization flow.

### 3. Production Deployment Target and Secrets

- **Cloudflare account**: Deploy `attio-mcp-server` to `Martin@kessler.io`'s Cloudflare account (`d3701c379b286c754fd4085d3f44ea8a`) using `~/.local/bin/wrangler-personal`, not `Shape Labs Inc`.
- **Gitignored config**: The real `examples/cloudflare-mcp-server/wrangler.toml` is gitignored and binds both `OAUTH_KV` and `TOKEN_STORE` to KV namespace `eab235e49cf842a78e0d12ffdde18f0b`.
- **Required secrets**: `ATTIO_CLIENT_ID`, `ATTIO_CLIENT_SECRET`, `WORKER_URL`, and `CURSOR_KEYRING` (required for cross-replica HTTP pagination; missing or invalid `CURSOR_KEYRING` returns HTTP `503` on `/mcp`, and `WORKER_URL` **must** be set as a secret — not only `[vars]` — so `resolveWorkerCursorKeyring(env.CURSOR_KEYRING, env.WORKER_URL)` stays valid across `wrangler secret put` updates). Keep `TOKEN_ENCRYPTION_KEY` set only while reading legacy `TOKEN_STORE` sessions before the cutoff.
- **Deploy workflow**:
  1. Build root package: `bun run build`
  2. Deploy from Worker directory: `cd examples/cloudflare-mcp-server && ~/.local/bin/wrangler-personal deploy`
  3. Verify `/health` reports `has_cursor_keyring: true`, `has_oauth_kv: true`, `has_client_id: true`, and `has_client_secret: true`.
- **Credentials and security**: OAuth credentials, MCP endpoint notes, and `CURSOR_KEYRING` live in the 1Password `Agents` vault (`Attio Cloudflare Worker OAuth (attio-mcp-server)` / `4lg2fdg6rx7zejce3jvmgdkghe` and `Attio Cloudflare Worker CURSOR_KEYRING (attio-mcp-server)` / `lj6m66cttxecgjlhld3q2dsbha`). Never commit secret values or tokens into repository files. Report security vulnerabilities via private GitHub Security Advisories per `SECURITY.md`.

## Why This Works

- Consolidating onto `@cloudflare/workers-oauth-provider` replaces brittle manual session TTL workarounds with standard 1-hour access tokens and 30-day refresh rotation while preserving a bounded read-only migration window for older KV sessions.
- Binding `CURSOR_KEYRING` as a deployment secret lets separate Worker replicas and restarts continue valid pagination cursors instead of failing across isolates.
- Explicitly verifying the Cloudflare account ID (`d3701c379b286c754fd4085d3f44ea8a`) prevents accidental deploys to the `Shape Labs Inc` account.

## Prevention

- Verify the active Cloudflare account ID (`d3701c379b286c754fd4085d3f44ea8a`) before running `wrangler deploy`.
- Check `/health` after every Worker deploy to confirm `has_cursor_keyring`, `has_oauth_kv`, `has_client_id`, and `has_client_secret` are all `true`.
- When diagnosing persistent 401 errors in claude.ai after a deploy, remove and re-add the connector before debugging Worker OAuth code.

## Related Issues

- `examples/cloudflare-mcp-server/README.md`
- `examples/cloudflare-mcp-server/worker.ts`
- `examples/cloudflare-mcp-server/src/legacy-session-compat.ts`
- `SECURITY.md`
