# Attio MCP Server

[![npm version](https://img.shields.io/npm/v/attio-mcp)](https://www.npmjs.com/package/attio-mcp)
[![npm downloads](https://img.shields.io/npm/dm/attio-mcp)](https://www.npmjs.com/package/attio-mcp)
[![GitHub Release](https://img.shields.io/github/v/release/kesslerio/attio-mcp-server)](https://github.com/kesslerio/attio-mcp-server/releases)
[![CI](https://img.shields.io/github/actions/workflow/status/kesslerio/attio-mcp-server/smart-ci.yml?branch=main&label=CI)](https://github.com/kesslerio/attio-mcp-server/actions/workflows/smart-ci.yml)
[![MCP Protocol](https://img.shields.io/badge/MCP-2026--07--28%20%2B%20legacy-blue)](./docs/mcp-protocol-communication.md)
[![Glama MCP Server](https://glama.ai/mcp/servers/kesslerio/attio-mcp-server/badges/score.svg)](https://glama.ai/mcp/servers/kesslerio/attio-mcp-server)
[![mcpindex](https://mcpindex.ai/api/v1/badge/io-github-kesslerio-attio-mcp-server)](https://mcpindex.ai/server/io-github-kesslerio-attio-mcp-server)
[![Node.js Version](https://img.shields.io/badge/node-%3E%3D20.0.0-brightgreen.svg)](https://nodejs.org/)
[![License: Apache 2.0](https://img.shields.io/badge/License-Apache%202.0-blue.svg)](LICENSE)

![attio-mcp connects MCP clients to Attio CRM over local stdio or self-hosted Cloudflare Workers](./docs/assets/hero-banner.png)

Model Context Protocol (MCP) server for [Attio](https://attio.com/). It lets AI agents and scripts read, update, and manage Attio CRM directly without anyone clicking through the web UI.

[![Install in VS Code](https://img.shields.io/badge/VS%20Code-Install%20attio--mcp-007ACC?logo=visualstudiocode&logoColor=white)](https://insiders.vscode.dev/redirect/mcp/install?name=attio-mcp&config=%7B%22command%22%3A%22npx%22%2C%22args%22%3A%5B%22-y%22%2C%22attio-mcp%22%5D%2C%22env%22%3A%7B%22ATTIO_API_KEY%22%3A%22%24%7Binput%3Aattio-api-key%7D%22%7D%7D)

```bash
# Claude Code
claude mcp add attio -e ATTIO_API_KEY=your_api_key_here -- npx -y attio-mcp

# Codex CLI
codex mcp add attio --env ATTIO_API_KEY=your_api_key_here -- npx -y attio-mcp
```

## Who this is for

See [VISION.md](./VISION.md) for the full scope and acceptance policy.

`attio-mcp-server` is built for GTM engineers, RevOps builders, and technical founders running autonomous or high-volume agents (Claude Code, Codex, cron or webhook workers, and internal bots) against Attio.

Attio's official hosted MCP (`mcp.attio.com`, [tool catalog](https://docs.attio.com/mcp/overview)) is built for interactive browser chat. `attio-mcp` is built for local, self-hosted, and automated agent workflows. Verified against Attio's published MCP docs on `2026-12-05`:

| Capability                                      | Official Attio MCP          | `attio-mcp`                                                                                                                                                                                                                     |
| ----------------------------------------------- | --------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Hosted by Attio (browser OAuth)                 | Yes                         | No (self-hosted Cloudflare Worker)                                                                                                                                                                                              |
| Local stdio & API-key automation                | No                          | Yes                                                                                                                                                                                                                             |
| Records, notes, tasks & list create/read/update | Yes                         | Yes                                                                                                                                                                                                                             |
| Dry-run merge preview & `plan_fingerprint` gate | No (direct `merge-records`) | Yes (`deals`, `people`, `companies`, and custom objects)                                                                                                                                                                        |
| Batch writes, rollbacks & ambiguity-safe upsert | No batch writes             | Yes (`records_batch`, `records_batch_rollback`, `records_upsert`)                                                                                                                                                               |
| Record, note & list-entry deletes               | Tasks only                  | Yes (`records_delete`, `list_entries_remove`)                                                                                                                                                                                   |
| Meetings, call recordings & transcripts         | Yes                         | Yes (read & write: `meetings_*`, `call_recordings_*`, `call_transcripts_get`)                                                                                                                                                   |
| Threads & comments                              | Read & write                | Read & write (`threads_list/get`, `comments_get/create/delete`)                                                                                                                                                                 |
| Activities, saved views, files & Particle SQL   | Yes                         | Yes (`activities_*`, `activity_records_*`, `views_*`, `files_*`, `sql_query`)                                                                                                                                                   |
| Aggregate reporting (all plans)                 | `run-basic-report`          | Yes (`reports_run` with `count`/`sum`/`avg`/`min`/`max`, `group_by`, UTC date buckets)                                                                                                                                          |
| Note & call-transcript content search           | Private semantic APIs       | Yes (`notes_search_content`, `transcripts_search` — BM25 + opt-in RRF semantic rerank via Ollama/OpenAI/Workers AI)                                                                                                             |
| Webhooks CRUD & schema/attribute writes         | No                          | Yes (`webhooks_*`, `attributes_*`, `attribute_options_*`, `attribute_statuses_*`)                                                                                                                                               |
| Email metadata & full email bodies              | Yes (private Attio APIs)    | Metadata via REST v2 (`emails_list_metadata`) + opt-in mailbox bridge (`emails_search_bodies`, `emails_get_body`)                                                                                                               |
| MCP `2026-07-28` interactive UI & guardrails    | OAuth scopes + annotations  | Attio-styled MCP Apps (`ui://`), Elicitation, Progress, Completions, CIMD OAuth, `MCP_READ_ONLY_MODE`, `MCP_DISABLE_DELETES`, `MCP_PROTECTED_FIELDS`                                                                            |

- Confirmation-checked writes: `records_merge` defaults to `dry_run: true` with `plan_fingerprint` confirmation and per-object safety rules; `records_upsert` stops on ambiguous matches; `records_batch` and `records_delete` run directly; uncertain writes never auto-retry.
- Structured output and offline discovery: every tool returns Zod-validated `structuredContent` alongside a short readable summary, JSON output schemas, MCP safety annotations (`readOnlyHint`, `destructiveHint`, `idempotentHint`), and an optional text opt-out (`MCP_TEXT_RESULTS=false`). Clients can inspect available tools without calling Attio.
- Tenant and mode isolation: each request uses its own credentials with no host fallback, `MCP_TOOLSETS` defaults to the lean 28-tool `core` surface (~5.7K LLM prompt tokens; opt into `meetings`, `comms`, `admin`, `power`, `diagnostics`, or `all`, bounded by `MCP_ALLOWED_TOOLSETS` on Cloudflare Workers — see [v2→v3 migration guide](./docs/migration/v2-to-v3.md)), `ATTIO_MCP_TOOL_MODE=search` pins the 3-tool OpenAI connector preset (`search`, `fetch`, `aaa-health-check`), notes/comments/transcripts are marked as untrusted data, and HTTP requests enforce exact `Origin` checks.
- Same server locally and remotely: runs over local stdio (`dist/cli.js`), API-key scripts, or self-hosted Cloudflare Workers (`/mcp`) with OAuth 2.1 and shared pagination cursors across replicas.

### Example workflows

1. Dedupe duplicate people or companies without losing synced activity.
   A RevOps agent finds two duplicate person records (one from a form, one from email enrichment). Calling `records_merge` with `resource_type: "people"` returns a dry-run field plan flagging `email_addresses` uniqueness and `company` mismatches, plus `plan.fingerprint`. After review, passing `dry_run: false`, `confirm: true`, `override_linked_mismatch: true` (when a linked company differs), and `plan_fingerprint` runs Attio's native merge so synced emails and calendar meetings survive.
2. Idempotent lead enrichment from a webhook or coding agent.
   An enrichment worker calls `records_upsert` matched on `email_addresses` or `domains`:

   | Match result              | Outcome   | Behavior                                           |
   | ------------------------- | --------- | -------------------------------------------------- |
   | 0 matches                 | `created` | Creates a new record (when creation is allowed)    |
   | 1 match, fields changed   | `updated` | Patches only changed fields                        |
   | 1 match, fields identical | `noop`    | Skips the write (0 mutations on sequential replay) |
   | 2+ matches                | `error`   | Stops without writing and returns candidate IDs    |

3. Deal prep and note updates in one session.
   Before a renewal call, an agent calls `workspace_identity_get` to confirm the active workspace, reads record discussions with `threads_list` and `threads_get`, opens a copied Attio call link with `call_transcripts_get`, fetches the full discovery note with `notes_get`, and updates it in markdown with `notes_update`.
4. Paginating large lists on Cloudflare Workers.
   A GTM bot queries a large prospecting list through a Worker. `list_entries_list` returns concise summaries with `structuredContent`, steps down page size on Attio `429` / `Retry-After` limits, and continues `next_cursor` across Worker isolates using the shared `CURSOR_KEYRING`.

## Architecture

Local stdio (`dist/cli.js`) and Cloudflare Worker HTTP (`/mcp`) share one `createServer` factory backed by the Attio REST API v2.

```mermaid
flowchart TD
    subgraph Local["Local (stdio)"]
        LC["Claude Code, Codex,<br/>Grok Build, Claude Desktop"] --> STDIO["dist/cli.js<br/>serveStdio"]
    end

    subgraph Remote["Remote (Cloudflare Worker /mcp)"]
        RC["Claude Web / Mobile,<br/>ChatGPT"] --> ORIG["Origin check"] --> OAUTH["@cloudflare/workers-oauth-provider"] --> CK["CURSOR_KEYRING"]
    end

    STDIO --> CORE["Shared createServer factory<br/>MCP 2026-07-28 + legacy<br/>Static zero-CRM discovery<br/>Request-local credentials<br/>Zod-validated structuredContent"]
    CK --> CORE
    CORE --> ATTIO[("Attio REST API v2")]
```

## Tool catalog (v2.5)

Full mode (`ATTIO_MCP_TOOL_MODE=full`, default) exposes 107 tools grouped by resource. Search mode (`ATTIO_MCP_TOOL_MODE=search`) exposes 3 read-only tools (`search`, `fetch`, `aaa-health-check`). Every tool publishes MCP safety annotations (`readOnlyHint`, `destructiveHint`, `idempotentHint`, and `openWorldHint` — `false` on credential-free static tools, `true` on Attio API tools). Setting `MCP_READ_ONLY_MODE=true` filters discovery and dispatch to read-only tools only, `MCP_DISABLE_DELETES=true` hides and blocks all destructive delete operations (including `records_delete` for companies/people/deals/tasks/custom objects, `list_entries_remove`, `comments_delete`, `views_delete`, `meetings_delete`, `call_recordings_delete`, plus delete actions inside `records_batch` and `list_entries_manage`), and `MCP_PROTECTED_FIELDS` blocks mutations to protected field slugs before any upstream request. Run `tools/list` or call `capabilities_get` for exact input and output schemas.

| Group                   | Count | Tools                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| ----------------------- | ----: | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Records (Universal)     |    19 | `records_search`, `records_get_details`, `records_create`, `records_update`, `records_upsert`, `records_delete`, `records_merge`, `records_get_attributes`, `records_discover_attributes`, `records_get_attribute_options`, `records_get_info`, `records_get_interactions`, `records_search_advanced`, `records_search_by_relationship`, `records_search_by_content`, `records_search_by_timeframe`, `records_batch`, `records_batch_rollback`, `records_batch_search` |
| Objects & Fuzzy Search  |     3 | `objects_list`, `objects_get`, `records_fuzzy_search`                                                                                                                                                                                                                                                                                                                                                                                                                  |
| Compound Briefings      |     3 | `account_brief`, `deal_brief`, `person_brief`                                                                                                                                                                                                                                                                                                                                                                                                                          |
| Activities (Beta)       |     7 | `activities_list`, `activities_get_attributes`, `activity_records_list`, `activity_records_get`, `activity_records_create`, `activity_records_update`, `activity_records_upsert`                                                                                                                                                                                                                                                                                       |
| Saved Views (Beta)      |     5 | `views_list`, `views_get`, `views_create`, `views_update`, `views_delete`                                                                                                                                                                                                                                                                                                                                                                                              |
| Emails & Files          |     6 | `emails_list_metadata`, `emails_search_bodies`, `emails_get_body`, `files_list`, `files_get`, `files_get_download`                                                                                                                                                                                                                                                                                                                                                     |
| Analytics, Search & Calls |     9 | `sql_query`, `reports_run`, `notes_search_content`, `transcripts_search`, `meetings_create`, `meetings_update`, `meetings_delete`, `call_recordings_create`, `call_recordings_delete`                                                                                                                                                                                                                                                                                   |
| Webhooks                  |     5 | `webhooks_list`, `webhooks_get`, `webhooks_create`, `webhooks_update`, `webhooks_delete`                                                                                                                                                                                                                                                                                                                                                                                 |
| Schema Writes             |     6 | `attributes_create`, `attributes_update`, `attribute_options_create`, `attribute_options_update`, `attribute_statuses_create`, `attribute_statuses_update`                                                                                                                                                                                                                                                                                                               |
| Scoped Writes           |     4 | `companies_create`, `companies_update`, `deals_create`, `deals_update`                                                                                                                                                                                                                                                                                                                                                                       |
| Notes                   |     4 | `notes_create`, `notes_list`, `notes_get`, `notes_update`                                                                                                                                                                                                                                                                                                                                                                                    |
| Lists & List Entries    |    17 | `lists_list`, `lists_get`, `lists_get_attributes`, `lists_create`, `lists_update_configuration`, `list_entries_list`, `list_entries_get`, `list_entries_upsert`, `list_entries_filter`, `list_entries_manage`, `records_get_list_memberships`, `list_entries_filter_advanced`, `list_entries_filter_by_parent`, `list_entries_filter_by_parent_id`, `list_entries_add`, `list_entries_remove`, `list_entries_update`                      |
| Meetings & Calls (Beta) |     5 | `meetings_list`, `meetings_get`, `call_recordings_list`, `call_recordings_get`, `call_transcripts_get`                                                                                                                                                                                                                                                                                                                                       |
| Threads & Comments      |     5 | `threads_list`, `threads_get`, `comments_get`, `comments_create`, `comments_delete`                                                                                                                                                                                                                                                                                                                                                          |
| Workspace & Identity    |     4 | `workspace_identity_get`, `workspace_members_list`, `workspace_members_search`, `workspace_members_get`                                                                                                                                                                                                                                                                                                                                      |
| Connector & Diagnostics |     5 | `search`, `fetch`, `capabilities_get`, `diagnostics_get`, `aaa-health-check`                                                                                                                                                                                                                                                                                                                                                                 |

### Capabilities

- Records and custom objects: CRUD, idempotent `records_upsert`, batch operations, relationship and timeframe queries, attribute discovery, and option lookup across standard objects (`companies`, `people`, `deals`, `tasks`, `records`) and configured custom object slugs.
- Safe record merge (`records_merge`): merges duplicate `deals`, `people`, `companies`, and custom workspace objects through Attio's native `POST /v2/objects/{object}/records/merge` endpoint. Defaults to `dry_run: true`; applying the merge requires `dry_run: false`, `confirm: true`, and the `plan_fingerprint` from the dry run, after checking per-object dangerous-fill and linked-mismatch rules (or via native MCP Elicitation confirmation on supporting clients).
- Notes (`notes_create`, `notes_list`, `notes_get`, `notes_update`, `notes_search_content`): create notes on records, list workspace-wide or per-record, read full bodies, update/append/prepend in `plaintext` or `markdown`, and search across note bodies with BM25 + opt-in RRF semantic rerank.
- Threads and comments (`threads_list`, `threads_get`, `comments_get`, `comments_create`, `comments_delete`): read and reply to discussion threads on records and list entries, with normalized authors, timestamps, resolution status, parent links, and cursor pagination.
- Meetings, call recordings, and transcripts (`meetings_*`, `call_recordings_*`, `call_transcripts_get`, `transcripts_search`): list, create, update, and delete meetings/recordings, inspect transcripts by ID or copied Attio URL, and search across call transcripts with speaker + timestamp attribution and opt-in RRF semantic rerank.
- Analytics, Webhooks & Schema Writes (`reports_run`, `sql_query`, `webhooks_*`, `attributes_*`, `attribute_options_*`, `attribute_statuses_*`): run client-side aggregate reports on any Attio plan (or Particle SQL on Ultra), manage `/v2/webhooks`, and create/update attributes, select options, and pipeline statuses across objects and lists.
- Lists and pipeline entries: create and configure lists with workspace and per-member access controls (`lists_create`, `lists_update_configuration`), filter and manage entries (`list_entries_list`, `list_entries_filter`, `list_entries_manage`), and inspect record memberships (`records_get_list_memberships`). List-heavy reads back off on Attio `429` / `Retry-After` responses and step down page sizes automatically.
- Workspace identity (`workspace_identity_get`): calls `GET /v2/self` and returns safe metadata for the active workspace (`workspace_id`, `workspace_name`, `workspace_slug`), authorizing member ID (`authorized_by_workspace_member_id`), `token_level`, and granted `scopes` without exposing raw tokens. Team listing is omitted because Attio REST API v2 has no teams endpoint (teams are only exposed through workspace-token SCIM `/scim/v2/Groups`).

### Safe write guardrail flow (`records_merge`)

```mermaid
flowchart TD
    CALL1["1. records_merge<br/>dry_run: true (default)"] --> OBJ{"Object in<br/>deals, people, companies?"}
    OBJ -- No --> REJECT_OBJ["Fail closed<br/>unsupported object type"]
    OBJ -- Yes --> PLAN["Compute field diff,<br/>dangerous-fill / mismatch flags,<br/>and plan.fingerprint"]
    PLAN --> CALL2["2. records_merge<br/>dry_run: false, confirm: true,<br/>plan_fingerprint (+ override if linked mismatch)"]
    CALL2 --> REDIFF{"Re-diff matches<br/>plan_fingerprint?"}
    REDIFF -- No --> REJECT_STALE["Fail closed<br/>stale fingerprint"]
    REDIFF -- Yes --> MERGE["POST /v2/objects/{object}/records/merge<br/>returns new_record_id (synced activity kept)"]
```

### Tool naming and migration aliases

The catalog uses resource-first names; `search`, `fetch`, and `aaa-health-check` are unchanged.

Prior v1 names (`search_records`, `create_record`, `merge_records`, `get_note_body`, `update_note`, `get-lists`, `manage-list-entry`, `get-workspace-member`, `smithery_debug_config`) still work as call-only aliases through v2.x. They are omitted from `tools/list`, take the same arguments, and can be disabled with `MCP_DISABLE_TOOL_ALIASES=true`. Pre-v2 historical names (`search-records`, `create-record`, `records_search_batch`, etc.) fail immediately. See [docs/MIGRATION-GUIDE.md](./docs/MIGRATION-GUIDE.md) and `src/constants/tool-names.ts` for the full map.

## Protocol support and discovery

The server uses `@modelcontextprotocol/server@2.4.0` and `@modelcontextprotocol/core@2.3.1` to support MCP `2026-07-28` and legacy 2025-era clients from one `createServer` factory:

- Native stdio (`dist/cli.js`): runs via `@modelcontextprotocol/server/stdio` (`serveStdio`) with `legacy: 'serve'`. Supports `server/discover`, direct `2026-07-28` requests with `io.modelcontextprotocol/` `_meta` envelopes, `resultType: "complete"`, and cache hints (`ttlMs`, `cacheScope`), while keeping legacy `initialize` clients working without 2026-only fields.
- Cloudflare Worker HTTP (`/mcp`, `/`): routes through `@modelcontextprotocol/server`'s `createMcpHandler` for stateless `2026-07-28` POST requests (validating `MCP-Protocol-Version`, `Mcp-Method`, and `Mcp-Name` headers) and stateless legacy requests.
- Static resource discovery & MCP Apps (`io.modelcontextprotocol/ui`, zero Attio API calls):
  - `resources/list` publishes `attio://catalog/capabilities` (static JSON catalog of permitted tools, schemas, and URI templates) plus 3 self-contained, zero-egress Attio-styled MCP App UI views (`ui://attio-mcp/briefing.html`, `ui://attio-mcp/merge-diff.html`, `ui://attio-mcp/report.html`) linked via `_meta.ui.resourceUri` on briefings, `records_merge`, and `reports_run`.
  - `resources/templates/list` advertises `attio://companies/{id}`, `attio://people/{id}`, and `attio://lists/{id}`.
  - Supports MCP Elicitation (`inputRequired` / `acceptedContent`), monotonic `notifications/progress`, `completion/complete` argument autocomplete, inline SVG Attio server icon, and OAuth Client ID Metadata Documents (CIMD) on Cloudflare Workers.
  - Static discovery and `attio://catalog/capabilities` return `cacheScope: "public"` with a 60s TTL on `2026-07-28` connections. Live CRM resource reads (`attio://companies/{id}`, `attio://people/{id}`, `attio://lists/{id}`) check authorization on every read and return `cacheScope: "private"` with `ttlMs: 0`.
- Tool metadata without trial calls: `capabilities_get` (full mode) and `aaa-health-check` (full and search modes) return each tool's action, resource types, safety annotations, credential requirement, pagination style and cap, and recovery hints from the same registry `tools/list` reads.

See [docs/mcp-protocol-communication.md](./docs/mcp-protocol-communication.md) and [docs/universal-tools/api-reference.md](./docs/universal-tools/api-reference.md#capability-discovery-capabilities_get-u7) for protocol details.

## Installation

> Package name: install `attio-mcp` from npm. The GitHub repository is `attio-mcp-server`, and the npm package is `attio-mcp`.

### Prerequisites

- Node.js 20 or higher (or Bun 1.1+ for local development)
- An Attio API key ([create one in Attio settings](https://app.attio.com/settings/api)) or an Attio OAuth access token

### Client support

| Client               | Local Install (Tier 1-2) | Cloudflare Worker (Tier 3) |
| -------------------- | ------------------------ | -------------------------- |
| Claude Code (CLI)    | Supported (recommended)  | Partial                    |
| Claude Desktop       | Supported (recommended)  | Supported                  |
| Claude Web / Mobile  | N/A                      | Supported                  |
| Codex (CLI)          | Supported (recommended)  | Supported                  |
| ChatGPT (Pro / Plus) | N/A                      | Supported (recommended)    |
| Grok Build           | Supported                | Supported                  |
| Grok Bot             | Supported                | Supported                  |
| Hermes Agent         | Supported                | Supported                  |
| OpenClaw             | Supported                | Supported                  |
| VS Code              | Supported                | Supported                  |

### Tier 1: shell installers

These scripts configure `attio-mcp` for your local client, back up existing config files, and prompt for `ATTIO_API_KEY`.

Claude Desktop:

```bash
curl -fsSL https://raw.githubusercontent.com/kesslerio/attio-mcp-server/main/scripts/install-claude-desktop.sh | bash
```

Grok Build:

```bash
curl -fsSL https://raw.githubusercontent.com/kesslerio/attio-mcp-server/main/scripts/install-cursor.sh | bash
```

Claude Code (CLI):

```bash
curl -fsSL https://raw.githubusercontent.com/kesslerio/attio-mcp-server/main/scripts/install-claude-code.sh | bash
```

### Tier 2: manual configuration

Install globally with npm:

```bash
npm install -g attio-mcp
```

<details>
<summary><strong>Claude Desktop</strong></summary>

Edit your config file:

- macOS: `~/Library/Application Support/Claude/claude_desktop_config.json`
- Linux: `~/.config/Claude/claude_desktop_config.json`
- Windows: `%APPDATA%\Claude\claude_desktop_config.json`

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

### Tier 3: Cloudflare Worker (remote deployment)

Deploy a self-hosted remote MCP server on Cloudflare Workers for ChatGPT Developer Mode, Claude.ai web/mobile, and multi-user OAuth access:

- Shared MCP HTTP handler: routes `/mcp` and `/` through `@modelcontextprotocol/server`'s `createMcpHandler` and `createServer`, matching local tool, resource, and prompt behavior.
- OAuth 2.1 (`@cloudflare/workers-oauth-provider`): handles RFC 8414 discovery, RFC 9728 protected resource metadata, RFC 7591 dynamic client registration (with redirect URI allowlisting), PKCE S256 token exchange, refresh, revocation, and bearer validation, paired with an Attio upstream OAuth adapter.
- Exact `Origin` checks: validates `Origin` on every request (including `OPTIONS` preflight) against `ALLOWED_ORIGINS` (defaulting to `https://claude.ai`, `https://www.claude.ai`, `https://chatgpt.com`, and `https://chat.openai.com`) and returns HTTP `403` for disallowed origins.
- Shared `CURSOR_KEYRING` across replicas: uses a deployment-owned JSON keyring secret (HKDF-SHA256 + AEAD) so separate Worker isolates and restarts can continue each other's pagination cursors. A missing or invalid `CURSOR_KEYRING` returns HTTP `503` on `/mcp`.
- Per-request credentials: each request runs with its session's Attio credential in request-local context, with no shared global state between tenants.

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

### Authentication and environment variables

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

### Custom field mappings

To map custom workspace attributes or list names, copy `configs/runtime/mappings/sample.json` to `configs/runtime/mappings/user.json` and include only your overrides and custom fields (standard fields in `default.json` are inherited automatically):

```bash
cp configs/runtime/mappings/sample.json configs/runtime/mappings/user.json
attio-discover attributes
```

### Claude Skills and pre-built prompts

- Claude Skills: generate a workspace-specific schema skill with `npx attio-discover generate-skill --all --zip` to avoid custom field name mismatches. See [docs/usage/skills/README.md](./docs/usage/skills/README.md).
- MCP Prompts: includes 10 v1 sales workflow prompts (`people_search.v1`, `company_search.v1`, `deal_search.v1`, `log_activity.v1`, `create_task.v1`, `advance_deal.v1`, `add_to_list.v1`, `qualify_lead.v1`, `meeting_prep.v1`, `pipeline_health.v1`) with `dry_run` support on write prompts, plus standard CRM prompt templates. See [docs/api/prompts-api.md](./docs/api/prompts-api.md) and [docs/examples/crm-prompt-examples.md](./docs/examples/crm-prompt-examples.md).

## Security and supply chain verification

- No local CRM storage: the server proxies Attio directly, and Cloudflare Worker OAuth tokens are encrypted at rest in Workers KV.
- npm provenance: releases are published with [Sigstore provenance](https://docs.npmjs.com/generating-provenance-statements) linking each package to its GitHub Actions workflow and source commit:

```bash
npm view attio-mcp --json | jq .attestations
```

See [SECURITY.md](./SECURITY.md) for vulnerability reporting and security policy details.

## Documentation

| Topic                                              | Document                                                                                                                                                                               |
| -------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Documentation hub                                  | [docs/README.md](./docs/README.md)                                                                                                                                                     |
| Tools reference                                    | [docs/tools/attio-tools-reference.md](./docs/tools/attio-tools-reference.md)                                                                                                           |
| Universal tools API reference                      | [docs/universal-tools/api-reference.md](./docs/universal-tools/api-reference.md)                                                                                                       |
| Migration guide (v2 tool names & legacy removal)   | [docs/MIGRATION-GUIDE.md](./docs/MIGRATION-GUIDE.md)                                                                                                                                   |
| MCP protocol communication (`2026-07-28` & legacy) | [docs/mcp-protocol-communication.md](./docs/mcp-protocol-communication.md)                                                                                                             |
| Cloudflare Worker remote deployment                | [examples/cloudflare-mcp-server/README.md](./examples/cloudflare-mcp-server/README.md)                                                                                                 |
| ChatGPT Developer Mode                             | [docs/chatgpt-developer-mode.md](./docs/chatgpt-developer-mode.md)                                                                                                                     |
| Getting started                                    | [docs/getting-started.md](./docs/getting-started.md)                                                                                                                                   |
| Advanced search                                    | [docs/usage/advanced-search.md](./docs/usage/advanced-search.md)                                                                                                                       |
| OAuth authentication                               | [docs/guides/oauth-authentication.md](./docs/guides/oauth-authentication.md)                                                                                                           |
| Configuration                                      | [Warning Filters](./docs/configuration/warning-filters.md), [Field Verification](./docs/configuration/field-verification.md), [Search Scoring](./docs/configuration/search-scoring.md) |
| Docker and security                                | [Docker Guide](./docs/deployment/docker-guide.md), [Security Guide](./docs/deployment/security-guide.md)                                                                               |
| Troubleshooting                                    | [TROUBLESHOOTING.md](./TROUBLESHOOTING.md)                                                                                                                                             |

## Development

This repository uses Bun for development scripts and testing.

```bash
git clone https://github.com/kesslerio/attio-mcp-server.git
cd attio-mcp-server
bun install
bun run build
bun run test:offline
```

### Common commands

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

See [docs/testing.md](./docs/testing.md) and [CONTRIBUTING.md](./CONTRIBUTING.md) for testing and contribution guidelines.

## License

Licensed under the Apache License 2.0. See [LICENSE](LICENSE) for details.

Based on initial work by @hmk under the BSD-3-Clause license, with modifications and ongoing development by @kesslerio. The original BSD license notice is preserved in `LICENSE`.
