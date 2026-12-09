# Attio MCP Server

[![npm version](https://img.shields.io/npm/v/attio-mcp)](https://www.npmjs.com/package/attio-mcp)
[![npm downloads](https://img.shields.io/npm/dm/attio-mcp)](https://www.npmjs.com/package/attio-mcp)
[![GitHub Release](https://img.shields.io/github/v/release/kesslerio/attio-mcp-server)](https://github.com/kesslerio/attio-mcp-server/releases)
[![CI](https://img.shields.io/github/actions/workflow/status/kesslerio/attio-mcp-server/smart-ci.yml?branch=main&label=CI)](https://github.com/kesslerio/attio-mcp-server/actions/workflows/smart-ci.yml)
[![MCP Protocol](https://img.shields.io/badge/MCP-2026--07--28%20%2B%20legacy-blue)](./docs/mcp-protocol-communication.md)
[![Glama MCP Server](https://glama.ai/mcp/servers/kesslerio/attio-mcp-server/badges/score.svg)](https://glama.ai/mcp/servers/kesslerio/attio-mcp-server)
[![mcpindex](https://mcpindex.ai/api/v1/badge/io-github-kesslerio-attio-mcp-server)](https://mcpindex.ai/server/io-github-kesslerio-attio-mcp-server)
[![License: Apache 2.0](https://img.shields.io/badge/License-Apache%202.0-blue.svg)](LICENSE)

![attio-mcp connects AI assistants to Attio CRM locally or on Cloudflare Workers](./docs/assets/hero-banner.png)

Connect **Claude, Cursor, Codex, VS Code, or ChatGPT** directly to your [Attio](https://attio.com/) CRM. Search companies and deals, prep for calls, update records, dedupe contacts safely, and run pipeline reports — without clicking through the Attio UI.

- **~6× smaller context footprint than Official Attio MCP:** Loads only **28 everyday CRM tools** (**5.7K prompt tokens**) by default, compared to **62 tools (~35–40K prompt tokens)** on `mcp.attio.com` — with 6 opt-in toolsets for meetings, email/threads, admin, and power workflows.
- **Works in every harness:** Runs locally via `npx` (Claude Code, Codex, Cursor, Grok Build, OpenClaw, Hermes, VS Code, T3 Code) or remotely on Cloudflare Workers (Grok Bot, Meta Muse, Instinct, Claude web/mobile, ChatGPT).
- **Safe writes:** Preview record merges before applying them, block deletes or read-only sessions, and protect sensitive fields from accidental edits.

---

## Quick start

You need **Node.js 20+** and an [Attio API key](https://app.attio.com/settings/api).

[![Install in VS Code](https://img.shields.io/badge/VS%20Code-Install%20attio--mcp-007ACC?logo=visualstudiocode&logoColor=white)](https://insiders.vscode.dev/redirect/mcp/install?name=attio-mcp&config=%7B%22command%22%3A%22npx%22%2C%22args%22%3A%5B%22-y%22%2C%22attio-mcp%22%5D%2C%22env%22%3A%7B%22ATTIO_API_KEY%22%3A%22%24%7Binput%3Aattio-api-key%7D%22%7D%7D)

```bash
# Claude Code
claude mcp add attio -e ATTIO_API_KEY=your_api_key_here -- npx -y attio-mcp

# Codex CLI
codex mcp add attio --env ATTIO_API_KEY=your_api_key_here -- npx -y attio-mcp
```

> **Package name:** The npm package is `attio-mcp` (this repo is `attio-mcp-server`). Upgrading from v2? See the [v2 → v3 migration guide](./docs/migration/v2-to-v3.md).

<details>
<summary><strong>Grok Build, OpenClaw, Hermes Agent, Cursor, Claude Desktop &amp; T3 Code</strong></summary>

#### Grok Build

Add to `~/.grok/config.toml` (or run `grok mcp add --transport http attio https://<your-worker>/mcp` for remote):

```toml
[mcp_servers.attio]
command = "npx"
args = ["-y", "attio-mcp"]
env = { ATTIO_API_KEY = "your_api_key_here" }
```

#### OpenClaw

```bash
openclaw mcp add attio --command npx --arg -y --arg attio-mcp --env ATTIO_API_KEY=your_api_key_here
openclaw mcp doctor attio --probe
```

*(Remote Worker: `openclaw mcp add attio --url https://<your-worker>/mcp --transport streamable-http --auth oauth && openclaw mcp login attio`.)*

#### Hermes Agent

Add under `mcp_servers` in `~/.hermes/config.yaml` (or run `hermes mcp add attio --url https://<your-worker>/mcp --auth oauth`):

```yaml
mcp_servers:
  attio:
    command: npx
    args: ["-y", "attio-mcp"]
    env:
      ATTIO_API_KEY: "your_api_key_here"
```

#### Claude Desktop, Cursor, Windsurf &amp; T3 Code

Add to `claude_desktop_config.json`, `~/.cursor/mcp.json`, or Windsurf's `mcp_config.json` (in T3 Code: **Settings → Tools → Add server**):

```json
{
  "mcpServers": {
    "attio": {
      "command": "npx",
      "args": ["-y", "attio-mcp"],
      "env": {
        "ATTIO_API_KEY": "your_api_key_here"
      }
    }
  }
}
```

#### One-line shell installers

```bash
# Claude Desktop
curl -fsSL https://raw.githubusercontent.com/kesslerio/attio-mcp-server/main/scripts/install-claude-desktop.sh | bash

# Cursor
curl -fsSL https://raw.githubusercontent.com/kesslerio/attio-mcp-server/main/scripts/install-cursor.sh | bash

# Claude Code
curl -fsSL https://raw.githubusercontent.com/kesslerio/attio-mcp-server/main/scripts/install-claude-code.sh | bash
```

Full step-by-step setup for every client: [docs/guides/client-setup.md](./docs/guides/client-setup.md).

</details>

<details>
<summary><strong>Grok Bot, Meta Muse, Instinct, Claude Web &amp; ChatGPT (cloud agents)</strong></summary>

Cloud agents connect to your self-hosted [Cloudflare Worker](./examples/cloudflare-mcp-server/README.md) (`https://<your-worker>/mcp`) with OAuth 2.1:

- **Grok Bot:** Send in chat: `Add a custom MCP server called Attio at https://<your-worker>/mcp` (or **Connect apps → Add a custom connector**), then sign in via OAuth.
- **Meta Muse:** Send in chat: `Create a Custom Connector for a remote MCP server. Name: Attio. Transport: remote streamable HTTP. URL: https://<your-worker>/mcp. Auth: OAuth.` then open the sign-in link.
- **Instinct:** Message Instinct your Worker URL (`https://<your-worker>/mcp`), approve the OAuth link it sends back, and paste the callback URL back into chat.
- **Claude Web / Mobile:** **Settings → Connectors → Add custom connector** → `https://<your-worker>/mcp`.
- **ChatGPT (Pro / Plus):** Enable Developer Mode and add `https://<your-worker>/mcp` ([setup guide](./docs/chatgpt-developer-mode.md)).

Full instructions and copy-paste prompts: [docs/guides/client-setup.md](./docs/guides/client-setup.md).

</details>

<details>
<summary><strong>Self-host remotely on Cloudflare Workers (Claude web/mobile, ChatGPT, teams)</strong></summary>

Deploy your own remote HTTPS endpoint (`/mcp`) with Attio OAuth 2.1, optional multi-tenant rate limits, and optional `STRICT_REDIRECT_ALLOWLIST` for Cloudflare Zero Trust MCP Portals:

```bash
cd examples/cloudflare-mcp-server
npm install
cp wrangler.toml.example wrangler.toml
wrangler kv:namespace create "TOKEN_STORE"
# Paste the returned KV namespace ID into wrangler.toml
wrangler secret put ATTIO_CLIENT_ID
wrangler secret put ATTIO_CLIENT_SECRET
wrangler secret put CURSOR_KEYRING
wrangler deploy
wrangler secret put WORKER_URL
wrangler deploy
```

Full setup, OAuth redirect URLs, key rotation, and multi-tenant options: [examples/cloudflare-mcp-server/README.md](./examples/cloudflare-mcp-server/README.md) and [ChatGPT Developer Mode guide](./docs/chatgpt-developer-mode.md).

</details>

---

## What you can ask it

Once connected, just ask in plain English:

- *"Prep me for my renewal call with Acme Corp — pull their deal status, recent notes, and open tasks."*
- *"Find all deals over $50k closing this quarter and group the total value by owner."*
- *"Check if we have duplicate records for Stripe. Show me a merge preview first before changing anything."*
- *"Add these 5 leads from my CSV to our Prospecting list, skipping anyone already in Attio."*
- *"Search my call transcripts and meeting notes for mentions of SOC 2 compliance."* *(with `MCP_TOOLSETS=core,meetings`)*

---

## Toolsets: small by default, expand when you need more

Loading 100+ tools into every chat wastes context and hurts tool accuracy. Starting in **v3.0**, `attio-mcp` loads only the **28 everyday `core` tools** by default (~5.7K LLM prompt tokens). Turn on extra packs with `MCP_TOOLSETS`:

```bash
# Example: everyday CRM + meetings/transcripts + email/threads
MCP_TOOLSETS=core,meetings,comms
```

| Toolset       | Tools | Default | What it covers                                                       |
| ------------- | ----: | ------- | -------------------------------------------------------------------- |
| **`core`**    |    28 | **Yes** | Records, notes, lists & entries, account/deal/person briefs, reports |
| `meetings`    |    11 | Opt-in  | Meetings, call recordings, and transcript search                     |
| `comms`       |     8 | Opt-in  | Comment threads and email metadata/bodies                            |
| `admin`       |    27 | Opt-in  | Objects, schema/attribute edits, webhooks, saved views, team members |
| `power`       |    15 | Opt-in  | Batch writes & rollbacks, files, Particle SQL, activity records      |
| `diagnostics` |     2 | Opt-in  | Server diagnostics and health check                                  |
| `all`         |    93 | Opt-in  | Everything above plus OpenAI connector `search` / `fetch`            |

<details>
<summary><strong>Browse all 93 tools by toolset</strong></summary>

| Toolset       | Tools |
| ------------- | ----- |
| `core` (28)   | `records_search`, `records_fuzzy_search`, `records_get_details`, `records_create`, `records_update`, `records_upsert`, `records_delete`, `records_merge`, `records_discover_attributes`, `records_get_attribute_options`, `notes_create`, `notes_list`, `notes_get`, `notes_update`, `notes_search_content`, `lists_list`, `lists_get`, `list_entries_list`, `list_entries_get`, `list_entries_add`, `list_entries_update`, `list_entries_remove`, `list_entries_upsert`, `account_brief`, `deal_brief`, `person_brief`, `reports_run`, `capabilities_get` |
| `meetings` (11) | `meetings_list`, `meetings_get`, `meetings_create`, `meetings_update`, `meetings_delete`, `call_recordings_list`, `call_recordings_get`, `call_recordings_create`, `call_recordings_delete`, `call_transcripts_get`, `transcripts_search` |
| `comms` (8)   | `threads_list`, `threads_get`, `comments_get`, `comments_create`, `comments_delete`, `emails_list_metadata`, `emails_search_bodies`, `emails_get_body` |
| `admin` (27)  | `objects_list`, `objects_get`, `lists_create`, `lists_update_configuration`, `lists_get_attributes`, `attributes_create`, `attributes_update`, `attribute_options_create`, `attribute_options_update`, `attribute_statuses_create`, `attribute_statuses_update`, `webhooks_list`, `webhooks_get`, `webhooks_create`, `webhooks_update`, `webhooks_delete`, `views_list`, `views_get`, `views_create`, `views_update`, `views_delete`, `workspace_members_list`, `workspace_members_search`, `workspace_members_get`, `workspace_identity_get`, `activities_list`, `activities_get_attributes` |
| `power` (15)  | `sql_query`, `files_list`, `files_get`, `files_get_download`, `records_batch`, `records_batch_rollback`, `records_batch_search`, `records_search_by_relationship`, `records_get_interactions`, `records_get_list_memberships`, `activity_records_list`, `activity_records_get`, `activity_records_create`, `activity_records_update`, `activity_records_upsert` |
| `diagnostics` (2) | `diagnostics_get`, `aaa-health-check` |
| `all` (93)    | All 6 toolsets above plus `search` and `fetch` |

See the full [Tools Reference](./docs/tools/attio-tools-reference.md) and [v2 → v3 migration guide](./docs/migration/v2-to-v3.md).

</details>

---

## Official Attio MCP vs. `attio-mcp`

Attio's hosted MCP (`mcp.attio.com`) is great for quick interactive browser chats. `attio-mcp` is built for coding agents, local workflows, self-hosting, and tighter safety controls. *(Verified against `mcp.attio.com` on `2026-12-08`.)*

| Feature                         | Official Attio MCP (`mcp.attio.com`)                                 | `attio-mcp` (v3.0)                                                                    |
| ------------------------------- | -------------------------------------------------------------------- | ------------------------------------------------------------------------------------- |
| Default context size            | All 62 tools loaded eagerly (~35–40K prompt tokens\*, no toolsets)   | **28 `core` tools (5.7K prompt tokens, ~6× smaller)**; even all 93 tools = 18.2K      |
| Local CLI & automation          | Browser OAuth only (no stdio, scripts, or CI)                        | Local stdio + API-key scripts + self-hosted Cloudflare Worker                         |
| Safety guardrails               | OAuth scopes only; merges apply immediately with no preview          | Dry-run merge previews, read-only mode, disable deletes & protected fields            |
| Bulk & idempotent writes        | Single-record writes only                                            | Batch writes, rollbacks & ambiguity-safe upserts                                      |
| Deletes                         | Tasks, comments & views only (no record or list-entry deletes)       | Records, list entries, comments, views, meetings & call recordings                    |
| Webhooks & files                | Not exposed                                                          | Full webhooks CRUD (`webhooks_*`) & files read/download (`files_*`)                   |
| Reports, emails & search        | Private Attio APIs (email metadata excludes workspace domains)       | Client-side reports (all plans), BM25 + opt-in semantic search & mailbox bridge       |
| Interactive UI cards (MCP Apps) | `render-*` cards                                                     | Attio-styled briefing, merge-diff & report views + interactive confirmations          |

See [VISION.md](./VISION.md) for project scope and design principles.

<sub>\*Measured on `2026-12-08` against live `mcp.attio.com` `tools/list` (`name` + `description` + `inputSchema`): Official Attio MCP repeats a ~600-token attribute-format guide across 10 write tools (~6K tokens for that block alone) plus 3-level nested filter schemas across 4 list/report tools and a large 11-branch `update-data-model` schema (~145–160 KB total). `attio-mcp` v3.0 `core` measures 24.8 KB / 5,712 prompt tokens (`bun run analyze:token-footprint`).</sub>

---

## Safety & configuration

Turn on guardrails with simple environment variables — no code changes required:

- **`MCP_READ_ONLY_MODE=true`** — hides and blocks every write tool.
- **`MCP_DISABLE_DELETES=true`** — allows creates and updates, but blocks all deletions.
- **`MCP_PROTECTED_FIELDS=owner,deals.arr`** — stops agents from modifying specific fields.
- **Dry-run merges** — `records_merge` always shows a diff preview first and requires explicit confirmation before merging.

<details>
<summary><strong>All environment variables, custom field mappings &amp; pre-built prompts</strong></summary>

#### Environment variables

| Variable                   | Default | What it does                                                                  |
| -------------------------- | ------- | ----------------------------------------------------------------------------- |
| `ATTIO_API_KEY`            | —       | Your Attio API key (takes precedence over `ATTIO_ACCESS_TOKEN`)               |
| `ATTIO_ACCESS_TOKEN`       | —       | Attio OAuth token ([OAuth guide](./docs/guides/oauth-authentication.md))      |
| `MCP_TOOLSETS`             | `core`  | Comma-separated toolsets (`core`, `meetings`, `comms`, `admin`, `power`, `diagnostics`, `all`) |
| `MCP_ALLOWED_TOOLSETS`     | —       | Server-side ceiling for per-request toolsets on Cloudflare Workers            |
| `ATTIO_MCP_TOOL_MODE`      | `full`  | `full` (uses `MCP_TOOLSETS`) or `search` (3-tool OpenAI connector preset)     |
| `MCP_READ_ONLY_MODE`       | `false` | Advertise and allow read-only tools only                                      |
| `MCP_DISABLE_DELETES`      | `false` | Hide and block all delete tools and batch delete operations                   |
| `MCP_PROTECTED_FIELDS`     | —       | Comma-separated field slugs agents cannot edit (e.g. `owner,deals.arr`)       |
| `MCP_TEXT_RESULTS`         | `true`  | Set `false` to return structured JSON only without companion text             |
| `ATTIO_WORKSPACE_ID`       | —       | Optional workspace identifier                                                 |
| `ATTIO_DEFAULT_DEAL_STAGE` | —       | Default stage for new deals                                                   |
| `ATTIO_DEFAULT_DEAL_OWNER` | —       | Default owner email for new deals                                             |
| `ATTIO_DEFAULT_CURRENCY`   | —       | Default currency code for deal values                                         |

#### Custom workspace attributes &amp; Claude Skills

Map custom attributes or generate a workspace-specific Claude Skill so your assistant never guesses field names:

```bash
cp configs/runtime/mappings/sample.json configs/runtime/mappings/user.json
npx attio-discover attributes
npx attio-discover generate-skill --all --zip
```

Includes 10 ready-to-use sales prompts (`meeting_prep.v1`, `pipeline_health.v1`, `qualify_lead.v1`, `advance_deal.v1`, and more) — see [Prompts API](./docs/api/prompts-api.md) and [Skills guide](./docs/usage/skills/README.md).

</details>

<details>
<summary><strong>Architecture, protocol support &amp; safe merge flow</strong></summary>

Local stdio (`dist/cli.js`) and Cloudflare Worker HTTP (`/mcp`) share one server core supporting both **MCP `2026-07-28`** and legacy 2025 clients (including MCP Apps `ui://` views, interactive Elicitation confirmations, Progress Notifications, Completions, and OAuth CIMD).

```mermaid
flowchart LR
    Local["Local clients (stdio)<br/>Claude, Cursor, Codex, VS Code"] --> Core["Shared Attio MCP Core<br/>Toolsets · Guardrails · Structured JSON"]
    Remote["Remote clients (HTTPS /mcp)<br/>Claude Web, ChatGPT, Zero Trust Portal"] --> Worker["Cloudflare Worker<br/>OAuth 2.1 · Origin Check · Rate Limits"] --> Core
    Core --> Attio[("Attio REST API v2")]
```

Every `records_merge` call defaults to `dry_run: true`, computes a diff and `plan.fingerprint`, and rejects execution if the records changed before confirmation.

Full technical details: [MCP Protocol Communication](./docs/mcp-protocol-communication.md) and [API Reference](./docs/universal-tools/api-reference.md).

</details>

<details>
<summary><strong>Security &amp; supply chain verification</strong></summary>

- **No local CRM database:** Proxies Attio directly; Cloudflare Worker OAuth tokens are AES-256-GCM encrypted in Workers KV.
- **Signed npm provenance:** Every release includes Sigstore attestations linking the npm package back to its GitHub Actions build and commit:

```bash
npm view attio-mcp --json | jq .attestations
```

See [SECURITY.md](./SECURITY.md) for vulnerability reporting and security policy.

</details>

---

## Documentation

| Topic                       | Guide                                                                        |
| --------------------------- | ---------------------------------------------------------------------------- |
| Full documentation index    | [docs/README.md](./docs/README.md)                                           |
| Client &amp; harness setup  | [docs/guides/client-setup.md](./docs/guides/client-setup.md)                 |
| Upgrading from v2 to v3     | [docs/migration/v2-to-v3.md](./docs/migration/v2-to-v3.md)                   |
| Tools &amp; API reference   | [Tools Reference](./docs/tools/attio-tools-reference.md) · [Universal API](./docs/universal-tools/api-reference.md) |
| Cloudflare Worker hosting   | [examples/cloudflare-mcp-server/README.md](./examples/cloudflare-mcp-server/README.md) |
| Protocol &amp; OAuth guides | [MCP Protocol](./docs/mcp-protocol-communication.md) · [OAuth](./docs/guides/oauth-authentication.md) · [ChatGPT Mode](./docs/chatgpt-developer-mode.md) |
| Troubleshooting             | [TROUBLESHOOTING.md](./TROUBLESHOOTING.md)                                   |

<details>
<summary><strong>Local development &amp; contributing</strong></summary>

This repo uses **Bun** for development and testing:

```bash
git clone https://github.com/kesslerio/attio-mcp-server.git
cd attio-mcp-server
bun install
bun run build
bun run test:offline
```

| Command                    | Purpose                                         |
| -------------------------- | ----------------------------------------------- |
| `bun run typecheck`        | Fast TypeScript check                           |
| `bun run lint:check`       | Cached ESLint check                             |
| `bun run test:offline`     | Full offline test suite (no live Attio calls)   |
| `bun run test:integration` | Live Attio API integration tests (`ATTIO_API_KEY`) |
| `bun run test:sdk:worker`  | Offline Cloudflare Worker compatibility suite   |

See [docs/testing.md](./docs/testing.md) and [CONTRIBUTING.md](./CONTRIBUTING.md).

</details>

---

## License

Licensed under the Apache License 2.0. See [LICENSE](LICENSE) for details.

Based on initial work by @hmk under the BSD-3-Clause license, with modifications and ongoing development by @kesslerio. The original BSD license notice is preserved in `LICENSE`.
