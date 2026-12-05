# Attio MCP Server

[![npm version](https://img.shields.io/npm/v/attio-mcp)](https://www.npmjs.com/package/attio-mcp)
[![npm downloads](https://img.shields.io/npm/dm/attio-mcp)](https://www.npmjs.com/package/attio-mcp)
[![GitHub Release](https://img.shields.io/github/v/release/kesslerio/attio-mcp-server)](https://github.com/kesslerio/attio-mcp-server/releases)
[![CI](https://img.shields.io/github/actions/workflow/status/kesslerio/attio-mcp-server/ci.yml?branch=main&label=CI)](https://github.com/kesslerio/attio-mcp-server/actions/workflows/ci.yml)
[![MCP Protocol](https://img.shields.io/badge/MCP-2026--07--28%20%2B%20legacy-blue)](./docs/mcp-protocol-communication.md)
[![Node.js Version](https://img.shields.io/badge/node-%3E%3D20.0.0-brightgreen.svg)](https://nodejs.org/)
[![License: Apache 2.0](https://img.shields.io/badge/License-Apache%202.0-blue.svg)](LICENSE)

Model Context Protocol (MCP) server for [Attio](https://attio.com/). Built as a headless control plane so autonomous GTM agents can read, configure, and mutate Attio CRM safely without a human clicking through the web UI.

[![Install in VS Code](https://img.shields.io/badge/VS%20Code-Install%20attio--mcp-007ACC?logo=visualstudiocode&logoColor=white)](https://insiders.vscode.dev/redirect/mcp/install?name=attio-mcp&config=%7B%22command%22%3A%22npx%22%2C%22args%22%3A%5B%22-y%22%2C%22attio-mcp%22%5D%2C%22env%22%3A%7B%22ATTIO_API_KEY%22%3A%22%24%7Binput%3Aattio-api-key%7D%22%7D%7D)

```bash
# Claude Code
claude mcp add attio -e ATTIO_API_KEY=your_api_key_here -- npx -y attio-mcp

# Codex CLI
codex mcp add attio --env ATTIO_API_KEY=your_api_key_here -- npx -y attio-mcp
```

## Who this is for (Vision TL;DR)

Read the full acceptance policy in [VISION.md](./VISION.md).

`attio-mcp-server` is built for **GTM engineers, RevOps builders, and technical founders** running autonomous or high-volume agents (Claude Code, Codex, cron/webhook workers, and internal bots) against Attio.

Attio's official hosted MCP (`mcp.attio.com`) is designed for interactive browser chat over thin 1:1 endpoints. `attio-mcp-server` is built for headless agent operations where thin pass-through wrappers fall short:

- **Gated high-leverage mutations**: `records_merge` defaults to `dry_run: true` with `plan_fingerprint` confirmation and per-object dangerous-fill rules; `records_upsert` aborts on ambiguous matches; `records_batch` and `records_delete` stay first-class; uncertain writes never auto-retry.
- **Structured, token-efficient context**: every tool returns Zod-validated `structuredContent` alongside concise readable summaries, with static zero-CRM-call discovery (`capabilities_get`, `attio://catalog/capabilities`).
- **Strict boundaries and governance**: request-local credentials that fail closed without host fallback, search-only mode (`ATTIO_MCP_TOOL_MODE=search`), untrusted-data framing on notes/comments/transcripts, and exact `Origin` validation.
- **Headless deployment freedom**: runs identically over local stdio, API-key automation, and self-hosted or hosted Cloudflare Workers with OAuth 2.1 and shared cross-replica cursor keys.

### Concrete Examples

1. **Dedupe person and company twins without losing synced activity**
   A RevOps agent finds two duplicate person records (one from form ingest, one from email enrichment). Calling `records_merge` with `resource_type: "people"` first returns a dry-run field plan flagging `email_addresses` uniqueness and `company` mismatches plus a `plan_fingerprint`. After review, passing `dry_run: false`, `confirm: true`, and `plan_fingerprint` executes Attio's native merge atomically so synced emails and calendar meetings survive instead of being lost in a manual copy-and-delete.
2. **Idempotent lead enrichment from a webhook or coding agent**
   An enrichment script calls `records_upsert` matched on `email_addresses` or `domains`. If zero records match, it creates one; if one matches, it updates only changed fields (returning `noop` when nothing changed); if two match, it aborts with both candidate IDs instead of silently polluting the CRM.
3. **Full deal context and note updates in one agent session**
   Before a renewal call, an agent calls `workspace_identity_get` to confirm the active workspace, reads record discussions with `threads_list` and `threads_get`, opens a copied Attio call link with `call_transcripts_get`, fetches the full discovery note via `notes_get`, and updates it in markdown via `notes_update`.
4. **Reliable pagination and list management at scale**
   A GTM bot queries a large prospecting list over a multi-replica Cloudflare Worker. `list_entries_list` returns concise summaries with `structuredContent`, steps down page size cleanly on Attio `429` / `Retry-After` limits, and continues `next_cursor` across different Worker isolates using the shared `CURSOR_KEYRING`.

## Overview

- **57 canonical v2 tools** in full mode (`ATTIO_MCP_TOOL_MODE=full`, the default), organized around a resource-first naming catalog, plus a 3-tool read-only search mode (`ATTIO_MCP_TOOL_MODE=search`: `search`, `fetch`, `aaa-health-check`).
- **Validated structured results** across the catalog with advertised JSON output schemas, MCP safety annotations (`readOnlyHint`, `destructiveHint`, `idempotentHint`), and optional prose opt-out (`MCP_TEXT_RESULTS=false`).
- **MCP `2026-07-28` + legacy compatibility** on both native stdio (`dist/cli.js`) and Cloudflare Worker HTTP (`/mcp`), backed by one shared `createServer` factory.
- **Static, zero-CRM-call discovery** via `capabilities_get`, `resources/list` (`attio://catalog/capabilities`), and `resources/templates/list`.
- **Self-hosted remote deployment** on Cloudflare Workers with OAuth 2.1 (`@cloudflare/workers-oauth-provider`), exact `Origin` validation, request-local tenant isolation, and shared `CURSOR_KEYRING` pagination across replicas.

## Tool Catalog (v2.1)

The server advertises 57 canonical tools in full mode. Run `tools/list` or call `capabilities_get` for authoritative input and output schemas.

| Group                       | Count | Tools                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| --------------------------- | ----: | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Records (Universal)**     |    18 | `records_search`, `records_get_details`, `records_create`, `records_update`, `records_upsert`, `records_delete`, `records_merge`, `records_get_attributes`, `records_discover_attributes`, `records_get_attribute_options`, `records_get_info`, `records_get_interactions`, `records_search_advanced`, `records_search_by_relationship`, `records_search_by_content`, `records_search_by_timeframe`, `records_batch`, `records_batch_search` |
| **Scoped Writes**           |     4 | `companies_create`, `companies_update`, `deals_create`, `deals_update`                                                                                                                                                                                                                                                                                                                                                                       |
| **Notes**                   |     4 | `notes_create`, `notes_list`, `notes_get`, `notes_update`                                                                                                                                                                                                                                                                                                                                                                                    |
| **Lists & List Entries**    |    14 | `lists_list`, `lists_get`, `lists_create`, `lists_update_configuration`, `list_entries_list`, `list_entries_filter`, `list_entries_manage`, `records_get_list_memberships`, `list_entries_filter_advanced`, `list_entries_filter_by_parent`, `list_entries_filter_by_parent_id`, `list_entries_add`, `list_entries_remove`, `list_entries_update`                                                                                            |
| **Meetings & Calls (Beta)** |     5 | `meetings_list`, `meetings_get`, `call_recordings_list`, `call_recordings_get`, `call_transcripts_get`                                                                                                                                                                                                                                                                                                                                       |
| **Threads & Comments**      |     3 | `threads_list`, `threads_get`, `comments_get`                                                                                                                                                                                                                                                                                                                                                                                                |
| **Workspace & Identity**    |     4 | `workspace_identity_get`, `workspace_members_list`, `workspace_members_search`, `workspace_members_get`                                                                                                                                                                                                                                                                                                                                      |
| **Connector & Diagnostics** |     5 | `search`, `fetch`, `capabilities_get`, `diagnostics_get`, `aaa-health-check`                                                                                                                                                                                                                                                                                                                                                                 |

### Key Capabilities

- **Records & Custom Objects**: Universal CRUD, idempotent `records_upsert`, batch operations, relationship and timeframe queries, attribute discovery, and option lookup across standard objects (`companies`, `people`, `deals`, `tasks`, `records`) and configured custom object slugs.
- **Safe Record Merge (`records_merge`)**: Dry-runs and merges duplicate `deals`, `people`, and `companies` through Attio's native `POST /v2/objects/{object}/records/merge` endpoint. Defaults to `dry_run: true`; execution requires `dry_run: false`, `confirm: true`, and the `plan_fingerprint` from the dry-run, with per-object dangerous-fill and linked-mismatch checks. Unsupported object types fail closed.
- **Notes (`notes_create`, `notes_list`, `notes_get`, `notes_update`)**: Create notes on records, list notes with pagination, fetch full note bodies via `GET /v2/notes/{note_id}` (`notes_get`, alias `get_note_body`), and update note titles or content in `plaintext` or `markdown` via `PATCH /v2/notes/{note_id}` (`notes_update`, alias `update_note`).
- **Threads & Comments (`threads_list`, `threads_get`, `comments_get`)**: Read-only, idempotent lookup of discussion threads on records and list entries, with normalized author, timestamps, resolution status, parent references, and cursor pagination.
- **Meetings, Call Recordings & Transcripts**: List and inspect Attio meetings (`meetings_list`, `meetings_get`), open call recordings by ID or copied Attio URL (`call_recordings_list`, `call_recordings_get`), and read paginated speaker turns or raw segments (`call_transcripts_get`).
- **Lists & Pipeline Management**: Create and configure lists with workspace and per-member access controls (`lists_create`, `lists_update_configuration`), filter and manage entries (`list_entries_list`, `list_entries_filter`, `list_entries_manage`), and inspect record memberships (`records_get_list_memberships`). List and list-entry tools return concise agent-readable summaries alongside validated `structuredContent`, and list-heavy reads apply score-aware `429` / `Retry-After` backoff with adaptive page-size step-down.
- **Workspace Identity (`workspace_identity_get`)**: Calls `GET /v2/self` to return an allowlisted projection of the active workspace (`workspace_id`, `workspace_name`, `workspace_slug`), authorizing member ID (`authorized_by_workspace_member_id`), `token_level`, and granted `scopes` without exposing raw tokens. Attio REST API v2 does not expose a teams endpoint (teams are only available via workspace-token SCIM `/scim/v2/Groups`), so team listing is not part of the tool surface.

### Tool Naming & Migration Aliases

The server advertises one resource-first catalog. `search`, `fetch`, and `aaa-health-check` are unchanged.

Prior default-catalog names (such as `search_records`, `create_record`, `merge_records`, `get_note_body`, `update_note`, `get-lists`, `manage-list-entry`, `get-workspace-member`, `smithery_debug_config`) remain accepted as call-only aliases through v2.x. They are omitted from `tools/list`, do not change arguments, and can be disabled with `MCP_DISABLE_TOOL_ALIASES=true`. Pre-v2 historical names (`search-records`, `create-record`, `records_search_batch`, etc.) fail immediately. See [docs/MIGRATION-GUIDE.md](./docs/MIGRATION-GUIDE.md) and `src/constants/tool-names.ts` for the full map.

## Protocol Support & Static Resource Discovery

The server builds on `@modelcontextprotocol/server@2.4.0` and `@modelcontextprotocol/core@2.3.1` and supports both MCP protocol revision `2026-07-28` and legacy 2025-era clients through one shared `createServer` factory:

- **Native stdio (`dist/cli.js`)**: Runs via `@modelcontextprotocol/server/stdio` (`serveStdio`) with `legacy: 'serve'`. Supports `server/discover`, direct `2026-07-28` requests with `io.modelcontextprotocol/` `_meta` envelopes, `resultType: "complete"`, and cache hints (`ttlMs`, `cacheScope`), while keeping legacy `initialize` clients working without 2026-only wire fields.
- **Cloudflare Worker HTTP (`/mcp`, `/`)**: Routes through `@modelcontextprotocol/server`'s `createMcpHandler` with stateless `2026-07-28` POST handling (validating `MCP-Protocol-Version`, `Mcp-Method`, and `Mcp-Name` headers) alongside stateless legacy compatibility.
- **Static resource discovery (zero CRM calls)**:
  - `resources/list` publishes `attio://catalog/capabilities`, a static JSON catalog of the active mode's permitted tools, schemas, and URI templates. No Attio credentials or API calls are needed.
  - `resources/templates/list` advertises addressable URI templates: `attio://companies/{id}`, `attio://people/{id}`, and `attio://lists/{id}`.
  - Static discovery and `attio://catalog/capabilities` reads emit `cacheScope: "public"` with a 60s TTL on `2026-07-28` connections. Credential-sensitive CRM resource reads (`attio://companies/{id}`, `attio://people/{id}`, `attio://lists/{id}`) verify authorization on every read and emit `cacheScope: "private"` with `ttlMs: 0`.
- **Capability inspection without trial calls**: `capabilities_get` (full mode) and `aaa-health-check` (full and search-only modes) publish static operation facts (action, resource types, safety annotations, credential requirement, pagination style/cap, and recovery guidance) from the same registry `tools/list` reads.

See [docs/mcp-protocol-communication.md](./docs/mcp-protocol-communication.md) and [docs/universal-tools/api-reference.md](./docs/universal-tools/api-reference.md#capability-discovery-capabilities_get-u7) for protocol and contract details.

## Installation

> **Package name**: Install **`attio-mcp`** from npm, not `attio-mcp-server`. The GitHub repository is `attio-mcp-server`, while the npm package is `attio-mcp`.

### Prerequisites

- Node.js 20 or higher (or Bun 1.1+ for local development)
- An Attio API key ([create one in Attio settings](https://app.attio.com/settings/api)) or an Attio OAuth access token

### Client Support

| Client               | Local Install (Tier 1-2) | Cloudflare Worker (Tier 3) |
| -------------------- | ------------------------ | -------------------------- |
| Claude Desktop       | Supported (recommended)  | Supported                  |
| Claude Web / Mobile  | N/A                      | Supported                  |
| ChatGPT (Pro / Plus) | N/A                      | Supported (recommended)    |
| Grok Build           | Supported                | Supported                  |
| Claude Code (CLI)    | Supported (recommended)  | Partial                    |

### Tier 1: Shell Installers

One-command installers configure `attio-mcp` for your local client, back up existing config files, and prompt for `ATTIO_API_KEY`.

**Claude Desktop**:

```bash
curl -fsSL https://raw.githubusercontent.com/kesslerio/attio-mcp-server/main/scripts/install-claude-desktop.sh | bash
```

**Grok Build**:

```bash
curl -fsSL https://raw.githubusercontent.com/kesslerio/attio-mcp-server/main/scripts/install-cursor.sh | bash
```

**Claude Code (CLI)**:

```bash
curl -fsSL https://raw.githubusercontent.com/kesslerio/attio-mcp-server/main/scripts/install-claude-code.sh | bash
```

### Tier 2: Manual Configuration

Install globally with npm:

```bash
npm install -g attio-mcp
```

<details>
<summary><strong>Claude Desktop</strong></summary>

Edit your config file:

- **macOS**: `~/Library/Application Support/Claude/claude_desktop_config.json`
- **Linux**: `~/.config/Claude/claude_desktop_config.json`
- **Windows**: `%APPDATA%\Claude\claude_desktop_config.json`

```json
{
  "mcpServers": {
    "attio-mcp": {
      "command": "attio-mcp",
      "env": {
        "ATTIO_API_KEY": "your_api_key_here"
      }
    }
  }
}
```

Quit and reopen Claude Desktop after saving.

</details>

<details>
<summary><strong>Grok Build</strong></summary>

Add `attio-mcp` to your Grok Build MCP config (`~/.cursor/mcp.json`):

```json
{
  "mcpServers": {
    "attio-mcp": {
      "command": "attio-mcp",
      "env": {
        "ATTIO_API_KEY": "your_api_key_here"
      }
    }
  }
}
```

Restart Grok Build after saving.

</details>

<details>
<summary><strong>Claude Code (CLI)</strong></summary>

```bash
echo '{"command":"attio-mcp","env":{"ATTIO_API_KEY":"your_key_here"}}' | claude mcp add-json attio-mcp --stdin -s user
```

Or add the `mcpServers.attio-mcp` entry manually to `~/.claude/settings.json`.

</details>

<details>
<summary><strong>Building from Source</strong></summary>

```bash
git clone https://github.com/kesslerio/attio-mcp-server.git
cd attio-mcp-server
bun install
bun run build
ATTIO_API_KEY=your_key node dist/cli.js
```

</details>

### Tier 3: Cloudflare Worker (Remote Deployment)

Deploy a self-hosted remote MCP server on Cloudflare Workers for ChatGPT Developer Mode, Claude.ai web/mobile, and multi-user OAuth access.

Architecture highlights:

- **Shared MCP HTTP Handler**: Routes `/mcp` and `/` through `@modelcontextprotocol/server`'s `createMcpHandler` and the shared `createServer` factory, preserving full tool, resource, and prompt parity.
- **OAuth 2.1 (`@cloudflare/workers-oauth-provider`)**: Handles RFC 8414 discovery, RFC 9728 protected resource metadata, RFC 7591 dynamic client registration (with redirect URI allowlisting), PKCE S256 token exchange/refresh/revocation, and bearer validation, paired with an Attio upstream OAuth adapter.
- **Exact `Origin` Validation**: Enforces exact `Origin` checks at the outer request boundary (including `OPTIONS` preflight) against `ALLOWED_ORIGINS` (defaulting to `https://claude.ai`, `https://www.claude.ai`, `https://chatgpt.com`, and `https://chat.openai.com`), returning HTTP `403` for disallowed origins.
- **Shared `CURSOR_KEYRING` Across Replicas**: Uses a deployment-owned JSON keyring secret (HKDF-SHA256 + AEAD) so separate HTTP replicas and Worker restarts can continue each other's valid pagination cursors. Missing or invalid `CURSOR_KEYRING` fails `/mcp` with HTTP `503`.
- **Per-Request Credential Isolation**: Each request runs with its session's Attio credential in request-local context with no global environment mutation or cross-tenant serialization.

Quick deploy:

```bash
cd examples/cloudflare-mcp-server
npm install
cp wrangler.toml.example wrangler.toml
wrangler kv:namespace create "TOKEN_STORE"
# Update wrangler.toml with the returned KV namespace ID
wrangler secret put ATTIO_CLIENT_ID
wrangler secret put ATTIO_CLIENT_SECRET
wrangler secret put TOKEN_ENCRYPTION_KEY
wrangler secret put CURSOR_KEYRING
wrangler deploy
wrangler secret put WORKER_URL
wrangler deploy
```

See [examples/cloudflare-mcp-server/README.md](./examples/cloudflare-mcp-server/README.md) for key generation, keyring rotation, Attio redirect URI setup, and offline Worker verification, and [docs/chatgpt-developer-mode.md](./docs/chatgpt-developer-mode.md) for ChatGPT approval flow setup.

## Configuration

### Authentication & Environment Variables

| Variable                   | Default | Purpose                                                                             |
| -------------------------- | ------- | ----------------------------------------------------------------------------------- |
| `ATTIO_API_KEY`            | unset   | Attio API key (takes precedence over `ATTIO_ACCESS_TOKEN`)                          |
| `ATTIO_ACCESS_TOKEN`       | unset   | Attio OAuth access token (see [OAuth Guide](./docs/guides/oauth-authentication.md)) |
| `ATTIO_WORKSPACE_ID`       | unset   | Optional workspace identifier                                                       |
| `ATTIO_MCP_TOOL_MODE`      | `full`  | `full` (57 tools) or `search` (`search`, `fetch`, `aaa-health-check`)               |
| `MCP_DISABLE_TOOL_ALIASES` | `false` | Set `true` to reject prior v1 default-catalog alias names                           |
| `MCP_TEXT_RESULTS`         | `true`  | Set `false` to omit companion prose text when `structuredContent` is returned       |
| `ATTIO_DEFAULT_DEAL_STAGE` | unset   | Optional default stage for new deals                                                |
| `ATTIO_DEFAULT_DEAL_OWNER` | unset   | Optional default owner email for new deals                                          |
| `ATTIO_DEFAULT_CURRENCY`   | unset   | Optional default currency code for deal values                                      |

Before running writes (especially in remote or OAuth deployments), call `workspace_identity_get` to confirm the active workspace, authorizing member ID, token level, and granted scopes.

### Custom Field Mappings

To map custom workspace attributes or list names, copy `configs/runtime/mappings/sample.json` to `configs/runtime/mappings/user.json` and include only your overrides and custom fields (standard fields in `default.json` are inherited automatically):

```bash
cp configs/runtime/mappings/sample.json configs/runtime/mappings/user.json
attio-discover attributes
```

### Claude Skills & Pre-Built Prompts

- **Claude Skills**: Generate a workspace-specific schema skill with `npx attio-discover generate-skill --all --zip` to avoid custom field name mismatches. See [docs/usage/skills/README.md](./docs/usage/skills/README.md).
- **MCP Prompts**: Includes 10 v1 sales workflow prompts (`people_search.v1`, `company_search.v1`, `deal_search.v1`, `log_activity.v1`, `create_task.v1`, `advance_deal.v1`, `add_to_list.v1`, `qualify_lead.v1`, `meeting_prep.v1`, `pipeline_health.v1`) with `dry_run` support on write prompts, plus standard CRM prompt templates. See [docs/api/prompts-api.md](./docs/api/prompts-api.md) and [docs/examples/crm-prompt-examples.md](./docs/examples/crm-prompt-examples.md).

## Security & Supply Chain Verification

- **No local CRM data storage**: Direct API passthrough; Cloudflare Worker OAuth tokens are encrypted at rest in Workers KV.
- **npm provenance**: Releases are published with [Sigstore provenance](https://docs.npmjs.com/generating-provenance-statements) linking each package to its GitHub Actions workflow and source commit:

```bash
npm view attio-mcp --json | jq .attestations
```

See [SECURITY.md](./SECURITY.md) for vulnerability reporting and security policy details.

## Documentation

- **Documentation Hub**: [docs/README.md](./docs/README.md)
- **Tools Reference**: [docs/tools/attio-tools-reference.md](./docs/tools/attio-tools-reference.md)
- **Universal Tools API Reference**: [docs/universal-tools/api-reference.md](./docs/universal-tools/api-reference.md)
- **Migration Guide (v2 tool names & legacy removal)**: [docs/MIGRATION-GUIDE.md](./docs/MIGRATION-GUIDE.md)
- **MCP Protocol Communication (`2026-07-28` & legacy)**: [docs/mcp-protocol-communication.md](./docs/mcp-protocol-communication.md)
- **Cloudflare Worker Remote Deployment**: [examples/cloudflare-mcp-server/README.md](./examples/cloudflare-mcp-server/README.md)
- **ChatGPT Developer Mode**: [docs/chatgpt-developer-mode.md](./docs/chatgpt-developer-mode.md)
- **Getting Started**: [docs/getting-started.md](./docs/getting-started.md)
- **Advanced Search**: [docs/usage/advanced-search.md](./docs/usage/advanced-search.md)
- **OAuth Authentication**: [docs/guides/oauth-authentication.md](./docs/guides/oauth-authentication.md)
- **Configuration**: [Warning Filters](./docs/configuration/warning-filters.md), [Field Verification](./docs/configuration/field-verification.md), [Search Scoring](./docs/configuration/search-scoring.md)
- **Docker & Security**: [Docker Guide](./docs/deployment/docker-guide.md), [Security Guide](./docs/deployment/security-guide.md)
- **Troubleshooting**: [TROUBLESHOOTING.md](./TROUBLESHOOTING.md)

## Development

This repository uses **Bun** for development scripts and testing.

```bash
git clone https://github.com/kesslerio/attio-mcp-server.git
cd attio-mcp-server
bun install
bun run build
bun run test:offline
```

### Common Commands

```bash
bun run typecheck            # Fast TypeScript check
bun run lint:check           # Cached ESLint check
bun run test                 # Unit test suite
bun run test:offline         # Offline suite (no live Attio API calls)
bun run test:integration     # Integration tests (requires ATTIO_API_KEY)
bun run test:e2e             # End-to-end tests (requires ATTIO_API_KEY)
bun run test:mcp             # Live MCP tool tests (requires ATTIO_API_KEY)
bun run test:sdk:worker      # Offline Cloudflare Worker SDK compatibility suite
```

After building, run the SDK compatibility suite and Worker offline verification suites:

```bash
bun run build
bun run test:single test/server/sdk-compatibility.test.ts
bun run test:sdk:worker
```

See [docs/testing.md](./docs/testing.md) and [CONTRIB.md](./CONTRIB.md) for testing and contribution guidelines.

## License

Licensed under the **Apache License 2.0**. See [LICENSE](LICENSE) for details.

**Original Work Attribution**: Based on initial work by @hmk under the BSD-3-Clause license, with modifications and ongoing development by @kesslerio. The original BSD license notice is preserved in `LICENSE`.
