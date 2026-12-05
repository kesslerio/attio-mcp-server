# Vision

`attio-mcp-server` exists so that autonomous GTM agents can operate Attio CRM end-to-end without a human clicking through the web UI or babysitting every write.
It serves GTM engineers, RevOps builders, and technical founders running unattended or high-volume agents (Claude Code, Codex, cron/webhook workers, and internal bots), where Attio's official browser-chat MCP falls short on write safety, bulk operations, compound context, and headless governance.
It owns exactly one thing: the headless MCP control plane, safety guardrails, and workflow boundary between autonomous agents and Attio.

## Autonomous CRM control with write guardrails

Unlike thin REST wrappers that execute writes blindly or omit deletes and batch ops, every destructive, bulk, or ambiguous mutation here is gated before it changes CRM state.
Merges and upserts default to dry-run previews, enforce explicit confirmation or match uniqueness, and support both standard and custom objects through per-object or generic conflict planners.
Uncertain writes never auto-retry after a lost response or transport error, because duplicate or corrupted CRM state is worse than asking the caller to read back and decide.
Safe batch operations and deletes stay first-class, and before-state rollback snapshots for batch writes are strictly opt-in, encrypted per tenant, and expire after a short TTL rather than persisting CRM data by default.
Schema creation and updates for custom attributes, select options, and statuses are in scope behind dry-run and confirmation gates, while deleting entire workspace objects remains permanently refused.

## Compound context and one truthful contract

The server advertises one canonical resource-first tool catalog derived from a single co-located fact owner per operation, including plan-gated power tools such as Particle SQL that fail with clear plan guidance when unavailable.
Compound read tools (such as account and deal briefings) fan out across Attio endpoints in parallel to return token-budgeted context in one call rather than forcing agents through 6 to 10 sequential REST turns.
Discovery of tools, capabilities, and resource templates is static and succeeds with zero Attio calls and zero credentials.
Every tool returns validated `structuredContent` alongside concise human-readable summaries, and unsupported filters, incomplete pages, or upstream failures fail explicitly without invented cursors or silent fallbacks.

## Strict trust, governance, and credential boundaries

Every request executes with request-local credentials and fails closed if authorization is missing or denied, never falling back to host environment secrets or another tenant's session.
Operator governance controls belong at the MCP boundary, including read-only modes, search-only modes, and field-level write protection so teams can block autonomous agents from mutating sensitive fields even when upstream API scopes are broader.
Cross-replica HTTP pagination cursors bind to deployment keys, tenant identity, query shape, and expiry, and never grant access on their own.
All CRM-authored text, including notes, comments, transcripts, and emails, is treated as untrusted data, and credentials or raw upstream error payloads never appear on the wire or in logs.

## Public API first, pragmatic reach

The server runs headlessly over local stdio, API-key automation, self-hosted Cloudflare Workers, and optional hosted multi-tenant Workers through maintained MCP and OAuth SDKs, keeping modern protocol support alongside legacy client compatibility.
Public Attio REST v2 is the primary contract for core operations.
Where public REST v2 lacks a high-value capability such as full email-body access, adapters may be exposed directly as first-class tools without hiding them behind a separate opt-in gate, while still holding them to the same credential-hygiene and untrusted-data bar.

## Scope

`attio-mcp-server` is strictly headless: it is not a browser-widget library, not a visual chat UI layer, and not an enterprise IdP/SCIM provisioning console.
UI widget tracks and stale pre-v2 backlog items that do not advance autonomous CRM control are closed rather than carried forward.
Workspace-specific IDs, credentials, and deployment secrets stay in operator environment configuration or secret stores, never in committed source.

A change aligns when it makes autonomous Attio CRM control more complete, faster, safer, or better governed through compound briefings, write/rollback guardrails, schema automation, public or pragmatic data access, or flexible headless hosting, backed by real wire or API verification.
A change should be resisted when it adds browser UI widgets, deletes entire workspace objects, widens write blast radius without dry-run or policy gates, leaks credentials or cross-tenant state, or carries forward obsolete legacy surfaces.
