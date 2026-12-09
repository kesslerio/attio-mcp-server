# Migrating from `v2.x` to `v3.0.0`

`attio-mcp` `v3.0.0` introduces composable domain toolsets (`MCP_TOOLSETS`), compacts `outputSchema` on `tools/list`, consolidates 14 overlapping/dead v2 tools into cleaner verbs, and removes all legacy v2 call-only migration aliases.

Default zero-config sessions drop from **107 tools (578 KB / ~148K wire tokens)** to **28 `core` tools (48.8 KB / ~11.4K wire tokens; 24.9 KB / ~5.7K LLM prompt tokens)**.

## 1. Enable Non-Core Toolsets If Needed

By default `MCP_TOOLSETS=core` is active (28 tools covering records CRUD/search, notes, lists/entries, briefings, reports, and `capabilities_get`). To enable additional domains:

```sh
# Local stdio / HTTP
MCP_TOOLSETS=core,meetings,comms npx -y attio-mcp

# Full 93-tool catalog
MCP_TOOLSETS=all npx -y attio-mcp
```

On Cloudflare Workers, configure `MCP_TOOLSETS` (default when callers omit selection) and optionally `MCP_ALLOWED_TOOLSETS` (maximum ceiling permitted for per-request `?toolsets=` or `X-MCP-Toolsets` overrides). Unknown, empty, duplicate, conflicting, or over-ceiling selectors fail closed with HTTP `400`.

| Toolset | Tools | Included Domains |
| --- | --- | --- |
| `core` *(default)* | 28 | Records search/CRUD/upsert/merge/attributes, notes, lists & list entries, account/deal/person briefings, `reports_run`, `capabilities_get` |
| `meetings` | 11 | `meetings_*`, `call_recordings_*`, `call_transcripts_get`, `transcripts_search` |
| `comms` | 8 | `threads_*`, `comments_*`, `emails_*` |
| `admin` | 27 | `objects_*`, `lists_create`, `lists_update_configuration`, `lists_get_attributes`, `attributes_*`, `attribute_options_*`, `attribute_statuses_*`, `webhooks_*`, `views_*`, `workspace_members_*`, `workspace_identity_get`, `activities_*` |
| `power` | 15 | `sql_query`, `files_*`, `records_batch`, `records_batch_rollback`, `records_batch_search`, `records_search_by_relationship`, `records_get_interactions`, `records_get_list_memberships`, `activity_records_*` |
| `diagnostics` | 2 | `diagnostics_get`, `aaa-health-check` |
| `all` | 93 | Every named toolset plus connector tools (`search`, `fetch`) |

`ATTIO_MCP_TOOL_MODE=search` remains unchanged as a dedicated read-only connector preset exposing `{search, fetch, aaa-health-check}` regardless of `MCP_TOOLSETS`.

## 2. Retired & Consolidated v2 Tools

| Removed v2 Tool | v3.0 Replacement | Toolset |
| --- | --- | --- |
| `records_search_advanced` | `records_search` (pass `filters`) | `core` |
| `records_search_by_timeframe` | `records_search` (pass `timeframe` / `date_from` / `date_to` / `date_field`) | `core` |
| `records_search_by_content` | Retired (was a validation-error stub); use `records_search` (`search_type: "content"`) or `notes_search_content` | `core` |
| `list_entries_filter` | `list_entries_list` (pass `attributeSlug`/`condition`/`value` or `filters`) | `core` |
| `list_entries_filter_advanced` | `list_entries_list` (pass `filters`) | `core` |
| `list_entries_filter_by_parent` | `list_entries_list` (pass `parentObjectType`/`parentAttributeSlug`/`condition`/`value`) | `core` |
| `list_entries_filter_by_parent_id` | `list_entries_list` (pass `parentRecordId`) | `core` |
| `list_entries_manage` | `list_entries_add`, `list_entries_update`, `list_entries_upsert`, or `list_entries_remove` | `core` |
| `companies_create` | `records_create` (`resource_type: "companies"`) | `core` |
| `companies_update` | `records_update` (`resource_type: "companies"`) | `core` |
| `deals_create` | `records_create` (`resource_type: "deals"`) | `core` |
| `deals_update` | `records_update` (`resource_type: "deals"`) | `core` |
| `records_get_info` | `records_get_details` | `core` |
| `records_get_attributes` | `records_discover_attributes` (pass optional `record_id` for one record's attributes) | `core` |

All v2 call-only migration aliases (e.g., `search_records`, `create_company`, `get-lists`, `filter-list-entries`) were removed in `v3.0.0`.

## 3. Before & After Request Examples

### Company / Deal Shortcuts → `records_create` / `records_update`

```json
// Before (v2.x): companies_create
{ "record_data": { "name": "Acme Corp", "domains": ["acme.com"] } }

// After (v3.0): records_create
{ "resource_type": "companies", "record_data": { "name": "Acme Corp", "domains": ["acme.com"] } }
```

### Timeframe & Advanced Search → `records_search`

```json
// Before (v2.x): records_search_by_timeframe
{ "resource_type": "deals", "timeframe": "last_30_days", "date_field": "created_at" }

// After (v3.0): records_search
{ "resource_type": "deals", "timeframe": "last_30_days", "date_field": "created_at" }
```

### List Entry Filtering → `list_entries_list`

```json
// Before (v2.x): list_entries_filter_by_parent_id
{ "listId": "<list-uuid>", "recordId": "<company-uuid>" }

// After (v3.0): list_entries_list
{ "listId": "<list-uuid>", "parentRecordId": "<company-uuid>" }
```

### List Entry Mutations → Dedicated Verbs

```json
// Before (v2.x): list_entries_manage
{ "listId": "<list-uuid>", "entryId": "<entry-uuid>", "attributes": { "stage": "Qualified" } }

// After (v3.0): list_entries_update
{ "listId": "<list-uuid>", "entryId": "<entry-uuid>", "attributes": { "stage": "Qualified" } }
```

## 4. Security Cutover Notice: Review `records_search` Approvals

Because `records_search` now consolidates single-object advanced filter and timeframe searches under one tool name, MCP hosts that persist name-based tool allowlists (e.g., `allow: ["mcp__attio__records_search"]`) will carry that approval over to the expanded `records_search` contract. Review and re-approve `records_search` in your client permission settings at cutover if your policy previously distinguished between basic and advanced search tools.
