# Attio MCP Tools Reference

Reference guide for the v2.1 Attio MCP Server tool catalog. In full mode (`ATTIO_MCP_TOOL_MODE=full`, the default), the server advertises **57 canonical resource-first tools**. In search-only mode (`ATTIO_MCP_TOOL_MODE=search`), the server advertises **3 read-only tools** (`search`, `fetch`, `aaa-health-check`). Setting `MCP_READ_ONLY_MODE=true` restricts discovery (`tools/list`, `capabilities_get`, and `attio://catalog/capabilities`) and dispatch to read-only tools (`readOnlyHint: true`) only; setting `MCP_PROTECTED_FIELDS` blocks mutations touching protected global or object-scoped field slugs before any upstream Attio request (see `docs/deployment/security.md`).

Call `tools/list` or `capabilities_get` (or read static resource `attio://catalog/capabilities`) for the exact runtime input/output schemas and safety annotations.

## Quick Navigation

| Need to...                             | Tool                                                                                                   | Key Parameters                                                         |
| -------------------------------------- | ------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------- |
| Search any resource                    | `records_search`                                                                                       | `resource_type`, `query`                                               |
| Get record details                     | `records_get_details`                                                                                  | `resource_type`, `record_id`                                           |
| Create a record                        | `records_create`                                                                                       | `resource_type`, `record_data`                                         |
| Update a record                        | `records_update`                                                                                       | `resource_type`, `record_id`, `record_data`                            |
| Idempotent create-or-update            | `records_upsert`                                                                                       | `resource_type`, `match`, `values`                                     |
| Delete a record                        | `records_delete`                                                                                       | `resource_type`, `record_id`                                           |
| Safely merge duplicate records         | `records_merge`                                                                                        | `resource_type`, `primary_record_id`, `secondary_record_id`, `dry_run` |
| Scoped company writes                  | `companies_create`, `companies_update`                                                                 | `record_data`, `record_id`                                             |
| Scoped deal writes                     | `deals_create`, `deals_update`                                                                         | `record_data`, `record_id`                                             |
| Complex attribute search               | `records_search_advanced`                                                                              | `resource_type`, `filters`                                             |
| Cross-resource relationship search     | `records_search_by_relationship`                                                                       | `relationship_type`, `source_id`                                       |
| Time-based search                      | `records_search_by_timeframe`                                                                          | `resource_type`, `start_date`, `end_date`                              |
| Bulk record operations                 | `records_batch`, `records_batch_search`                                                                | `operation_type`, `resource_type`, `records` / `queries`               |
| Discover workspace objects             | `objects_list`, `objects_get`                                                                          | Optional `object` (slug or UUID)                                       |
| Inspect attributes & options           | `records_get_attributes`, `records_discover_attributes`, `records_get_attribute_options`, `lists_get_attributes` | `resource_type`, `record_id` / `attribute`, `list_id` / `listId`       |
| Get specialized record info            | `records_get_info`, `records_get_interactions`                                                         | `resource_type`, `record_id`                                           |
| Manage notes                           | `notes_create`, `notes_list`, `notes_get`, `notes_update`                                              | `note_id`, `parent_object`, `parent_record_id`                         |
| Manage lists & list entries            | `lists_*`, `list_entries_*`, `records_get_list_memberships`                                            | `list_id`, `entry_id`, `record_id`                                     |
| Read meetings, recordings, transcripts | `meetings_list`, `meetings_get`, `call_recordings_list`, `call_recordings_get`, `call_transcripts_get` | `meeting_id`, `call_recording_id`, or `url`                            |
| Read threads & comments                | `threads_list`, `threads_get`, `comments_get`                                                          | `record_id` + `object`, `entry_id` + `list`, `thread_id`, `comment_id` |
| Compound briefings                     | `account_brief`, `deal_brief`, `person_brief`                                                          | `company_id`, `deal_id`, or `person_id` UUID + optional section caps   |
| Verify active workspace identity       | `workspace_identity_get`                                                                               | None (`GET /v2/self`)                                                  |
| Lookup workspace members               | `workspace_members_list`, `workspace_members_search`, `workspace_members_get`                          | `query`, `member_id`                                                   |
| Static discovery & connector           | `capabilities_get`, `diagnostics_get`, `aaa-health-check`, `search`, `fetch`                           | `query`, `id`                                                          |

