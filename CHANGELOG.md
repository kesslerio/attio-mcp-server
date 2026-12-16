# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.0.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

## [3.1.3] - 2026-12-16

**TL;DR for Users**: Fixes remaining edge cases in MCP Apps report, briefing, and error cards (duplicate count column, invalid non-additive `%` shares, truncated group notices, call recordings in briefings, clean error banners, and JSON text-content fallbacks).

### Fixed

- **MCP Apps report, briefing, and bridge edge cases** — deduplicates the `Records` column when `reports_run` uses the default `count` metric, suppresses invalid `%` share labels on non-additive `avg`/`min`/`max` metrics, surfaces `groups_truncated` notices in report cards, renders `call_recordings` in briefing cards, displays clean error banners for `isError: true` tool results, and falls back to parsing JSON `content[0].text` when hosts omit `structuredContent` (#1471)
- **CI integration test Free-plan list consolidation & Daily Changelog schedule** — consolidates live integration suites (`IT-301`, `IT-302`, `IT-401`, `list-access-control`) to 3 reusable lists total so CI fits within Attio's Free plan; disables the broken nightly `Daily Changelog` cron while keeping manual `workflow_dispatch` (#1471)

## [3.1.2] - 2026-12-14

**TL;DR for Users**: Fixes briefing and merge preview cards that loaded but showed empty or zero data, or stayed stuck waiting for the tool result.

### Fixed

- **MCP Apps brief and merge cards render the real tool payloads** — `person_brief`, `account_brief`, `deal_brief` and `records_merge` cards now read the shapes the tools return (`data.person|company|deal`, `data.sections.<name>.items`, `plan.*`) instead of showing zero counts and "No field differences"; the card bridge now sends `ui/notifications/initialized` after `ui/initialize` so strict MCP Apps hosts deliver the tool result; `serverInfo.version` and the card `appInfo.version` report the package version instead of a hard-coded `2.5.0` (#1469)

## [3.1.1] - 2026-12-10

**TL;DR for Users**: Fixes "Couldn't load" failures in MCP Apps briefing cards, merge previews, and reports.

### Fixed

- **MCP Apps chat cards load correctly** — fixes "Couldn't load" failures in briefing cards (`person_brief`, `account_brief`, `deal_brief`), merge previews (`records_merge`), and reports (`reports_run`) by preserving regex escapes in the shared bridge script's `safeHttpsUrl` inside a template literal, preventing a `SyntaxError`; adds a regression test that compiles every inline app script (#1467)

## [3.1.0] - 2026-12-08

**TL;DR for Users**: Adds optimistic concurrency (`expected_values`) on `records_update`, default multi-value attribute truncation (`truncate_at` + `full_value_counts`) on record reads, batch ID lookups (`record_ids`, 1–25) in `records_get_details`, and `exclude_automated_participants` filtering on email search tools — all while keeping the default 28-tool `core` surface within its 25 KB / 5.7K prompt-token budget.

### Added

- **Optimistic concurrency (`expected_values`) on `records_update`** — verifies expected current attribute values against the live record before writing and aborts with a non-retryable HTTP `409` conflict error naming drifted fields when another user or agent modified the record concurrently (#1459)
- **Multi-value attribute truncation (`truncate_at` + `full_value_counts`) on record reads** — caps large multi-value attribute arrays at 20 items by default on `records_get_details` and `records_search`, surfaces exact `full_value_counts` only when truncated, and supports explicit `truncate_at` overrides (#1460)
- **Batch ID lookups (`record_ids`) on `records_get_details`** — fetches 1–25 records in one call with bounded concurrency and partial-404 tolerance (`missing_ids`) without adding another tool to the default `core` toolset (#1461)
- **Automated-sender filtering (`exclude_automated_participants`) on email tools** — filters out `no-reply@`, `notifications@`, and automated meeting notetakers on `emails_list_metadata` and `emails_search_bodies` while preserving human-sent threads (#1462)
- **Client & agent harness quick-start guide (`docs/guides/client-setup.md`)** — streamlined `README.md` with Official Attio MCP token-footprint comparison and copy-paste setup for Claude Code, Codex, Grok Build, OpenClaw, Hermes Agent, Cursor, VS Code, T3 Code, Grok Bot, Meta Muse, and Instinct (#1457, #1458, #1463)

## [3.0.0] - 2026-12-08

**TL;DR for Users**: Cuts the default `tools/list` footprint by **92%** (from 107 tools / 578 KB / ~148K wire tokens down to **28 `core` tools / 48.2 KB / ~11.2K wire tokens / ~5.7K LLM prompt tokens**), introduces 6 composable domain toolsets (`MCP_TOOLSETS`), consolidates 14 overlapping v2 tools and removes all v2 call-only aliases (93 canonical tools total), adds optional hosted multi-tenant Cloudflare Worker guardrails (`DEPLOYMENT_MODE=multi-tenant`) and `STRICT_REDIRECT_ALLOWLIST`, and ships a full v2→v3 migration guide.

### Breaking Changes

- **Composable domain toolsets (`MCP_TOOLSETS` / `MCP_ALLOWED_TOOLSETS`) with lean `core` default** — reduces default zero-config sessions from 107 tools (578 KB / ~148K wire tokens) to 28 `core` tools (48.2 KB / ~11.2K wire tokens; 24.8 KB / ~5.7K LLM prompt tokens). Opt into `meetings`, `comms`, `admin`, `power`, `diagnostics`, or `all` via `MCP_TOOLSETS` (or `?toolsets=` / `X-MCP-Toolsets` bounded by `MCP_ALLOWED_TOOLSETS` on Cloudflare Workers). Invalid, empty, duplicate, conflicting, or over-ceiling selectors fail closed with HTTP `400`, and `tools/call` enforces active toolsets fail-closed before elicitation or upstream calls (#1455)
- **Consolidated tool catalog (107 → 93 tools) and removal of all v2 call-only aliases** — retires 14 overlapping/dead tools (`records_search_advanced`, `records_search_by_timeframe`, `records_search_by_content`, `list_entries_filter`, `list_entries_filter_advanced`, `list_entries_filter_by_parent`, `list_entries_filter_by_parent_id`, `list_entries_manage`, `companies_create`, `companies_update`, `deals_create`, `deals_update`, `records_get_info`, `records_get_attributes`) and all v2 migration aliases; consolidates single-object search into `records_search`, list filtering into `list_entries_list`, and record attribute lookup into `records_discover_attributes`. See `docs/migration/v2-to-v3.md` for before-and-after request examples and the `records_search` approval cutover notice (#1455)

### Added

- **Optional hosted multi-tenant Cloudflare Worker deployment mode (`DEPLOYMENT_MODE=multi-tenant`)** — adds isolate-local per-tenant rate limiting (`TENANT_RATE_LIMIT_MAX_REQUESTS` / `TENANT_RATE_LIMIT_WINDOW_SECONDS`), per-tenant concurrency caps (`TENANT_MAX_CONCURRENT_REQUESTS`), request body-size guardrails (`MAX_REQUEST_BODY_BYTES`), `/ready` operational readiness endpoint, responsive light/dark OAuth consent UI, workerd rate-limit isolation tests, and multi-tenant operations/revocation runbook (#1387, #1454)
- **Strict Cloudflare Worker OAuth redirect allowlist (`STRICT_REDIRECT_ALLOWLIST=true`)** — disables built-in `claude.ai` / `chatgpt.com` / `localhost` redirect defaults so Workers deployed behind Cloudflare Zero Trust MCP Portals only complete OAuth against explicitly configured `ALLOWED_REDIRECT_URIS` exact URLs or trailing-slash prefixes

### Changed

- **Compact `outputSchema` on `tools/list` and concise tool descriptions** — eliminates 2x `outputSchema` duplication and unrolled recursive schemas on `tools/list` while preserving full runtime Zod `resultSchema` validation; fixes `bun run analyze:token-footprint` and adds `--check` prompt and wire budget ceilings (#1455)
- **Worker discovery cache safety** — adds `X-MCP-Toolsets` to `Vary` and `Access-Control-Allow-Headers` on Cloudflare Workers and marks header-selected discovery responses `cacheScope: 'private'` (#1455)

## [2.5.0] - 2026-12-08

**TL;DR for Users**: Expands `attio-mcp` to **107 canonical tools** with client-side aggregate reporting for all Attio plans (`reports_run`), ranked note & call-transcript search with opt-in RRF semantic rerank (`notes_search_content`, `transcripts_search`), Attio Webhooks CRUD (`webhooks_*`), Schema & Attribute Write Management (`attributes_*`, `attribute_options_*`, `attribute_statuses_*`), `MCP_DISABLE_DELETES` guardrail, and full MCP `2026-07-28` interactive capabilities (MCP Apps `ui://` views styled like Attio, Elicitation confirmations, Progress Notifications, Argument Completions & SVG icon, and Cloudflare Worker OAuth CIMD).

### Added

- **Attio-styled MCP Apps inline UI views (`io.modelcontextprotocol/ui`)** — serves 3 self-contained, zero-egress `ui://attio-mcp/*.html` resources (`briefing.html`, `merge-diff.html`, `report.html`) with automatic light/dark host theming, XSS-safe DOM rendering, interactive tabs/sorting/filtering/copy-ID controls, and `_meta.ui.resourceUri` bindings on `account_brief`, `deal_brief`, `person_brief`, `records_merge`, and `reports_run` (#1430)
- **MCP Elicitation for interactive confirmations (`inputRequired` / `acceptedContent`)** — elicits native mid-call confirmation dialogs on elicitation-capable clients for `records_merge`, `records_batch_rollback`, and opt-in `MCP_ELICIT_DELETES=true` while preserving `dry_run` + `plan_fingerprint` fallback for headless agents and strict write-governance precedence (#1428)
- **Cloudflare Worker OAuth Client ID Metadata Documents (CIMD)** — enables `clientIdMetadataDocumentEnabled: true` with `global_fetch_strictly_public` SSRF protection alongside DCR compatibility (#1431)
- **MCP Progress Notifications (`notifications/progress`)** — honors client `_meta.progressToken` with monotonic, sanitized progress updates during multi-page `reports_run`, `notes_search_content`, and `transcripts_search` scans (#1432)
- **MCP Argument Completions (`completion/complete`) & inline SVG server icon** — deterministic, zero-CRM-call prefix completions for prompt arguments and resource templates plus a crisp SVG icon on `SERVER_INFO` (#1433)
- **Schema & Attribute Write Management (`attributes_create`, `attributes_update`, `attribute_options_create`, `attribute_options_update`, `attribute_statuses_create`, `attribute_statuses_update`)** — create and update attributes, select options, and pipeline statuses across objects and lists (#1426)
- **Attio Webhooks CRUD (`webhooks_list`, `webhooks_get`, `webhooks_create`, `webhooks_update`, `webhooks_delete`)** — full `/v2/webhooks` management with UUID pre-validation, HTTPS target URL enforcement, signing-secret redaction, and `MCP_DISABLE_DELETES` integration (#1427)
- **Ranked content & call-transcript search (`notes_search_content`, `transcripts_search`)** — Okapi BM25 lexical ranking + opt-in Reciprocal Rank Fusion (RRF) semantic rerank via OpenAI-compatible `/v1/embeddings` (Ollama, OpenAI, OpenRouter, LM Studio) or Cloudflare Workers `env.AI` binding, with speaker/timestamp attribution and honest truncation/partial-error reporting (#1423)
- **Client-side aggregate reporting (`reports_run`)** — paginated `count`/`sum`/`avg`/`min`/`max` rollups with field or UTC date-bucket `group_by` across any Attio object or list on every Attio plan, with score-aware `429` backoff and honest truncation metadata (#1422)
- **`MCP_DISABLE_DELETES` guardrail & `openWorldHint` annotations** — hides and blocks all dedicated delete tools (plus delete sub-operations in `records_batch` and `list_entries_manage`) at the MCP boundary while keeping create/update tools active, and sets `openWorldHint: false` on credential-free static tools (#1424)

### Removed

- **Retired Smithery runtime support and docs** — removed `src/smithery.ts`, `smithery.yaml`, `smithery.config.js`, and Smithery CLI guides following Smithery's October 31, 2026 shutdown (#1327, #1416)

## [2.4.0] - 2026-12-06

**TL;DR for Users**: Reaches 100% public REST v2 parity with the official Attio MCP server (93 canonical tools) and expands autonomous-agent safety: adds custom-object `records_merge`, opt-in encrypted batch rollback snapshots (`records_batch_rollback`), email metadata + opt-in mailbox bridge (`emails_list_metadata`, `emails_search_bodies`, `emails_get_body`), read-only file lookup (`files_list`, `files_get`, `files_get_download`), Particle SQL (`sql_query`), meeting/call-recording writes, `PUT` multiselect overwrite, and `notes_update` append/prepend modes.

### Added

- **Power-user REST v2 tools: Particle SQL (`sql_query`), meeting/call-recording writes (`meetings_create`, `meetings_update`, `meetings_delete`, `call_recordings_create`, `call_recordings_delete`), `overwrite_multiselect` PUT mode, and `notes_update` append/prepend modes** — adds read-only Particle SQL (`POST /v2/sql`) with Ultra-plan gating guidance, non-retrying meeting and call-recording write/delete tools with UUID pre-validation, optional `overwrite_multiselect: true` (`PUT`) on `records_update` and `list_entries_update`, and `mode: 'replace' | 'append' | 'prepend'` on `notes_update` (#1379)
- **Read-only file lookup tools (`files_list`, `files_get`, `files_get_download`)** — exposes normalized file metadata (`file_id`, `name`, `mime_type`, `size_bytes`, `storage_provider`, parent record references) and download metadata via Attio's Files API (`GET /v2/files`, `GET /v2/files/{file_id}`, `GET /v2/files/{file_id}/download`) with UUID pre-validation, targeted beta/scope guidance, and strictly read-only/idempotent v1 scope (no upload/delete) (#1153)
- **Pragmatic full email-body adapter and REST v2 metadata tools (`emails_list_metadata`, `emails_search_bodies`, `emails_get_body`)** — exposes public REST v2 email metadata (`GET /v2/emails`) plus an opt-in HTTPS mailbox bridge adapter (`ATTIO_EMAIL_BRIDGE_URL` + `ATTIO_EMAIL_BRIDGE_TOKEN` or request-local context) for searching and retrieving sanitized full email bodies with HTML/script stripping, untrusted-data framing (P4), credential isolation, and actionable setup guidance when unconfigured (#1386)
- **Opt-in encrypted before-state rollback snapshots for `records_batch` (`snapshot: true`) and `records_batch_rollback`** — off by default; when `snapshot: true` is passed to `records_batch` updates, captures prior field values encrypted per tenant with AES-256-GCM + HKDF-SHA256 (1-hour TTL) and returns a signed `snapshot_id`. `records_batch_rollback` previews restore diffs in `dry_run: true` mode, requires `confirm: true` to restore, never auto-retries uncertain writes, and fails closed on cross-tenant, tampered, or expired snapshots (#1385)
- **Custom object support in `records_merge` with generic dry-run conflict planner** — extends `records_merge` beyond `deals`, `people`, and `companies` to accept custom workspace object slugs using a conservative generic conflict planner that flags every differing non-empty attribute and empty-primary fill for explicit `keep_from_leftover`/`skip_leftover_attributes` decisions while preserving `dry_run: true` default, `confirm: true` + `plan_fingerprint` re-diff gating, native `POST /v2/objects/{object}/records/merge`, and fail-closed refusal on non-object resources (`tasks`, `lists`, `notes`, `records`) (#1384)

## [2.3.0] - 2026-12-06

**TL;DR for Users**: Completes full P2 public-API parity with the official Attio MCP server (80 canonical tools): adds Saved Views CRUD across objects and lists (`views_*`), Attio Beta Activities and Activity Records (`activities_*`, `activity_records_*`), cross-object fuzzy search (`records_fuzzy_search`), workspace-wide and custom-object `notes_list`, comment create/delete (`comments_create`, `comments_delete`), and list-entry single lookup, atomic upsert, and deals/custom-object support (`list_entries_get`, `list_entries_upsert`).

### Added

- **Saved Views CRUD tools across objects and lists (`views_list`, `views_get`, `views_create`, `views_update`, `views_delete`)** — unified by `target` (`objects` | `lists`) and `identifier` (object/list slug or UUID), with UUID pre-validation, accurate read/write/destructive annotations, non-retry mutation safety (P1), concise summaries, and Zod-validated `structuredContent` (#1375)
- **Attio Beta Activities and Activity Records tools (`activities_list`, `activities_get_attributes`, `activity_records_list`, `activity_records_get`, `activity_records_create`, `activity_records_update`, `activity_records_upsert`)** — exposes workspace activity schema discovery, lookahead cursor-paginated activity record queries, single-record lookup, and non-retrying create/update/upsert mutations with `MCP_PROTECTED_FIELDS` enforcement, human-readable summaries, and Zod-validated `structuredContent` (#1374)
- **Cross-object fuzzy search (`records_fuzzy_search`) and workspace-wide / custom-object `notes_list`** — adds `records_fuzzy_search` backed by Attio's native `POST /v2/objects/records/search` (searching across standard and custom objects with normalized matches, honest 25-result cap, untrusted CRM text framing, and validated `structuredContent`), and makes `resource_type` and `record_id` optional in `notes_list` so agents can list workspace-wide notes (`GET /v2/notes`) or notes on custom objects (#1378)
- **List entry single lookup and native upsert (`list_entries_get`, `list_entries_upsert`) plus deals/custom-object support** — adds `list_entries_get` (`GET /v2/lists/{list}/entries/{entry_id}`) and `list_entries_upsert` (`PUT /v2/lists/{list}/entries`) with UUID pre-validation, readable summaries, validated `structuredContent`, and `MCP_PROTECTED_FIELDS` enforcement, and lifts the `companies`/`people`-only restriction on `list_entries_add` and `list_entries_manage` so `deals` and custom object slugs work (#1377)
- **Comment create and delete tools (`comments_create`, `comments_delete`)** — adds `comments_create` (`POST /v2/comments`) for replying to an existing `thread_id` or starting a new thread on a record (`object` + `record_id`) or list entry (`list` + `entry_id`), and `comments_delete` (`DELETE /v2/comments/{comment_id}`) with UUID pre-validation, `destructiveHint: true`, non-retry mutation safety, and validated `structuredContent` (#1376)

## [2.2.0] - 2026-12-05

**TL;DR for Users**: Adds MCP-boundary write governance (`MCP_READ_ONLY_MODE` and `MCP_PROTECTED_FIELDS`), compound read-only briefing tools (`account_brief`, `deal_brief`, `person_brief`), and workspace object/list schema discovery (`objects_list`, `objects_get`, `lists_get_attributes`, plus custom object and list option/status lookups).

### Added

- **Read-only workspace object and list schema discovery tools (`objects_list`, `objects_get`, `lists_get_attributes`)** — expose `GET /v2/objects` (`objects_list`) and `GET /v2/objects/{object}` (`objects_get`) so agents can discover standard and custom workspace objects with `object_id`, `api_slug`, `singular_noun`, and `plural_noun`, plus `lists_get_attributes` (`GET /v2/lists/{list}/attributes`) for inspecting configured list attributes with read-only/idempotent annotations and validated structured output (#1373)
- **Compound read-only briefing tools (`account_brief`, `deal_brief`, `person_brief`)** — fan out across Attio endpoints in parallel with bounded concurrency to return one token-budgeted human-readable summary plus validated `structuredContent` (record details, linked people/deals/company, interaction timestamps, recent notes, open-first threads, and recent meetings/call recordings). Surfaces partial constituent failures explicitly via `partial` and `section_errors` rather than returning silent empty arrays, validates UUIDs before calling Attio, and frames all CRM-authored text as untrusted data (#1382)
- **MCP-boundary write governance (`MCP_READ_ONLY_MODE` and `MCP_PROTECTED_FIELDS`)** — adds operator-configured write controls enforced at discovery and dispatch before any upstream Attio request across both local stdio and Cloudflare Worker HTTP deployments. `MCP_READ_ONLY_MODE=true` filters `tools/list`, `capabilities_get`, and `attio://catalog/capabilities` to read-only tools (`readOnlyHint: true`, `mode: "read-only"`) and rejects non-read-only calls (including v1 call-only aliases). `MCP_PROTECTED_FIELDS` blocks mutations touching global or object-scoped field slugs (e.g. `owner,companies.owner,deals.arr,people.email_addresses`) across single writes, scoped writes, upserts, batches, merges, notes, and list-entry mutations, returning non-retryable structured `PERMISSION_DENIED` policy errors without leaking field values or secrets (#1383)

### Changed

- **`records_get_attribute_options` now supports custom object slugs and list identifiers across both `/options` and `/statuses`** — accepts workspace-discovered custom object slugs as well as `resource_type: "lists"` with `list_id`, automatically querying select `/options` and status `/statuses` endpoints while preserving `403`/`404` error statuses (#1373)

### Fixed

- **List attribute discovery now calls `GET /v2/lists/{list}/attributes` instead of invalid `/lists/attributes`** — removed the invalid path and silent 3-field hardcoded fallback in `src/objects/lists/attributes.ts` so upstream `403`/`404`/network errors propagate truthfully (#1373)

## [2.1.0] - 2026-12-05

**TL;DR for Users**: Activates modern MCP `2026-07-28` serving alongside legacy compatibility, switches resource discovery to a zero-CRM-call static catalog, extends `records_merge` to people and companies, adds thread/comment lookup, full note body retrieval/update, and `workspace_identity_get`, makes list responses concise and resilient to `429` limits, and consolidates the Cloudflare Worker onto `@modelcontextprotocol/server`, `@cloudflare/workers-oauth-provider`, and shared cross-replica cursor keys.

### Added

- **Full note body retrieval and note update tools** — added `notes_get` (call-only alias `get_note_body`) backed by `GET /v2/notes/{note_id}` for read-only full note body retrieval (with UUID pre-validation, untrusted CRM body delimiting, and structured `{ data }` output) and `notes_update` (call-only alias `update_note`) backed by `PATCH /v2/notes/{note_id}` for updating note `title` and/or `content` with `plaintext`/`markdown` format support, clear validation/recovery hints, and non-retrying mutation safety (#1192)
- **Read-only workspace identity lookup (`workspace_identity_get`)** — calls Attio's `GET /v2/self` endpoint to return a strict, allowlisted projection of active workspace context (`active`, `workspace_id`, `workspace_name`, `workspace_slug`, `authorized_by_workspace_member_id`, `token_level`, token metadata, and parsed `scopes`) without exposing raw credentials or secrets, so local and remote OAuth users can verify the active Attio account and workspace before writes. Documents that Attio REST API v2 does not expose a dedicated teams endpoint (teams are only exposed via workspace-token SCIM `/scim/v2/Groups`) (#1190)
- **Extend `records_merge` (`merge_records`) to `people` and `companies` with per-object safety policies** — lifts the deals-only restriction on `records_merge` so agents can dry-run and merge `deals`, `people`, and `companies` through Attio's native `POST /v2/objects/{object}/records/merge` endpoint while keeping `dry_run: true` default, `confirm: true` + `plan_fingerprint` re-diff gating, and HTTP 202 wait semantics. Adds per-object dangerous-fill and linked-mismatch policies (`people`: `email_addresses` uniqueness handling, `company` enrichment-override & mismatch gating, synced interaction portability; `companies`: `domains` uniqueness & `name` keep-primary gating, `team`/`associated_deals` mismatch gating) and fails closed on unsupported objects (`tasks`, `lists`, `notes`, `records`, custom objects) (#1268)
- **Score-aware 429 backoff and adaptive pagination for list-heavy reads** - Centralized `429` and `Retry-After` header parsing (delta-seconds and HTTP-date, clamped to bounded limits) with jittered exponential backoff in `src/api/operations/retry.ts` while preserving non-retry safety for uncertain mutations. List-heavy read flows (`getLists`, `getListEntries`, `filterListEntries`, `advancedFilterListEntries`, `filterListEntriesByParent`, `getRecordListMemberships`) now honor `Retry-After`, apply jitter, and step down high-cost page sizes into smaller sequential chunks or honestly disclose `truncated: true` when a bounded directory page is reduced (#1149)
- **Read-only thread and comment lookup tools (`threads_list`, `threads_get`, `comments_get`)** — retrieve Attio record and list-entry discussion threads and individual comments with normalized author, timestamps, plaintext content, resolution status, and parent entity references, lookahead-verified cursor pagination on thread lists, sealed cursor pagination on thread comments, and read-only/idempotent tool annotations (#1150)
- **Deployment-owned shared cursor keyring for HTTP replicas** — HTTP/Worker serving now accepts a deployment-bound `CURSOR_KEYRING` (`activeKeyId` + up to 4 previous keys for rotation overlap) and derives independent 256-bit AEAD sealing and HMAC scope-fingerprinting keys per key ID via HKDF-SHA256 bound to the deployment identifier. Separate HTTP replicas and restarted Workers can continue each other's valid cursors while retaining tenant/operation/resource/filter/sort/page-size/expiry/tamper checks and fresh upstream authorization; missing or invalid HTTP cursor keyrings fail explicitly with HTTP `503` rather than minting unusable replica-local tokens. Stdio serving keeps ephemeral process-local cursor keys as its default (#1321)
- **Native stdio serving activates the 2026-07-28 MCP wire contract alongside legacy compatibility** — `dist/cli.js` now serves via `@modelcontextprotocol/server/stdio`'s `serveStdio` entry and the shared `createServer` factory, supporting `server/discover`, direct modern requests with `io.modelcontextprotocol/` `_meta` envelopes, `resultType: "complete"` discriminators, `resources/templates/list`, and `ttlMs`/`cacheScope` cache hints (with credential-sensitive CRM resources starting `private` with `0` TTL and retry-parameter requests non-cacheable) while keeping legacy `initialize` clients fully functional (#1316)

### Changed

- **List and list-entry tool responses now include concise agent-readable summaries** — `lists_list`, `lists_get`, `list_entries_list`, `list_entries_filter` (and deprecated filter variants), `list_entries_manage` (and add/update/remove variants), `records_get_list_memberships`, `lists_create`, and `lists_update_configuration` format `content[1]` as human-readable summaries (names, slugs/IDs, parent records, key fields, filter/action context, and pagination hints with sensitive-key redaction) instead of raw JSON blobs while preserving validated `structuredContent` and `MCP_TEXT_RESULTS=false` opt-out (#1193)
- **Cloudflare Worker consolidates generic OAuth 2.1 endpoint ownership onto `@cloudflare/workers-oauth-provider`** — replaces the hand-rolled discovery, DCR, token exchange, and bearer-validation handlers with Cloudflare's pinned `@cloudflare/workers-oauth-provider@1.4.0` while retaining Attio-specific upstream sign-in, per-client framed-protected consent, and redirect URI allowlisting as application adapters (`src/attio-oauth-adapter.ts`). Pre-consolidation AES-256-GCM KV sessions remain readable only during an explicit compatibility window (`LEGACY_SESSION_COMPAT_UNTIL`, default `2027-06-30T00:00:00Z`) via `src/legacy-session-compat.ts` and are never issued through the retired flow; outer-boundary exact `Origin` validation, encrypted upstream token storage, log redaction, and request-local concurrency isolation remain preserved (#1319)
- **Cloudflare Worker now routes MCP traffic through `@modelcontextprotocol/server`'s `createMcpHandler` and the shared `createServer` factory** — replaces the separate manual JSON-RPC dispatcher with the maintained web-standard HTTP handler supporting stateless `2026-07-28` direct discovery/calls (with `MCP-Protocol-Version`, `Mcp-Method`, and `Mcp-Name` validation and no `Mcp-Session-Id`), stateless legacy compatibility, exact `Origin` validation at the outer request boundary (including `OPTIONS` preflight `403` rejection and `ALLOWED_ORIGINS` configuration), and full shared tool/resource/prompt parity while preserving independent OAuth bearer session enforcement (#1317)
- **Resource discovery is now static and CRM-independent instead of eagerly enumerating workspace records** — `resources/list` publishes the deterministic static capabilities and schema catalog (`attio://catalog/capabilities`) derived from the active mode's permitted tool descriptors, and `resources/templates/list` advertises addressable URI templates (`attio://companies/{id}`, `attio://people/{id}`, `attio://lists/{id}`) without calling Attio or requiring credentials. Use explicit paged tools (`records_search`, `lists_list`) to browse workspace records, then read authorized `attio://` URIs directly. Static discovery and static catalog reads emit `cacheScope: "public"` with a 60s TTL on 2026-07-28 connections, while CRM record/list reads remain `cacheScope: "private"` with `ttlMs: 0` and fresh authorization checks (#1320)
- Advertise only implemented server capabilities (`resources`, `tools`, `prompts` without unimplemented `prompts.listChanged`) and preserve reserved protocol fields (`_meta` trace metadata, `inputResponses`, `requestState`) outside business/CRM tool arguments, including through legacy loose-argument normalization (#1316)

## [2.0.1] - 2026-12-04

**TL;DR for Users**: List creation and company, person, and timeframe searches now send requests Attio accepts.

### Fixed

- Supply the required slug and member-access fields when creating a list (#1148, #1353)
- Use valid Attio filters for company and person relationships and route timeframe searches through the date query API (#1353)

## [2.0.0] - 2026-12-04

**TL;DR for Users**: Find meetings from CRM records, open copied Attio call links, and read timestamped transcripts. This major release also introduces resource-first tool names and removes older legacy tools. See the [migration guide](docs/MIGRATION-GUIDE.md#migration-2-legacy-tools--universal-tools-1022) before upgrading.

### Added

- **Tool capability discovery is now answerable without trial calls** — `capabilities_get` publishes the permitted capability manifest from the same registry `tools/list` reads: for every advertised tool, its input/output schemas plus action, supported resource types (including discovered custom-object slugs), read-only/destructive/idempotent flags, credential requirement, pagination kind and cap, and guidance on capability, boundaries, limits, and recovery. `aaa-health-check` returns the same permitted set for its mode, projected to its operation sections, so a search-only client can choose tools without widening its allowlist. Both surfaces are static: no Attio call, no credential, no credential material in output or logs. A listed tool is configured, not granted — authorization is still enforced on every call. See [capability discovery](docs/universal-tools/api-reference.md#capability-discovery-capabilities_get-u7)

- Read-only Attio meeting, call recording, and transcript tools with copied call links and paginated speech (#1151, #1152, #1351)

- `bun run cleanup:test-data:lists` previews tagged lists. Attio does not expose list deletion through its public API.
- Unit coverage for the cleanup fetchers, creator filter, deleter endpoint routing, and the mass-deletion safety gate (`test/scripts/cleanup-resources.test.ts`, `test/scripts/cleanup-safety-gate.test.ts`)

### Changed

- **Default tools advertise one resource-first catalog** — names such as `records_search`, `records_create`, `lists_list`, `workspace_members_get`, and `diagnostics_get`. Prior default names (`search_records`, `get-lists`, and the rest of the map in `src/constants/tool-names.ts`) remain call-only aliases through v2.x, are omitted from `tools/list`, and are removable in v3.0.0. `MCP_DISABLE_TOOL_ALIASES=true` makes those prior names fail. Removed historical aliases (`search-records`, `create-record`, `records_search_batch`, and the other pre-v2 names in that file) do not resolve. `search`, `fetch`, and `aaa-health-check` are unchanged
- **Every default tool now returns validated structured results** — list, workspace-member, diagnostic, and connector tools join the shared boundary; see the [result contract](docs/universal-tools/developer-guide.md#structured-surface-coverage-v2-boundary-d) and [client migration checklist](docs/MIGRATION-GUIDE.md#updating-a-client)
- Universal read, metadata, interaction, and batch tools now return validated structured results; batch searches retain ordered query outcomes and item failures — see the [result contract](docs/universal-tools/developer-guide.md#structured-universal-reads-and-batches-v2-boundary-c)
- **Cleanup script refactored into focused modules** — the 680-line `scripts/cleanup/index.ts` entry point is now a 55-line wrapper over `core/` (cli, preflight, orchestrator, resources, main), `processors/`, and `utils/`; per-resource fetch/filter/delete logic shares one safety pipeline (API-token filter → pattern filter → dry-run /tmp reports → batch delete) (#620)

### Fixed

- Search requests now reject unsupported query/filter/sort combinations before upstream work, including aliases and batches; connector filter/sort/mode/field/match controls and object-record `list_membership` filters are rejected rather than ignored; note and activity body searches no longer substitute unrelated results, and update hints consistently indicate that values can be replaced (#1313)
- Connector search preserves query-only calls by searching companies, people, and lists by default (also `type=all`); explicit task queries fail validation before upstream work instead of returning unfiltered tasks (#1313)

- **Cloudflare Worker runs tenants' tool calls concurrently with request-local credentials** — each call uses only its own session's Attio credential; the Worker no longer swaps `ATTIO_API_KEY`/`ATTIO_ACCESS_TOKEN` in the process environment or serializes every call behind one lock, so a slow tenant no longer stalls others. A request context with no usable credential now fails instead of falling back to the host environment or a cached client, and continuation cursors and attribute caches bind to the same active principal
- **Cloudflare Worker preserves structured tool results** — HTTP clients receive the shared validated `structuredContent`, connector content, and nonretryable execution-error envelopes instead of losing machine-readable outcomes during serialization (#1312)
- Resource reads now return sanitized protocol errors for invalid, missing, or inaccessible resources; resource discovery fails on upstream errors or unproven bounded completeness instead of returning a misleading partial catalog, and rejects unsupported cursors

- **Stdio server no longer stays resident after the client closes stdin** — the performance tracker's cache-cleanup interval was registered as a ref'd timer, so an abandoned server kept its event loop open indefinitely and lingered as an orphan process; the interval now releases its hold on the loop while still firing on schedule. A client that never closes the pipe still leaves the server running (#1288)
- **Test-data cleanup reads lists through `GET /v2/lists`** and reports unsupported notes cleanup without calling a nonexistent object slug (#620)

### Removed

- Removed the legacy resource-specific tool surface; all deployments now register the v2 catalog. See the [migration guide](docs/MIGRATION-GUIDE.md#migration-2-legacy-tools--universal-tools-1022) for removed names, payload migration, and the obsolete flag (#1022)

## [1.8.0] - 2026-09-08

**TL;DR for Users**: Agents can now configure Attio list sharing (workspace and member-level access) directly through the list tools, and get error guidance that distinguishes plan limits from permission failures. (#1148)

### Added

- **`upsert_record` universal tool** — idempotent create-or-update by exact attribute match (email, domain, or any unique slug) with `dry_run`, `create_if_missing`, and ambiguous-match protection that reports candidate record ids without writing, preventing duplicate records in enrichment and sync workflows (#1191)
- **List access controls are now first-class tool inputs** — `create-list` and `update-list-configuration` accept `workspace_access` and `workspace_member_access` directly, with client-side shape validation, the create-time full-access-grantee invariant, and a `plan_gating` error category that distinguishes Attio 403 `billing_error` (plan limit) from `insufficient_scopes` (permission) failures (#1148)
- **List tool errors carry a structured `error_category`** in the response payload (plus `status`/`validation` flags) so agents can branch programmatically instead of parsing prose (#1148)

### Changed

- **Supplying list access controls both as first-class params and inside the `attributes` bag is now rejected** with `unsupported_input` instead of resolving by merge order (#1148)
- **List create/404/400 errors surface as `AttioApiError`** with the HTTP status and allow-listed Attio error fields (raw response bodies are no longer forwarded to error serializers) (#1148)

### Fixed

- **Install scripts are now source-safe** — `install-claude-desktop.sh` runs its installer flow only when executed, not when sourced, so function-level tests and shell sourcing no longer trigger a live install run
- **List 403 errors keep their Attio error code** — `createList`/`updateList` no longer flatten 403 responses into message-only errors, so agents get plan-upgrade or token-scope guidance instead of "Retry the operation"; client-side access validation failures are likewise categorized as `unsupported_input` instead of unexpected API failures (#1148)
- **Deal stage titles with `>` are preserved** — `InputSanitizer` no longer strips standalone angle brackets, so values like `Not Qualified (MQL > SQL)` reach Attio byte-for-byte, and an explicit update with an invalid stage now returns an error instead of silently falling back to `ATTIO_DEFAULT_DEAL_STAGE` (#1277)

## [1.7.0] - 2026-08-25

**TL;DR for Users**: Safe deals-only `merge_records`, Cloudflare remote MCP sessions that no longer drop after an hour, and tenant/OAuth security hardening.

### Added

- **`merge_records` universal tool** — dry-runs a deals-only leftover-versus-live field plan, then requires explicit confirmation and the dry-run fingerprint before patching, clearing, and native-merging into a new survivor record (#1264)

### Fixed

- **Date-parser relative ranges are host-timezone stable** — `parseRelativeDate` now uses UTC calendar helpers (aligned with `timeframe-utils`), so week/month fixtures no longer flip under Asia/Tokyo and similar offsets (#1253)
- **Cloudflare Worker remote MCP: connector dropped to `401` ~1 hour after connecting** (`examples/cloudflare-mcp-server`). Sessions now use a 30-day lifetime when Attio omits `expires_in`, and an unresolved session token returns `401`/re-authenticate instead of being forwarded to Attio (#1241)

### Security

- Isolate Attio client, search, task, and note caches per request/tenant so credentials and results cannot leak across sessions (#403)
- Block list mutations through generic CRUD, require `note_id` validation on note write/delete, restore batch operation safety limits, and mark `manage-list-entry` as a write tool
- Stop forwarding unresolved Cloudflare session tokens and isolate Worker tool auth per request; validate OAuth callback state and escape user-controlled callback HTML (#1241, #1243)
- Sanitize create/API error logging so raw Axios payloads are not serialized into client responses
- Harden GitHub Actions, Claude, and publish workflows against untrusted PR/issue context and over-scoped credentials

## [2026-06-16] - Daily Update

### Changed

- Migrated alias imports across dispatcher operations, create strategies, update strategies, and test files for improved import consistency (#745)

## [1.6.1] - 2026-05-14

**TL;DR for Users**: New dedicated list configuration tools, npm provenance for supply chain verification, and Docker build fix.

### Added

- **`create-list` tool** (#1195, #1196) - Dedicated list creation with template expansion (`sales_pipeline`, `recruiting_tracker`, `support_queue`), parent-object validation against workspace objects, and dry-run preview
- **`update-list-configuration` tool** (#1195, #1196) - Dedicated list update with immutable field detection (rejects `parent_object` changes), dry-run preview, and categorized error guidance
- Shared `ListConfigurationValidator` for parent-object validation, immutable field detection, template expansion, and error categorization — consumed by both dedicated tools and universal create/update strategies (#1195)
- **npm provenance publishing** — every release is now cryptographically linked to the GitHub Actions build and source commit via Sigstore, enabling supply chain verification with `npm view attio-mcp --json | jq .attestations`
- `.npmrc` with `save-exact` and `strict-peer-dependencies` for safer installs

### Changed

- Universal list create and update paths now validate `parent_object` and detect immutable fields before API calls (#1195)
- List error categorization prefers HTTP status codes over fragile string matching (#1196)
- Docker build stage now uses `oven/bun:1` instead of `node:20-slim` for consistency with the project's package manager

## [1.6.0] - 2026-05-05

**TL;DR for Users**: This release makes common company and deal writes easier, completes universal record support for custom objects, and fixes workspace-member lookups returned by list tools.

### Added

- Scoped `create_company`, `update_company`, `create_deal`, and `update_deal` tools for high-frequency company/deal writes without manually selecting `resource_type` (#1175)

### Changed

- Maintenance updates for npm trusted publishing reliability and current runtime/dependency compatibility (#1172, #1178)

### Fixed

- Universal record tools now support config-discovered custom objects for details, create, update, and delete, matching existing search support (#1161)
- `get-workspace-member` now accepts valid `workspace_member_id` values returned by `list-workspace-members` (#1173, #1176)

## [1.5.0] - 2026-04-09

**TL;DR for Users**: This release adds record interaction history, expands search support for custom objects, and fixes several high-friction update, search, and validation issues across the Attio MCP server.

### Added

- **`get_record_interactions` tool** (#1116) - Retrieve interaction history for a record without leaving the MCP workflow

### Changed

- Search tools now accept config-discovered custom object slugs and preserve custom object labels in search output and errors (#1138)
- `update_record` is more forgiving with legacy payload shapes by accepting `data`, top-level field updates, JSON string updates, and normalized stage title/status inputs (#1099, #1100)

### Fixed

- Restored live timeframe search behavior for one-sided `created_at` and `last_interaction` queries, and made unsupported people/company `modified` timeframe requests fail clearly instead of returning misleading empty results (#1126)
- Fixed search translation regressions that could block valid queries from reaching Attio (#1131)
- Hardened people/company relationship validation so direct IDs, nested references, and array-based company payloads consistently trigger company existence checks during people updates (#1125, #1129, #1130)
- Fixed task creation so `linked_records` are passed through correctly and deal updates no longer fail on valid status values such as `MQL` (#1098, #1109)
- Increased response size handling for bulk search results from 40 KB to 500 KB to avoid truncating larger result sets (#1110)
- Redacted credential-derived metadata from Smithery diagnostics and hardened internal debug logging so runtime troubleshooting no longer exposes secret-derived details (#1141, #1142, #1147, #1169, #1170)

## [1.4.1] - 2026-01-28

### Added

- **UniversalRecord type guards** (#1073) - Type discrimination functions for list/record handling
  - `isAttioRecord()`: Check if record has values wrapper (companies, people, deals, tasks)
  - `isAttioList()`: Check if record has list_id in id object
  - `getRecordId()`: Extract record_id or list_id based on type
  - Foundation for enforcing UniversalRecord type across universal tools
  - Re-exported from `@/handlers/tool-configs/universal/core/utils` for convenience

### Changed

- **Consolidated list filter tools (5 → 1)** (#1069) - Part of Issue #1059 list tools consolidation (11 → 4 tools)
  - Enhanced `filter-list-entries` with 4 auto-detected parameter modes
  - Deprecated tools (removal in v2.0.0): `advanced-filter-list-entries`, `filter-list-entries-by-parent`, `filter-list-entries-by-parent-id`
  - Full backward compatibility maintained
- **Consolidated list entry management tools (3 → 1)** (#1075) - Part of Issue #1059 list tools consolidation (11 → 4 tools)
  - Enhanced `manage-list-entry` with 3 auto-detected parameter modes
  - Deprecated tools (removal in v2.0.0): `add-record-to-list`, `remove-record-from-list`, `update-list-entry`
  - Full backward compatibility maintained
- **List tools consolidation complete** (#1071) - Part of Issue #1059 list tools consolidation (11 → 4 tools)
  - Added runtime deprecation warnings for 8 legacy list tools
  - Comprehensive migration guide at `/docs/migration/v2-list-tools.md`
  - Updated tool count: 11 → 4 (64% reduction achieved)
- **Smithery references temporarily removed** (#1097) - Smithery changed their deployment model to require external hosting
  - Removed Smithery badge from README
  - Updated installation tiers (Tier 1-3 instead of 1-4)
  - ChatGPT users should use Cloudflare Worker deployment
  - Will be restored when Cloudflare Worker hosting is set up for Smithery

### Fixed

- Universal tools (`search_records`, `get_record_details`) now return proper list format matching list-specific tools (#1068)
- Universal update/search flows now preserve list-native shapes across the UniversalRecord union (#1073)
- `update_record` now accepts legacy `data` payloads, wraps top-level field updates into `record_data`, parses JSON string updates, and normalizes status/title inputs for stage updates (#1099)
- `update_record` input normalization now uses immutable transformations to prevent shared state mutations (#1100)
- MCP Registry publishing workflow schema version and re-publish errors (#1066)
- Operations playbook validation tests now work across all workspaces via dynamic attribute discovery (#973, #1081)

## [1.4.0] - 2025-12-29

**TL;DR for Users**: New workspace skill generator, better select field handling, MCP-compliant tool naming. **No action needed** - old tool names still work via backward-compatible aliases until v2.0.0 (Q1 2026). See [Migration Guide](./docs/MIGRATION-GUIDE.md) for future planning.

### Added

- **Workspace Schema Skill Generator** (#983) - Auto-generate Claude Skills from Attio workspace schemas
  - New CLI command `attio-discover generate-skill` for generating workspace schema documentation
  - Supports companies, people, and deals (Phase 1 objects) with experimental support for custom objects
  - Three output formats: Claude Skill (SKILL.md + resources/), Markdown (single file), and JSON
  - Prominent Display Name ↔ API Slug mapping tables to address #1 LLM error source
  - Select/status option values with 20-item truncation and "(+N more)" indicators
  - Complex type structure documentation (location, personal-name, phone-number, email-address)
  - Multi-select, unique, and required field indicators for accurate attribute usage
  - ZIP packaging support (--zip flag) for easy Claude desktop upload
  - Graceful error handling with partial data generation when individual objects fail
  - Handlebars-based templating for clean separation of logic and presentation
  - Security validation prevents directory traversal attacks
  - Comprehensive unit tests for all services (45 tests total)

- **Universal Usage Guide Skill** (#1018) - Hand-crafted skill for workflow patterns and error prevention
  - Universal workflow patterns (Find or Create, Batch Update, Pipeline Movement, Data Enrichment)
  - Golden Rules error prevention system (read-only fields, multi-select arrays, data types, UUID validation)
  - Complete MCP tool reference with signatures and examples for all tools
  - Integration patterns for deals pipeline, list-based organization, lead qualification, bulk import
  - Object-agnostic design supporting companies, deals, people, lists, and custom objects
  - Cross-references to attio-workspace-schema skill for workspace-specific details
  - Two-skill architecture: Schema skill (WHAT) + Usage skill (HOW)

- **Select-field Transformer** (#1019, #1029) - Quality-of-life enhancement for select field values
  - Case-insensitive title matching: `"potential customer"` → `"Potential Customer"`
  - Partial matching support: `"Potential"` → `"Potential Customer"`
  - Better error messages listing valid options with suggestions
  - UUID pass-through support (no API lookup needed)
  - 5-minute TTL caching to minimize API calls
  - Consistent UX with existing status-transformer

- **`records_get_attribute_options` tool** (#975) - Get valid options for select, status, and multi-select attributes
  - Prevents "Cannot find select option" errors by showing available options upfront
  - Works with companies, people, deals, and custom objects
  - Returns option titles, IDs, and active/archived status

- **Comprehensive FieldPersistenceHandler tests** (#984) - 50 new unit tests
  - Optional actualRecord parameter behavior (10 tests)
  - Verification modes: disabled, warn-only, strict (15 tests)
  - Semantic vs cosmetic mismatch filtering (15 tests)
  - Integration with UpdateValidation (10 tests)
  - Increases total test count from 2973 to 3026 (+53 tests)

- **Configurable skill generator option fetch delay** (#1015, #1024) - New `--option-fetch-delay` flag to tune rate limiting between option fetches

- **Attio skill generator meta-skill** (#1020, #1024) - Meta-skill for generating workspace schema documentation

- **Phone validation to @attio-mcp/core** (#951, #964) - Extracted phone number validation into dedicated package
  - New `@attio-mcp/core` package with phone validation utilities
  - E.164 format support with international dialing code parsing
  - Reusable validation logic for phone number attributes across the codebase

### Changed

- **Extract search services from UniversalSearchService** (#935, #974) - Improved search architecture and maintainability
  - Created dedicated strategy classes: CompanySearchStrategy, PeopleSearchStrategy, NoteSearchStrategy, TaskSearchStrategy
  - Extracted common search patterns into BaseSearchStrategy abstract class
  - Reduced code duplication and improved testability
  - Better separation of concerns for resource-specific search logic

- **Transformation type rename** (#1055) - Renamed transformation type for clarity
  - Renamed `select_title_to_id` to `select_title_to_array` to better reflect array-based format
  - Maintains consistency with Attio API's array-based select field expectations

- **Tool alias system refactoring** (#1041) - Simplified and improved maintainability of the tool alias system
  - Created `src/constants/tool-names.ts` with type-safe tool name constants and `ToolName` type
  - Refactored `src/config/tool-aliases.ts` to use data-driven pattern-based alias generation
  - Created `test/utils/tool-assertions.ts` with reusable assertion helpers for tool validation
  - Refactored consistency tests to use assertion helpers, improving readability and reducing duplication
  - All 29 aliases remain fully functional with 100% backward compatibility

- **MCP-compliant tool naming** (#1039) - All universal tools now use `snake_case`, verb-first naming
  - Universal search/metadata tools: `records_search` → `search_records`, `records_get_details` → `get_record_details`, etc. (12 tools)
  - CRUD tools: `create-record` → `create_record`, `update-record` → `update_record`, `delete-record` → `delete_record`
  - Note tools: `create-note` → `create_note`, `list-notes` → `list_notes`
  - Debug tool: `smithery-debug-config` → `smithery_debug_config`
  - Tool descriptions now use natural language sentences instead of pipe-separated labels
  - Aligns with MCP ecosystem standards (Desktop Commander, SEP-986, official MCP docs)
  - Old names continue to work via dual alias support (both old `noun_verb` and `kebab-case` formats)
  - See `docs/MIGRATION-GUIDE.md` for complete migration table

- **Refactored UniversalUpdateService** (#984) - Reduced from 831 to 691 lines (-17%) by extracting focused modules
  - Created MetadataResolver for centralized metadata fetching (eliminates 40-60% duplicate API calls)
  - Created UpdateOrchestrator for clean strategy dispatch separation
  - Created FieldValidationHandler for validation with display name resolution
  - Created FieldPersistenceHandler for post-update verification

- **Unified verification API** (#984) - Single entry point for field persistence verification
  - UniversalUpdateService now routes through FieldPersistenceHandler.verifyPersistence
  - Eliminates duplicate semantic filtering logic (47 lines removed)
  - FieldPersistenceHandler.verifyPersistence now accepts optional actualRecord parameter
  - Verification results surfaced in UpdateMetadata.fieldVerification (verified status + discrepancies)
  - Renamed ValidationResult → UpdateMetadata for clarity (3 competing interfaces reduced to distinct purposes)

- **Standardized environment variables** (#984) - Consistent verification configuration
  - UpdateValidation now uses ENABLE_FIELD_VERIFICATION (deprecated SKIP_FIELD_VERIFICATION)
  - Both variables supported for backward compatibility with deprecation notice

- **Improved MetadataResolver error handling** (#984, #1006) - Better error handling for critical failures
  - Re-throws critical authentication errors (401, 403, Unauthorized, Forbidden)
  - Re-throws schema validation errors for immediate failure visibility
  - Graceful degradation with empty metadata for non-critical transient errors
  - Prevents silent masking of authentication and validation failures

- **Consolidated metadata fetching** (#984, #1006) - Single API call per resource type per request
  - MetadataResolver provides single source of truth for attribute metadata
  - Value transformer receives metadata via context to avoid duplicate fetch
  - Reduces API calls and improves performance

- **Extended display name resolution** (#984) - User-friendly field names now work in create/update operations
  - Can use "Deal stage" instead of "stage" in all operations (not just attribute_options)
  - FieldValidationHandler automatically resolves display names before validation
  - Integrated into both UniversalCreateService and UniversalUpdateService

- **Added TTL to metadata caches** (#984) - All metadata caches now expire after 5 minutes
  - Value transformer migrated to CachingService with DEFAULT_ATTRIBUTES_CACHE_TTL
  - Status transformer uses timestamp-based expiration with lazy eviction
  - Prevents stale data while maintaining performance benefits

- **Enhanced attribute error messages** (#975) - Better guidance when API requests fail
  - Levenshtein distance suggestions for misspelled attribute names (threshold ≤3 edits)
  - Field alias mapping converts common mistakes automatically (`linkedin_url` → `linkedin`)
  - Select/status errors now show valid workspace-specific options
  - Error messages include `records_discover_attributes` hint for discovery

- **Expanded valid field lists** (#975) - Validators now accept more standard Attio attributes
  - Companies: `team_size`, `founded_at`, `headquarters`, `crunchbase`, `instagram`, `angellist`, etc.
  - People: `primary_email_address`, `primary_phone_number`, `avatar_url`, `timezone`, `instagram`, etc.

- **Location field auto-normalization** (#987) - Incomplete location objects now auto-fill missing fields
  - Attio requires all 10 location fields (`line_1`-`line_4`, `locality`, `region`, `postcode`, `country_code`, `latitude`, `longitude`) even if null
  - Transformer auto-fills missing fields with `null` to prevent validation errors
  - Common aliases supported: `street`→`line_1`, `city`→`locality`, `state`→`region`, `zip`→`postcode`, `lat`→`latitude`

- **Refactored select array handling** (#1030) - Normalized select array data structures for consistency

- **Removed unused normalizeLocation function** (#1030) - Cleaned up unused code to reduce technical debt

- **Error handling refactoring** (#1001) - Extracted validation enhancers for improved code organization and maintainability
  - Extracted required-fields enhancer (Step 1/6)
  - Extracted uniqueness enhancer (Step 2/6)
  - Extracted attribute-not-found enhancer (Step 3/6)
  - Extracted final 3 enhancers (Steps 4-6/6)

### Fixed

- **Note content line breaks preserved** (#1052) - Fixed line breaks being stripped from note content during sanitization
  - Preserved leading indentation for nested Markdown (bullet lists, code blocks)
  - Added `sanitizeMultilineString()` for content-heavy fields while maintaining XSS security
  - Supports all multiline fields: content, content_markdown, content_plaintext, description, body, notes
  - Enhanced `create_note` tool description with markdown formatting guidance
  - **Action**: Re-generate workspace schema skills to get updated note formatting documentation

- **People search results display** (#1051) - Fixed people search showing "Unnamed" instead of actual names
  - Updated `getAttributeValue()` to handle `personal-name` attributes with `full_name`, `first_name`, `last_name` fields
  - Added fallback support for `formatted` attribute values
  - Maintains backward compatibility with standard `value` attributes

- **Select field persistence** (#1045) - Fixed silent API failures where select field updates returned 200 OK but didn't persist
  - Fixed `detectFieldType()` to return `'array'` for all select fields (single and multi-select)
  - Fixed select-transformer to use `["title"]` format instead of `["uuid"]` format (Attio silently rejects UUID arrays)
  - Added E2E test validating real API persistence with select fields
  - Resolves type mismatch validation errors and false-positive update confirmations

- **Deal creation** (#1043) - Accept stage titles + UTM fields and improve validation/error surfacing

- **Field persistence false warnings for status fields** (#995, #1011) - Resolved spurious warnings when updating status field values
  - Fixed unwrapArrayValue to properly handle both status and title field properties
  - Improved isStatusField detection to recognize stage and status field variations
  - Enhanced test coverage for status field update scenarios
  - Resolves confusing warnings after successful updates (e.g., "Sales Qualified" stage updates)

- **Enhance uniqueness constraint violation errors** (#990, #1000) - Better error messages for duplicate records
  - Searches for conflicting records and shows field name, conflicting value, and existing record ID
  - Provides actionable options: update existing, view details, or use different value
  - Integrated into handleCreateError() for companies and people records

- **Complex attribute validation** (#991) - Clearer validation and error messages for location, personal-name, and phone-number fields
  - Pre-validates complex types with actionable errors and examples before Attio API calls
  - Auto-fills missing location fields with nulls; enforces phone_number/original_phone_number and non-empty names
  - Enhanced CRUD error handling surfaces Attio validation_errors and select/status option hints

- **Record-reference fields now auto-format** (#997) - Automatic transformation to Attio's required format
  - String IDs like `company: "uuid"` are auto-converted to `[{target_object: "companies", target_record_id: "uuid"}]`
  - Fixes 400 errors when linking people to companies or associating people with deals
  - Supports legacy formats: `{record_id: "uuid"}`, `{id: "uuid"}`, incomplete objects
  - Target object inferred from field name (`company`→`companies`, `associated_people`→`people`)

- **Multi-select fields now accept single values** (#992) - Automatic array wrapping for multi-select attributes
  - Single values like `lead_type: "Inbound"` are now auto-converted to `["Inbound"]`
  - Works for all custom multi-select fields (e.g., `categories`, `inbound_outbound`, `regions`)
  - Fixes "Multi-select attribute expects an array" errors when using natural input format
  - Detects multi-select via Attio's `is_multiselect` flag (not just type name)

- **`records_get_attribute_options` now returns status options** (#987) - Fixed empty results for status attributes
  - Select endpoint returning empty `[]` now falls back to status endpoint
  - `deals.stage` and similar status attributes now return correct options
  - `attributeType` correctly identifies `'status'` vs `'select'` based on successful endpoint
  - Error messages include both select and status error details when both fail

- **Company location updates now work correctly** (#987) - Fixed "Expected an object, but got string" error
  - `processFieldValue` now preserves object-type fields (like `primary_location`) instead of converting to `[object Object]`
  - `formatAttributeValue` normalizes location objects with all 10 required Attio fields (nulls where missing)
  - Both company-specific (`updateCompany`) and universal (`update-record`) flows now work

- **Claude PR review dynamic import detection** (#1002, #1003) - Ring 1 scope now includes dynamically imported modules
  - Adds regex patterns for dynamic imports (`await import(...)`) in scope generator
  - Captures both relative (`../../path`) and `@/` alias dynamic imports
  - Pre-computes alias paths from full repo and outputs alias-resolutions.json
  - Adds prompt hardening to prevent "missing file" claims from sparse checkout limitations
  - Fixes false positive "missing dependency" errors when PR files use `await import('@/...')` or `await import('./...')`

- **PR review workflow path alias detection** (#977) - Fixed false positive "missing file" errors
  - Ring scope generator now detects `@/...` path alias imports (not just relative imports)
  - Resolves `@/services/utils/foo.js` to `src/services/utils/foo.ts` for Ring 1 inclusion

- **Daily changelog workflow authentication** (#1005) - Added claude_args with required tool permissions
  - Explicitly permits Read, Edit, Write for file operations
  - Allows Bash(git:\*) for branch/commit/push operations
  - Allows Bash(gh pr list:_), Bash(gh pr create:_) for PR operations
  - Allows Bash(date:\*) for branch naming
  - Ensures gh CLI has authentication inside Claude's Bash environment

- **SDK dependency pinning** (#1025, #1026) - Pinned @modelcontextprotocol/sdk to ~1.24.0 to ensure stability

### Deprecated

- **Old universal tool names** (#1039) - Removal: v2.0.0 (Q1 2026)
  - Old noun-verb snake_case format (e.g., `records_search`, `records_get_details`)
  - Old kebab-case format (e.g., `create-record`, `update-record`, `create-note`)
  - Use new verb-first snake_case names (e.g., `search_records`, `create_record`, `create_note`)
  - Dual aliases provide backward compatibility with deprecation warnings
  - Migration guide available in `docs/MIGRATION-GUIDE.md`

- **Legacy resource-specific tools** (#1022) - Removal: v2.0.0 (Q1 2026)
  - All resource-specific tools (`search-companies`, `create-person`, etc.) are deprecated
  - Use universal tools instead (`search_records`, `create_record`, etc.)
  - Legacy tools accessible via `DISABLE_UNIVERSAL_TOOLS=true` but emit deprecation warnings
  - See `docs/MIGRATION-GUIDE.md` for migration guide

## [1.3.6] - 2025-12-03

Documentation and testing infrastructure improvements for remote deployment support.

### Added

- **Install Script Test Suite** (#958) - Automated testing for bash install scripts
  - Tests for `install-claude-desktop.sh`, `install-cursor.sh`, `install-claude-code.sh`
  - Validates API key sanitization, config merging, prerequisite checks
  - Security tests for command injection prevention
  - Uses Vitest + Node.js child_process for bash function testing

- **E2E Remote Mode Troubleshooting Guide** (#958) - Remote-specific debugging documentation
  - Smithery deployment troubleshooting (scanner, OAuth, session issues)
  - Cloudflare Worker debugging (Error 1042, KV namespace, token encryption)
  - Network debugging tools and commands (`wrangler tail`, curl examples)
  - Local vs remote comparison table for common issues

### Changed

- **Remote Deployment Production Checklist** (#958) - Expanded from 12 to 28+ items
  - Added Cloudflare Worker-specific checklist with validation commands
  - Added Smithery-specific validation steps
  - Added rollback procedures for all deployment types
  - Added health check monitoring setup examples (Datadog, UptimeRobot, Prometheus)

## [1.3.5] - 2025-12-02

**Self-host your own remote MCP server** - Use Attio from Claude.ai, ChatGPT, or any remote MCP client without relying on third-party platforms.

This release addresses [Issue #928](https://github.com/kesslerio/attio-mcp-server/issues/928) by providing a **free, self-hosted alternative to Smithery** for remote OAuth MCP deployment. Deploy once to Cloudflare Workers (free tier) and access your Attio data from anywhere.

### Why This Matters

- **No third-party dependencies** - Your credentials stay on infrastructure you control
- **Works with any remote MCP client** - Claude.ai, ChatGPT, custom integrations
- **Completely free** - Cloudflare Workers free tier is more than sufficient
- **Global edge deployment** - Low latency from anywhere in the world

### Added

- **Self-hosted Remote MCP Server** ([docs](https://github.com/kesslerio/attio-mcp-server/tree/main/examples/cloudflare-mcp-server))
  - Full MCP protocol over HTTP - all 40+ Attio tools work remotely
  - OAuth 2.1 with PKCE for secure authentication
  - Encrypted token storage in Cloudflare Workers KV
  - Dynamic client registration for Claude.ai and ChatGPT
  - One-time deploy, works forever

- **`@attio-mcp/core` package** - Edge-compatible core library for custom deployments

### Security

- **OAuth security hardening**
  - Exact hostname validation prevents redirect attacks
  - One-time authorization codes (deleted after use)
  - Session token separation from auth codes

## [1.3.0] - 2025-12-02

OAuth access token support - enables delegated authentication for third-party integrations and Claude Desktop users who prefer OAuth over API keys.

### Added

- **OAuth access token support** (#928) - New `ATTIO_ACCESS_TOKEN` environment variable as alternative to `ATTIO_API_KEY`
  - Both authentication methods use identical Bearer token auth under the hood
  - Resolution order: `ATTIO_API_KEY` (config) → `ATTIO_ACCESS_TOKEN` (config) → `ATTIO_API_KEY` (env) → `ATTIO_ACCESS_TOKEN` (env)

- **Local OAuth helper script** (#928) - Interactive PKCE flow for obtaining tokens without hosted infrastructure
  - Run `npm run oauth:setup` to complete OAuth authorization flow
  - Run `npm run oauth:refresh` to refresh expired tokens
  - Tokens saved to `.env.local` for easy configuration

- **Cloudflare Worker OAuth template** (#928) - Self-hostable OAuth broker for teams
  - Full OAuth 2.1 + PKCE implementation at `examples/cloudflare-mcp-server/`
  - OAuth discovery endpoint, CORS support for Claude.ai
  - Deploy with `wrangler deploy`

- **OAuth documentation** (#928) - Comprehensive guide at `docs/guides/oauth-authentication.md`
  - Step-by-step OAuth app creation at build.attio.com
  - Token lifecycle and refresh guidance
  - Claude Desktop and Smithery configuration examples

### Changed

- **Improved 401 error messages** (#928) - Now includes OAuth-specific guidance for token expiration

## [1.2.2] - 2025-12-01

### Fixed

- **Critical: Added axios to production dependencies** (#917, #919) - Package failed on startup with `ERR_MODULE_NOT_FOUND` because axios was incorrectly placed in devDependencies instead of dependencies. This caused 100% failure rate for all users installing via npm.

- **CLI binary symlink resolution** (#916, #920) - `attio-mcp --help` and `--version` now work correctly when installed via npm global. The `isMain` check now resolves symlinks before path comparison, handling npm's symlink-based binary wrappers.

## [1.2.1] - 2025-11-28

### Changed

- **Clarified npm package name confusion** (#903) - Updated all documentation to clearly indicate correct package name
  - **Problem**: GitHub repository is named `attio-mcp-server`, but npm package is named `attio-mcp` (renamed in June 2025)
  - **Old package**: `attio-mcp-server@0.0.2` (abandoned, February 2025) - only 4 legacy tools
  - **Current package**: `attio-mcp@1.2.0` (actively maintained) - 34 universal tools
  - **Impact**: Users installing `npm install attio-mcp-server` got outdated v0.0.2 instead of current v1.2.0
  - **Solution**: Added prominent warnings in README and documentation about correct package name
  - **Note**: Old package owned by different npm user, cannot be deprecated by maintainers
  - **Result**: Clear installation instructions prevent users from installing wrong package

## [1.2.0] - 2025-11-03

This release introduces intelligent workspace member auto-resolution for actor-reference filtering, enabling natural filtering syntax with emails and names instead of requiring manual UUID lookups. The update includes critical fixes for filter transformation, client initialization, and exact matching behavior.

### Breaking Changes

- **Array equals operator rejected for reference attributes** (#904 Phase 2) - Arrays with `equals` operator (e.g., `{owner: {$eq: ["uuid1", "uuid2"]}}`) now throw `FilterValidationError`. This addresses PR feedback [HIGH] issue where translator allowed arrays to pass through generating invalid `$eq: [...]` structure. Use 'in' operator instead (coming soon) or filter by single value.

- **Mixed-type arrays rejected in reference filters** (#904) - Arrays combining UUIDs and names (e.g., `["uuid-123", "John Doe"]`) now throw `FilterValidationError`. This prevents silent failures where UUIDs would never match when using the `name` field. Use separate filters or ensure all array elements are the same type.

### Added

- **Auto-resolution of workspace member emails/names to UUIDs** (#904 Phase 2) - Owner/assignee filters now transparently convert email addresses and names to workspace member UUIDs
  - **Problem**: Attio API requires workspace member UUIDs for actor-reference filters, but users naturally want to filter by email or name
  - **Solution**: Automatically resolve email/name values to UUIDs via workspace members search API before building filter structure
  - **User Experience**:
    - **BEFORE**: User must manually search workspace members by email, extract UUID, then use UUID in filter
    - **AFTER**: User filters by email/name directly (e.g., `owner="martin@shapescale.com"` or `owner="Martin Kessler"`), auto-resolved to UUID transparently
  - **Input Flexibility**:
    - **User Input**: Accepts UUID, email address, or full name
    - **API Payload**: Always uses `referenced_actor_id` (workspace member UUID) after resolution
    - **Examples**: `owner="uuid-123"` OR `owner="martin@shapescale.com"` OR `owner="Martin Kessler"` all work
  - **Features**:
    - Per-request caching prevents duplicate API calls for same email/name within single filter transformation
    - Exact matching: Post-filters Attio's fuzzy search results to ensure exact email/name matches only
    - Clear error messages when member not found or multiple matches (with member list)
    - Works in both AND and OR filter logic, and with/without resourceType (slug-based fallback)
    - Comprehensive unit test coverage (14 resolver tests + 7 integration tests)
  - **Result**: Natural filtering syntax like `owner="martin@shapescale.com"` or `owner="Martin Kessler"` just works, no manual UUID lookup required

- **Deal filtering documentation** (#904) - Enhanced `records_search` tool discoverability with deal-specific examples
  - Added "deals" to `records_search` tool description (was missing from capability list)
  - Documented `filters` parameter structure with format examples and deal-specific use cases
  - Added schema examples for filtering deals by stage, owner, and value (single and multi-condition)
  - Improves LLM's ability to discover and correctly use deal filtering capabilities

### Changed

### Fixed

- **Auto-resolution: Exact email and name matching** (#904 Phase 2) - Fixed auto-resolver returning "ambiguous match" errors for exact email/name searches
  - **Problem**: Attio `/workspace_members?search=` API does fuzzy matching, returning all members from same domain or with similar names
    - Email search: `martin@shapescale.com` returned all 5 `@shapescale.com` members
    - Name search: `Martin Kessler` returned all 5 workspace members (extreme fuzzy matching)
  - **Impact**: Auto-resolution threw "Ambiguous workspace member" errors even for exact email addresses and unique names
  - **Solution**: Added post-filtering logic to extract exact matches from fuzzy search results
    - Email filtering: Exact case-insensitive email match (e.g., `martin@shapescale.com`)
    - Name filtering: Exact case-insensitive full name match constructed from `first_name + last_name` (e.g., `Martin Kessler`)
  - **Result**: `owner="martin@shapescale.com"` and `owner="Martin Kessler"` now correctly resolve to single member, not ambiguous match error
  - Added unit tests covering both email and name fuzzy result filtering scenarios

- **Client initialization validation failures** (#904 Phase 2) - Eliminated repeated client validation errors in logs
  - **Problem**: `resolveAttioClient()` attempted `createAttioClient(apiKey)` first, which failed `assertAxiosInstance` validation, then fell back to `getAttioClient()` which succeeded
  - **Impact**: Repeated errors in logs (`createAttioClient failed: returned invalid Axios client instance`) despite API calls working correctly via cached client fallback
  - **Solution**: Reordered resolution priority to use `getAttioClient()` first (proven code path handling caching, environment detection, and strategy pattern)
  - **Result**: Clean logs with no validation failures, immediate success on first attempt, uses battle-tested code path from rest of codebase

- **Critical: Filter transformation bug** (#904) - Fixed `condition: "equals"` incorrectly mapping to `$equals` instead of Attio's required `$eq` operator
  - **Problem**: Filter transformer converted `equals` condition to `$equals` operator, but Attio API requires `$eq` (verified in search.ts:189-191)
  - **Impact**: ALL resource types affected (companies, people, deals, tasks, records) - filtering with `equals` condition failed with "Invalid operator: $equals" error
  - **Solution**: Updated 3 locations in `src/utils/filters/translators.ts` (lines 382, 400, 499) to generate `$eq` instead of `$equals`
  - **Result**: Filtering now works correctly for all resource types with `equals` condition
  - Updated test suites to expect correct `$eq` operator
- **CRITICAL FIX: Actor-reference filtering** (#904 Phase 2) - Fixed actor-reference attributes to use correct Attio API filter structure
  - **Production Issue**: API rejected all filters for actor-reference attributes (owner, assignee, created_by, modified_by):
    - `{"owner": {"name": {"$eq": "..."}}}` → "Invalid field 'name' for attribute of type 'actor-reference'"
    - `{"owner": {"email": {"$eq": "..."}}}` → "Invalid field 'email' for attribute of type 'actor-reference'"
    - `{"owner": {"record_id": {"$eq": "..."}}}` → "Invalid field 'record_id' for attribute of type 'actor-reference'"
  - **Root Cause**: Actor-reference attributes require a completely different filter structure per Attio API documentation
  - **Impact**: ALL filtering by owner, assignee, created_by, modified_by was completely broken
  - **Solution** (discovered via Context7 API documentation search):
    - Actor-reference attributes use direct property matching, not operator nesting
    - **API Payload Structure**: `{owner: {referenced_actor_type: "workspace-member", referenced_actor_id: "uuid"}}`
    - **NOT**: `{owner: {name: {$eq: "..."}}}` or `{owner: {email: {$eq: "..."}}}` or `{owner: {record_id: {$eq: "..."}}}`
    - Updated filter translator to detect actor-reference types and build special structure (3 locations in translators.ts)
    - Applied to both AND and OR logic, and list-entry contexts
    - **User Input Flexibility** (with auto-resolution): Users can provide UUID, email address, or full name - all are automatically resolved to workspace member UUID before building API payload
    - Added `assignee_id` to KNOWN_REFERENCE_SLUGS for proper detection without resourceType
    - Updated 22 unit tests to expect correct actor-reference structure
  - **Slug-based Fallback Behavior** (when resourceType unavailable):
    - `assignee_id` and `workspace_member` slugs always require email field (workspace-member type)
    - Other reference slugs (owner, assignee, company, person) use heuristic detection: UUID → record_id, otherwise → name
    - Cannot detect actor-reference type without resourceType, so uses standard nested structure
  - **Result**:
    - **User Input**: `owner="Martin Kessler"` OR `owner="martin@shapescale.com"` OR `owner="uuid-123"`
    - **API Payload**: `{"owner": {"referenced_actor_type": "workspace-member", "referenced_actor_id": "d28a35f1-..."}}` → ✅ SUCCESS
    - E2E test passed 100% (TC-AO03)
    - All 147 filter tests passing (no regressions)
  - Enhanced error messages to guide users when invalid value types provided

### Security

### Deprecated

## [1.1.10] - 2025-10-23

### Fixed

- **Release pipeline wireit configuration** (#898) - Fixed build configuration blocking NPM releases
  - **Problem**: `lint:tools` script used direct command instead of wireit, causing Release Pipeline validation failures
  - **Solution**: Updated package.json to use `"lint:tools": "wireit"` as required by wireit configuration
  - **Result**: Release Pipeline can now complete successfully and publish to NPM
- **Person creation now supports optional email addresses** (#895) - Removed unnecessary validation requiring `email_addresses` for person records
  - **Problem**: MCP server enforced `email_addresses` as required when Attio API only requires `name`
  - **Solution**: Updated `PersonCreator` to validate only `name` field (actual API requirement)
  - **Result**: Users can now create person records without email addresses (e.g., contacts without digital presence)
  - Updated data normalizer to handle cases where neither name nor email is provided
  - Added comprehensive unit tests for person creation without email
  - Updated E2E fixtures to include truly minimal person (name only)
  - Modified `PersonMockFactory` to support optional email addresses

## [1.1.2] - 2025-10-08

### Fixed

- **Multi-token search query logic** - Fixed fallback search to require ALL tokens in multi-word queries instead of ANY token
  - **Problem**: Multi-word searches (e.g., "Alpha Beta Company") returned 100+ records matching ANY token ("Alpha" OR "Beta" OR "Company"), pushing exact matches out of results
  - **Solution**: Multi-token queries now use AND-of-OR structure - each token must match somewhere (in name OR domains), but all tokens must match (cross-field flexibility with precision)
  - **Result**: Multi-word name searches now return exact matches in top results instead of being buried at position #101+
  - Single-token queries unchanged (still use simple `$contains`)
  - This improves precision for company/people searches with multi-word names
- **records_search relevance** (#885) - Added client-side scoring with uFuzzy and LRU caching so exact domain/name/email matches rank first while repeated queries stay within the 3 s budget
- **Deal search fast path optimization** (#885) - Extended fast path optimization to deals with 72-80% performance improvement
  - Sequential candidate execution: exact match ($eq) → substring match ($contains)
  - LRU caching with 5-minute TTL delivers 8ms cached responses (99.9% faster than ~2.8s cold searches)
  - Created `DealSearchStrategy` following same pattern as companies/people
  - Removed obsolete `searchDeals()` and `queryDealRecords()` methods (100+ lines)
  - Fixed original bug where deals only supported exact name matches
- **Notes search functionality - Partial fix with API limitation** (#888)
  - Created `NoteSearchStrategy` following established search strategy pattern
  - **API Limitation Discovered**: Attio Notes API `/v2/notes` endpoint returns empty array when called without filters
    - Confirmed via direct API testing: `GET /v2/notes` returns `{"data": []}`
    - API requires `parent_object` and/or `parent_record_id` filters to return notes
    - This prevents searching across all notes in a workspace
  - **What Works**: `list-notes` tool with parent record filtering (e.g., list all notes on a specific company)
  - **What Doesn't Work**: Global note search without parent filters (e.g., "find all notes containing 'demo'")
  - **Workaround**: Use `list-notes` with explicit parent filters to search within a specific record's notes
  - Implemented client-side filtering for title/content when parent filters are provided
  - Added smart caching (30s TTL) with parent-aware cache keys to prevent cross-contamination
  - Removed obsolete `searchNotes()` fallback method (85 lines)
  - **Recommendation**: Request Attio to add workspace-wide notes endpoint or search capability

## [1.1.0] - 2025-10-06

This release enhances developer experience with intelligent prompts, comprehensive tool standardization, and strengthens enterprise readiness with security hardening and validation improvements.

### Added

- **10 Pre-Built MCP Prompts for Common CRM Tasks** (#774) - Intelligent shortcuts that help Claude work faster and more efficiently with your Attio data
  - **Search & Find** (5 prompts): `people_search.v1`, `company_search.v1`, `deal_search.v1`, `meeting_prep.v1`, `pipeline_health.v1`
    - Natural language search with automatic formatting (table, JSON, or IDs)
    - Meeting preparation summaries with recent activity context
    - Pipeline analysis with bottleneck detection and conversion metrics
  - **Take Actions** (4 prompts): `log_activity.v1`, `create_task.v1`, `advance_deal.v1`, `add_to_list.v1`
    - Dry-run mode for safe preview before executing changes
    - Consistent formatting across all write operations
  - **Research & Qualify** (1 prompt): `qualify_lead.v1`
    - Automated web research with BANT/CHAMP qualification frameworks
    - Lead scoring and actionable recommendations
  - **Key Features**:
    - Token-efficient design (300-700 tokens per prompt)
    - Server-side validation with helpful error messages
    - Discoverable by Claude for smart suggestions
    - Universal arguments for consistent behavior (format, fields_preset, verbosity)
    - Optional telemetry and dev metadata modes for monitoring
- **Comprehensive Tool Standardization** (#776) - Complete audit and optimization of all 33 MCP tools
  - **Phase 0+1** (PR #785): Infrastructure and core universal tools
    - Fixed critical MCP naming compliance (`records.search` → `records_search`) across 89 files
    - Created `formatToolDescription` template for consistent tool documentation
    - Built schema linter with 300-character description limit and quality checks
    - Token baseline established: 188 tokens/tool (60% better than industry average)
    - Standardized 19 universal tools (search, create, update, delete, get-details, etc.)
  - **Phase 2** (PR #792): List and note tools
    - Standardized 11 list management tools with consistent patterns
    - Standardized 2 note operation tools (create-note, list-notes)
    - Added `additionalProperties: false` to all schemas for strict validation
    - Enhanced with property-level examples throughout
  - **Phase 3** (PR #796): Workspace member tools
    - Standardized final 3 tools (list/search/get workspace members)
    - Completed tool discovery snapshot baseline for regression prevention
  - **Quality Improvements**:
    - All tools follow verb-first naming with clear boundaries
    - Enhanced JSON schemas with proper validation and examples
    - Token-efficient descriptions optimized for LLM routing
    - Automated quality gates prevent future regressions
- **Markdown Note Support** (#854, #862) - `create-note` tool now supports markdown formatting via optional `format` parameter ('plaintext' | 'markdown')
  - Rich formatted notes with headers, lists, and emphasis
  - Backward compatible with default plaintext format
  - Full E2E test coverage for markdown creation
- **Enhanced Phone Validation** (#837, #863) - Structured validation with libphonenumber-js integration
  - Central validation helpers (`validatePhoneNumber`, `isValidPhoneNumber`, `isPossiblePhoneNumber`)
  - Actionable `PhoneValidationError` metadata with length/country/format guidance
  - CLI auto-configures `libphonenumber-js` to use `min` metadata bundle
  - Server runtime exposes `PHONE_METADATA_SOURCE` for diagnostics
  - Phone normalization failures include aggregated issue counts and newline-delimited details
- **Intelligent Search Query Parsing** (#781) - Enhanced search capabilities for people and company resources
  - International phone format support with multi-level domain extraction
  - Consistent empty-filter handling across search strategies
  - Stopword filtering and large query input protection
- **Phone Number UX Improvements** (#798) - Comprehensive enhancements for phone number handling
  - Inline tool help with phone format examples and E.164 normalization guidance
  - Common update patterns documentation (`docs/examples/common-update-patterns.md`)
  - Field verification configuration guide (`docs/configuration/field-verification.md`)
  - Enhanced error messages for phone number validation with format examples
  - Pre-update field validation with automatic normalization
- Debug documentation for anonymized production placeholders used in diagnostic suites

### Changed

- **Phone Number Normalization** (#798, #837) - Automatic transformation from user-friendly `phone_number` to Attio's `original_phone_number` format
  - Additional fields (label, type, extension, is_primary) preserved during normalization
  - `AttributeAwareNormalizer` now rejects invalid phone inputs with `UniversalValidationError`
  - Precise length/country/format guidance instead of silent pass-through
- **Warning Suppression** (#798) - Update verification now filters out cosmetic formatting differences (e.g., `"Demo"` vs `Demo`)
- **Search Query Parsing** (#781) - Updated `parseQuery` to support international phone formats and robust multi-level domain extraction
  - Enhanced people/company search strategies leverage parsed tokens and phone variants
  - Swapped unit test fixtures/docs to anonymized examples (Alex Rivera / Example Medical Group / +1 555 010 4477)

### Fixed

- **Query Builder Issues** (#781) - Eliminated redundant `$or` filters and US-only phone assumptions in query filter builders
- **Token Processing** (#781) - Hardened token processing to ignore stopwords and guard against large query inputs
- **Phone Number Field Confusion** (#798) - Users can now use `phone_number` (user-friendly) which auto-converts to `original_phone_number` (Attio API format)

### Security

- **XSS Prevention** (#840, #841, #845) - Comprehensive protection against reflected XSS attacks
  - Replaced regex-based HTML sanitization with `sanitize-html` library (CodeQL alert #121)
  - URL scheme filtering (javascript:, data:, vbscript:, file:)
  - Hardened prompt handlers against XSS injection
  - Security test suite with 11 test cases covering XSS, protocol injection, double-encoding, and edge cases
- **Stack Trace Protection** (#841, #844) - Enhanced error handling to prevent sensitive information exposure
  - Stack traces no longer exposed in client-facing errors
  - File paths and system information sanitized
  - Correlation IDs for debugging without exposing internals
- **Enhanced Error Context** (#844) - Safe metadata enrichment without information leakage
  - Field type metadata preserved in error responses
  - Network information (localhost, ports, connection strings) sanitized
  - Error type consistency across all response formats

## [1.0.0] - 2025-09-27

🎉 **MAJOR RELEASE** - Complete Attio CRM Coverage + ChatGPT Integration

This milestone release transforms the MCP server from partial Attio coverage to **complete CRM surface spanning**. Users can now manage their entire Attio workspace—Deals, Tasks, Lists, People, Companies, Records, and Notes—through natural language, without falling back to raw API calls.

### Added

- **Complete CRM Resource Coverage** - Full support for all Attio resource types including deals, lists, people, companies, tasks and notes (previously limited to companies/people/lists)
- **Advanced Relationship Navigation** - Walk complete pipeline hierarchies with bidirectional company↔person↔deal relationships (#747)
- **Intelligent Field Mapping** - Smart field validation with synonym handling (value/value_in_cents, company_id/associated_company) and typo suggestions
- **Multi-Assignee Task Support** (#684) - Enhanced task operations with richer metadata and assignment handling
- **Content Search Across Resources** (#474, #507, #573) - Universal search capabilities across notes, tasks, and lists
- **ChatGPT Developer Mode Integration** (#766) - Full Attio toolset access for ChatGPT Pro/Plus users via Smithery marketplace
  - MCP safety annotations with built-in approval flows
  - OAuth authentication via `https://server.smithery.ai/@kesslerio/attio-mcp-server/mcp`
  - Natural language CRM management through conversational AI
- **Advanced Search & Filtering** (#475, #578) - Sophisticated query capabilities with pagination and timeframe support
- **List Management Parity** (#470, #499) - Lists now have feature parity with other Attio resources

### Changed

- **Services Architecture** - Complete rebuild with dedicated create/update/search/delete/metadata services for improved maintainability
- **Field Mapping System** (#529, #732, #483) - Rebuilt with deterministic normalization and intelligent field suggestions
- **Error Handling** (#413, #728, #732) - Context-aware error messages with field-specific guidance and typo suggestions
- **Test Infrastructure** - Comprehensive test pyramid with P0/P1/P2 suites covering all universal tool pathways
- **Performance** - 68% tool reduction (40+ → 14 universal tools) with 89.7% speed improvement in response handling
- **FormatResult Functions** - Guaranteed stable string output with zero environment branching for predictable behavior

### Fixed

- **Data Integrity** - Bidirectional relationship consistency validation with automatic repair
- **Field Validation** - Real-time detection of invalid field names with intelligent suggestions
- **Test Data Contamination** (#581, #587) - Enhanced test data filters preventing production workspace pollution
- **Cleanup Operations** - Automated scripts ensuring Attio workspaces stay clean after bulk operations

### Security

- **Prototype Pollution** (#751) - Fixed config loader vulnerability
- **Input Validation** (#752, #753) - Tightened LinkedIn and URL validation for secure data handling
- **Credential Protection** (#42 series) - CodeQL-driven log scrubbing to protect Attio API credentials
- **Injection Prevention** (#752, #753) - Enhanced input validation across all Attio operations

## [0.2.0] - 2025-08-04

This is a major release featuring the Universal Tool Consolidation, which dramatically simplifies the MCP interface by replacing 50+ resource-specific tools with a unified set of universal tools that work across all resource types.

### Added

#### Universal Tool System (#352, #358)

- **Universal Tools**: New consolidated tools that work across all resource types (companies, people, deals, tasks, records)
  - `search-records`: Search any resource type with consistent interface
  - `get-record-details`: Get details for any record type
  - `create-record`: Create records of any type
  - `update-record`: Update records of any type
  - `delete-record`: Delete records of any type
  - `discover-attributes`: Discover attributes for any resource type
  - `get-detailed-info`: Get categorized information (basic, contact, business, social)
- **Advanced Operations**: New tools for complex operations
  - `advanced-search`: Multi-attribute search with complex filters
  - `search-by-relationship`: Find records by their relationships
  - `search-by-content`: Search by notes or interaction content
  - `search-by-timeframe`: Search by creation/update dates
  - `batch-operations`: Perform bulk operations efficiently
- **Resource Type Support**: Full support for companies, people, deals, tasks, and generic records
- **Backwards Compatibility**: All existing tool names continue to work via intelligent routing

#### Enhanced Error Handling System (#362)

- Comprehensive error categorization (USER_ERROR, SYSTEM_ERROR, API_ERROR)
- Detailed error messages with examples and suggestions
- Field-specific guidance for common mistakes
- HTTP status code mapping for better API integration
- Structured error responses with actionable feedback

#### Deal Management Improvements

- Comprehensive deal field error messages for common mistakes (description, probability, source, close_date, tags, etc.)
- Deal field documentation showing available vs non-existent fields
- Currency handling guidance - Attio automatically formats currency based on workspace settings
- Field name conversions for backwards compatibility:
  - `company_id` → `associated_company`
  - `deal_stage` → `stage`
  - `deal_value` → `value`
  - `deal_name` → `name`

#### Documentation & Testing (#360, #359)

- Complete universal tools documentation with examples
- Comprehensive integration test suite for all universal operations
- Performance benchmarks for batch operations
- Migration guide from resource-specific to universal tools

#### Developer Experience

- Config migration tool for postal code mapping fix (#330)
- Enhanced validation pipeline with mandatory pre-commit checks
- Systematic lint reduction plan (targeting <100 warnings from ~800)
- Improved environment setup for API integration testing

### Changed

#### API & Tool Behavior

- **Simplified Currency Handling**: Deal values now accept plain numbers (e.g., `value: 9780`) instead of complex objects
- **Consistent Search Interface**: All search operations now use the same filter structure
- **Unified Response Format**: All tools return consistent response structures
- **Better Field Validation**: Proactive validation with helpful suggestions before API calls
- **Improved Error Messages**: Context-aware error messages that guide users to solutions

#### Infrastructure & Performance

- Consolidated 50+ individual tool handlers into modular universal handlers
- Reduced code duplication by ~70% through shared implementations
- Improved response times through optimized routing
- Better memory usage with streamlined tool definitions
- Enhanced TypeScript type safety throughout the codebase

### Fixed

#### Critical Fixes

- Fixed deal currency format errors by accepting simple numeric values (#352)
- Fixed company domain search regression - now correctly uses `domains` field instead of `website` (#334, #353)
- Fixed "Format Error: An invalid value was passed to attribute with slug 'value'" issue
- Fixed missing generic record operation handlers (#343, #349)
- Fixed people search phone field regression (P0 hotfix)
- Fixed list filtering for list-specific attributes (#341)

#### Search & Filter Fixes

- Fixed date filter operators to match Attio API requirements
- Fixed domain search implementation by removing over-engineering
- Fixed company search validation and enhanced error handling
- Fixed filter condition type enum values for API compatibility

#### API Integration Fixes

- Fixed MCP tool calls failing with missing arguments wrapper (#344, #345)
- Fixed relationship helper tools and type conversion issues (#347)
- Fixed note formatting and content extraction (#338, #347)
- Fixed schema alignment for add-record-to-list tool (#332)

#### Testing & CI/CD Fixes

- Fixed integration test failures with proper mock management
- Fixed CI test compatibility with simplified mocks
- Fixed flaky date tests for Node v22.x
- Fixed TypeScript type issues and unnecessary try/catch warnings

### Security

- Updated form-data dependency from 4.0.1 to 4.0.4 for security patches (#346)

### Deprecated

- Resource-specific tool names (e.g., `search-companies`, `create-person`) are deprecated but still functional
- Legacy field names for deals are deprecated but automatically converted
- Individual resource type handlers are deprecated in favor of universal handlers

### Migration Guide

Users upgrading from v0.1.x should note:

1. All existing tools continue to work - no breaking changes
2. Consider migrating to universal tools for new implementations
3. Deal currency values should now be simple numbers
4. Use `associated_company` instead of `company_id` for deals
5. Check error messages for field name guidance when creating records

## [0.1.2] - 2025-01-23

### Fixed

- Fixed MCP tool calls failing with missing arguments wrapper (#344, #345)
- Fixed list filtering for list-specific attributes (#341)
- Fixed MCP stdio communication for Smithery deployment
- Fixed TypeScript type issues and improved type safety
- Fixed unnecessary try/catch warnings
- Fixed lexical declaration in case block
- Fixed flaky date test for Node v22.x

### Changed

- Updated form-data dependency from 4.0.1 to 4.0.4 for security
- Improved error handling and logging for tool dispatch
- Enhanced list filtering with proper attribute type handling
- Better CI/CD with prettier formatting and type checking

### Added

- Claude PR Assistant workflow for automated PR reviews (#342)
- Enhanced MCP tool argument handling with automatic wrapper
- Improved documentation for list filtering and attribute types

## [0.1.1] - 2025-01-06

### Fixed

- Fixed npm installation failing due to postinstall script trying to setup git hooks in non-git environments
- Postinstall script now only runs git hooks setup when .git directory exists

### Changed

- Updated LICENSE from BSD-3-Clause to Apache-2.0 while preserving original BSD license attribution
- Updated package.json author field to @kesslerio

## [0.1.0] - 2025-01-06

### Added

- Initial release of Attio MCP Server
- Model Context Protocol integration for Attio CRM platform
- Company management tools (create, read, update, search, batch operations)
- People management tools (create, read, update, search, relationships)
- Lists management (get details, add/remove records)
- Notes management (create, read for companies and people)
- Tasks management (create, read, update, complete)
- Records management (read operations)
- Advanced search and filtering capabilities
- Batch operations support for companies and people
- Relationship management between entities
- Comprehensive error handling and validation
- Rate limiting and API resilience
- TypeScript implementation with strict typing
- Comprehensive test suite with Vitest
- Docker support for containerized deployment
- CLI tools for attribute discovery and development
- Structured logging and debugging utilities
- Configuration management with environment variables
- Auto-discovery of Attio workspace attributes

### Features

- **MCP Integration**: Fully compatible with Model Context Protocol v1.4.1
- **CRM Operations**: Complete CRUD operations for all major Attio entities
- **Advanced Search**: Complex filtering with date ranges, numeric comparisons, and text matching
- **Batch Processing**: Efficient bulk operations for high-volume data management
- **Relationship Mapping**: Handle complex relationships between companies and people
- **Error Recovery**: Robust error handling with detailed error messages
- **Development Tools**: CLI utilities for workspace exploration and debugging
- **Container Ready**: Docker support for easy deployment and scaling

### Dependencies

- @modelcontextprotocol/sdk: ^1.4.1 (MCP protocol support)
- TypeScript: ^5.8.3 (Type safety and modern JavaScript features)
- Vitest: ^3.1.4 (Testing framework)
- And other quality assurance and utility tools

### Documentation

- Comprehensive API documentation
- Setup and configuration guides
- Integration examples and workflows
- Troubleshooting guides
- Development and contribution guidelines

[Unreleased]: https://github.com/kesslerio/attio-mcp-server/compare/v3.1.3...HEAD
[3.1.3]: https://github.com/kesslerio/attio-mcp-server/compare/v3.1.2...v3.1.3
[3.1.2]: https://github.com/kesslerio/attio-mcp-server/compare/v3.1.1...v3.1.2
[3.1.1]: https://github.com/kesslerio/attio-mcp-server/compare/v3.1.0...v3.1.1
[3.1.0]: https://github.com/kesslerio/attio-mcp-server/compare/v3.0.0...v3.1.0
[3.0.0]: https://github.com/kesslerio/attio-mcp-server/compare/v2.5.0...v3.0.0
[2.5.0]: https://github.com/kesslerio/attio-mcp-server/compare/v2.4.0...v2.5.0
[2.4.0]: https://github.com/kesslerio/attio-mcp-server/compare/v2.3.0...v2.4.0
[2.3.0]: https://github.com/kesslerio/attio-mcp-server/compare/v2.2.0...v2.3.0
[2.2.0]: https://github.com/kesslerio/attio-mcp-server/compare/v2.1.0...v2.2.0
[2.1.0]: https://github.com/kesslerio/attio-mcp-server/compare/v2.0.1...v2.1.0
[2.0.1]: https://github.com/kesslerio/attio-mcp-server/compare/v2.0.0...v2.0.1
[2.0.0]: https://github.com/kesslerio/attio-mcp-server/compare/v1.8.0...v2.0.0
[1.8.0]: https://github.com/kesslerio/attio-mcp-server/compare/v1.7.0...v1.8.0
[1.7.0]: https://github.com/kesslerio/attio-mcp-server/compare/v1.6.1...v1.7.0
[1.6.1]: https://github.com/kesslerio/attio-mcp-server/compare/v1.6.0...v1.6.1
[1.6.0]: https://github.com/kesslerio/attio-mcp-server/compare/v1.5.0...v1.6.0
[1.5.0]: https://github.com/kesslerio/attio-mcp-server/compare/v1.4.1...v1.5.0
[1.4.1]: https://github.com/kesslerio/attio-mcp-server/compare/v1.4.0...v1.4.1
[1.4.0]: https://github.com/kesslerio/attio-mcp-server/compare/v1.3.6...v1.4.0
[1.3.6]: https://github.com/kesslerio/attio-mcp-server/compare/v1.3.5...v1.3.6
[1.3.5]: https://github.com/kesslerio/attio-mcp-server/compare/v1.3.0...v1.3.5
[1.3.0]: https://github.com/kesslerio/attio-mcp-server/compare/v1.2.2...v1.3.0
[1.2.2]: https://github.com/kesslerio/attio-mcp-server/compare/v1.2.1...v1.2.2
[1.2.1]: https://github.com/kesslerio/attio-mcp-server/compare/v1.2.0...v1.2.1
[1.2.0]: https://github.com/kesslerio/attio-mcp-server/compare/v1.1.10...v1.2.0
[1.1.10]: https://github.com/kesslerio/attio-mcp-server/compare/v1.1.0...v1.1.10
[1.1.0]: https://github.com/kesslerio/attio-mcp-server/compare/v1.0.0...v1.1.0
[1.0.0]: https://github.com/kesslerio/attio-mcp-server/compare/v0.2.0...v1.0.0
[0.2.0]: https://github.com/kesslerio/attio-mcp-server/compare/v0.1.2...v0.2.0
[0.1.2]: https://github.com/kesslerio/attio-mcp-server/compare/v0.1.1...v0.1.2
[0.1.1]: https://github.com/kesslerio/attio-mcp-server/compare/v0.1.0...v0.1.1
[0.1.0]: https://github.com/kesslerio/attio-mcp-server/releases/tag/v0.1.0