## Core Record Operations

### `records_search`

Search across supported resource types (`companies`, `people`, `deals`, `tasks`, `lists`, `records`, `notes`, and configured custom object slugs).

```json
{
  "name": "records_search",
  "arguments": {
    "resource_type": "companies",
    "query": "acme",
    "limit": 20
  }
}
```

See the [supported-input matrix](../universal-tools/api-reference.md#supported-search-inputs) for route-specific query, filter, and sort rules.

### `records_get_details`

Retrieve full details for a record by type and ID.

```json
{
  "name": "records_get_details",
  "arguments": {
    "resource_type": "companies",
    "record_id": "record_123456"
  }
}
```

### `records_create` and `records_update`

Create or update records of any supported object type, including configured custom objects. Prefer the scoped tools (`companies_create`, `companies_update`, `deals_create`, `deals_update`) for routine company and deal writes.

```json
{
  "name": "records_create",
  "arguments": {
    "resource_type": "companies",
    "record_data": {
      "name": "Acme Corp",
      "domains": ["acme.com"]
    }
  }
}
```

```json
{
  "name": "records_update",
  "arguments": {
    "resource_type": "companies",
    "record_id": "record_123456",
    "record_data": {
      "name": "Acme Corporation"
    }
  }
}
```

### `records_upsert`

Idempotent create-or-update in one call. Exact-matches one attribute, updates the single match, creates when missing, and aborts without writing when the match is ambiguous.

```json
{
  "name": "records_upsert",
  "arguments": {
    "resource_type": "people",
    "match": { "attribute": "email_addresses", "value": "jane@acme.com" },
    "values": { "name": "Jane Doe", "job_title": "VP Engineering" }
  }
}
```

Behavior notes:

- `action` is one of `created`, `updated`, `noop`, or `dry_run` (with `planned_action`), plus `record_id` and `changed_fields`.
- Use the real Attio attribute slug (`email_addresses` for people, `domains` for companies; call `records_discover_attributes` if unsure). Match comparison is exact and case-sensitive.
- Multiple matches return an error listing candidate record IDs without writing.
- Set `create_if_missing: false` to fail instead of inserting when no record matches.
- Set `dry_run: true` to preview the planned action before writing.
- Failed or truncated lookups abort with an error instead of falling through to create.

### `records_delete`

Delete a record by resource type and record ID.

```json
{
  "name": "records_delete",
  "arguments": {
    "resource_type": "companies",
    "record_id": "record_123456"
  }
}
```

### `records_merge` (call-only alias: `merge_records`)

Dry-run and merge duplicate `deals`, `people`, or `companies` records via Attio's native `POST /v2/objects/{object}/records/merge` endpoint. Unsupported object types (`tasks`, `lists`, `notes`, `records`, custom objects) fail closed.

- Defaults to `dry_run: true`, returning a field diff plan and `plan_fingerprint`.
- Execution requires `dry_run: false`, `confirm: true`, and the `plan_fingerprint` from the dry-run (re-diffed before mutation).
- Enforces per-object dangerous-fill and linked-mismatch safety policies:
  - `deals`: guards `stage`, `owner`, `value`, `consent_to_contact=false`, `associated_people`, `associated_company`.
  - `people`: guards `email_addresses` (atomic uniqueness carry-over), `company`, `consent_to_contact=false`, `associated_deals`; preserves synced email and calendar interactions on the surviving record.
  - `companies`: guards `domains` (atomic uniqueness carry-over), `name`, `team`, `associated_deals`, `associated_people`.
- HTTP 202 returns a wait payload with `new_record_id` without in-tool polling.

### Object & Attribute Inspection

- `objects_list`: List all standard and custom objects in the workspace (`GET /v2/objects`) with `object_id`, `api_slug`, `singular_noun`, and `plural_noun`. Requires `object_configuration:read` scope.
- `objects_get`: Read metadata for one standard or custom object by API slug or UUID (`GET /v2/objects/{object}`). Requires `object_configuration:read` scope.
- `lists_get_attributes`: List all attributes configured on a specific list by UUID or API slug (`GET /v2/lists/{list}/attributes`). Requires `list_configuration:read` scope.
- `records_get_attributes`: Get attributes for a resource type or specific record.
- `records_discover_attributes`: Discover available attribute slugs and schemas for a resource type.
- `records_get_attribute_options`: List valid options for select, multi-select (`/options`), and status (`/statuses`) attributes across standard objects, custom object slugs, and lists (supply `resource_type: "lists"` with `list_id`).
- `records_get_info`: Get grouped record information (`contact`, `business`, `social`, `basic`, `custom`).
- `records_get_interactions`: Retrieve interaction metadata for a record.

## Advanced Search & Batch Operations

- `records_search_advanced`: Nested attribute filtering for companies, people, deals, records, and configured custom objects.
- `records_search_by_relationship`: Cross-resource relationship queries (`company_to_people`, `people_to_company`, `person_to_tasks`, `company_to_tasks`).
- `records_search_by_content`: Retained for compatibility; currently rejects all combinations with `VALIDATION_ERROR` (see the [supported-input matrix](../universal-tools/api-reference.md#supported-search-inputs)).
- `records_search_by_timeframe`: Date-range queries supporting ISO 8601 dates and relative expressions (`today`, `yesterday`, `last 7 days`, `last 30 days`).
- `records_batch` and `records_batch_search`: Concurrent bulk create/update/delete and grouped multi-query searches with ordered per-item outcomes.

## Notes

| Tool           | Alias (v2.x)    | Endpoint                    | Purpose                                                                                            |
| -------------- | --------------- | --------------------------- | -------------------------------------------------------------------------------------------------- |
| `notes_create` | `create_note`   | `POST /v2/notes`            | Create a note attached to a record                                                                 |
| `notes_list`   | `list_notes`    | `GET /v2/notes`             | List notes for a parent record with pagination                                                     |
| `notes_get`    | `get_note_body` | `GET /v2/notes/{note_id}`   | Read-only full note body retrieval with UUID pre-validation and untrusted CRM body delimiting      |
| `notes_update` | `update_note`   | `PATCH /v2/notes/{note_id}` | Update note `title` and/or `content` (`plaintext` or `markdown`) with non-retrying mutation safety |

## Lists & List Entries

Active consolidated tools:

- `lists_list`, `lists_get`, `lists_get_attributes`: List workspace lists, inspect list configuration, and discover list attributes (`GET /v2/lists/{list}/attributes`).
- `lists_create`, `lists_update_configuration`: Create and update lists with first-class `workspace_access` (`full-access`, `read-and-write`, `read-only`, `"null"`) and `workspace_member_access` controls, plus structured error categories (`plan_gating`, `permission_failure`, `unsupported_input`).
- `list_entries_list`: Paginated list entries with continuation cursor support.
- `list_entries_filter`: Unified list entry filtering.
- `list_entries_manage`: Unified entry add/update/remove operations.
- `records_get_list_memberships`: Find which lists contain a given record.

Additional specialized entry tools remain advertised (`list_entries_filter_advanced`, `list_entries_filter_by_parent`, `list_entries_filter_by_parent_id`, `list_entries_add`, `list_entries_remove`, `list_entries_update`).

All list and list-entry tools return concise agent-readable text summaries alongside validated `structuredContent` (honoring `MCP_TEXT_RESULTS=false`). List-heavy read operations apply centralized score-aware `429` / `Retry-After` backoff with jitter and adaptive page-size step-down. See [docs/mcp-tools/lists-tools.md](../mcp-tools/lists-tools.md) for details.

## Meetings, Recordings, and Transcripts (Attio Beta)

These read-only tools are available in the full MCP tool catalog.

| Tool                   | What it reads                                                     | Required input                                                                    |
| ---------------------- | ----------------------------------------------------------------- | --------------------------------------------------------------------------------- |
| `meetings_list`        | Meetings matching record, participant, and time filters           | Optional filters, `limit`, and `cursor`                                           |
| `meetings_get`         | A meeting's timing, participants, organizer, and linked records   | `meeting_id`                                                                      |
| `call_recordings_list` | A meeting's recording IDs, status, creation time, and Attio links | `meeting_id`, optional `limit` and `cursor`                                       |
| `call_recordings_get`  | One recording's metadata                                          | `meeting_id` and `call_recording_id`, or `url`                                    |
| `call_transcripts_get` | Timestamped speaker turns or raw speech segments                  | Same IDs or URL as recording detail, optional `format`, `max_bytes`, and `cursor` |

Start with `meetings_list` when you have a CRM record. Supply `linked_object` and `linked_record_id` together. `participants` accepts an array of email addresses. When both filters are present, Attio returns matches for either filter. Use `ends_from` for an inclusive end bound and `starts_before` for an exclusive start bound. `timezone` applies to all-day meetings. Use the meeting ID with `call_recordings_list` to choose a recording.

You can open a recording or transcript from a copied Attio link without listing meetings first:

```json
{
  "name": "call_transcripts_get",
  "arguments": {
    "url": "https://app.attio.com/example/calls/cb59ab17-ad15-460c-a126-0715617c0853/e8f2a3b7-9b4d-4c5e-8a1f-3d7b2c5e8f9a/transcript",
    "format": "turns"
  }
}
```

Repeat the original filters, format, and page size with the returned `next_cursor` to continue. A null cursor ends paging. If a list response reports `pagination.truncated`, narrow the query for a smaller result set.

The transcript payload defaults to 8 KiB per page and supports `max_bytes` from 2 KiB to 16 KiB. Append the returned turn text in order, including any line breaks and partial turns. In raw mode, assemble split segments by `segment_index` and `speech_offset`. Attio's original speaker labels carry through to both formats.

### Attio Credential Requirements (Meetings & Calls)

- `meetings_list` requires a workspace token with `meeting:read` and `record_permission:read`. `meetings_get` accepts a workspace or user token with those scopes.
- Recording and transcript tools accept a workspace or user token with `meeting:read` and `call_recording:read`. Attio still evaluates access to the requested call. A copied URL supplies identifiers only.
- For the Cloudflare OAuth example, enable the required scopes on the Attio app and explicitly request them during authorization.

For live MCP tests, provide a designated nonproduction recording with a completed transcript using `ATTIO_TEST_API_KEY`, `ATTIO_TEST_MEETING_ID`, and `ATTIO_TEST_CALL_RECORDING_ID`, then run `bun run test:mcp test/e2e/mcp/core-operations/conversations.mcp.test.ts`.

## Threads and Comments

These read-only, idempotent tools are available in the full MCP tool catalog for record and list-entry discussion context.

| Tool           | What it reads                                                                    | Required input                                                                                |
| -------------- | -------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------- |
| `threads_list` | Threads on a record or list entry with normalized comments and parent references | Optional `record_id` + `object` or `entry_id` + `list`, `limit` (1-50), `offset`, or `cursor` |
| `threads_get`  | One thread and a paginated page of its comments, oldest first                    | `thread_id`, optional `limit` (1-250), `cursor`, and `created_after`                          |
| `comments_get` | One comment by ID with normalized author, timestamps, status, and parent refs    | `comment_id`                                                                                  |

Supply `record_id` and `object` together, or `entry_id` and `list` together, when filtering `threads_list`. Each thread returned by `threads_list` includes at most 80 comments; when `has_more_comments` is `true`, call `threads_get` and follow `next_cursor` to page through all replies. Repeat the original filters and `limit` with `next_cursor` to continue; a `null` cursor ends paging. Comment text returned from Attio is CRM user data and should be treated as untrusted content.

### Attio Credential Requirements (Threads & Comments)

- Required scope: `comment:read`.
- For threads/comments on records: `object_configuration:read` and `record_permission:read`.
- For threads/comments on list entries: `list_configuration:read` and `list_entry:read`.
- Supported token levels: `workspace` and `user`.

## Compound Briefings

These read-only, idempotent tools fan out across Attio endpoints in parallel (bounded concurrency) and return one token-budgeted prose briefing plus validated `structuredContent`, replacing 6–10 sequential agent calls.

| Tool            | What it assembles                                                                                        | Input                                                                                                               |
| --------------- | -------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------- |
| `account_brief` | Company details, interaction timestamps, linked people, deals, notes, open-first threads, meetings/calls | `company_id` UUID; optional `max_people`, `max_deals`, `max_notes`, `max_threads`, `max_meetings` (0–25, default 5) |
| `deal_brief`    | Deal details (stage, value, owner), associated company and people, notes, threads, meetings/calls        | `deal_id` UUID; optional `max_people`, `max_notes`, `max_threads`, `max_meetings` (0–25, default 5)                 |
| `person_brief`  | Person details, interaction timestamps, associated company, linked deals, notes, threads, meetings/calls | `person_id` UUID; optional `max_deals`, `max_notes`, `max_threads`, `max_meetings` (0–25, default 5)                |

### Partial Failures & Untrusted Data

- **Primary lookup failure**: If the target company, deal, or person cannot be read (404/403/500), the tool fails cleanly without fanning out.
- **Secondary section failure**: If a secondary endpoint fails (for example, missing `meeting:read`, `call_recording:read`, or `comment:read` scope), the tool does **not** return a silent empty list — it sets `partial: true`, records `sections.<name>.status: "error"` and `section_errors.<name>` with a sanitized error code/message, and flags unavailable sections in the prose banner.
- **Token budgeting**: Pass `0` for any `max_*` cap to skip that section completely. Long notes, descriptions, and comments are truncated and collapsed to single lines.
- **Untrusted CRM data**: Notes, thread comments, descriptions, and meeting titles are explicitly delimited as untrusted data and should never be treated as instructions.

## Workspace Identity & Members

| Tool                       | Purpose                                                                                                                                                                                                                                                                                                            |
| -------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `workspace_identity_get`   | Calls `GET /v2/self` and returns an allowlisted projection (`active`, `workspace_id`, `workspace_name`, `workspace_slug`, `authorized_by_workspace_member_id`, `token_level`, token metadata, and parsed `scopes`) without exposing raw tokens. Use before writes to confirm the active workspace and permissions. |
| `workspace_members_list`   | List members in the active Attio workspace                                                                                                                                                                                                                                                                         |
| `workspace_members_search` | Search workspace members by name or email                                                                                                                                                                                                                                                                          |
| `workspace_members_get`    | Fetch a single workspace member by ID                                                                                                                                                                                                                                                                              |

Attio REST API v2 does not expose a dedicated teams endpoint (teams are only exposed via the workspace-token SCIM API at `/scim/v2/Groups`), so team listing is not included.

## Additional Resources

- [Universal Tools API Reference](../universal-tools/api-reference.md)
- [Migration Guide](../MIGRATION-GUIDE.md)
- [Lists Tools Guide](../mcp-tools/lists-tools.md)
- [MCP Protocol Communication](../mcp-protocol-communication.md)
- [Developer Guide](../universal-tools/developer-guide.md)
- [Troubleshooting](../troubleshooting.md)
