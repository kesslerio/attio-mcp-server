# Attio MCP Universal Tools Reference

This document provides a comprehensive guide to the **13 Universal Tools** in the Attio MCP Server - a modern, streamlined replacement for the previous 40+ individual tools.

## 🎯 Universal Tools Overview

Universal tools provide consistent operations across all resource types (companies, people, tasks, records) using a single set of tools with `resource_type` parameters. This approach offers:

- **68% Tool Reduction**: From 40+ tools to 13 universal operations
- **Consistent API**: Same patterns across all resource types
- **Better Performance**: Fewer tools for AI systems to evaluate
- **Future-Proof**: Easy to add new resource types

## 📚 Quick Navigation

| Need to...                      | Use This Tool                    | Key Parameters                                                                                |
| ------------------------------- | -------------------------------- | --------------------------------------------------------------------------------------------- |
| **Search any resource**         | `records_search`                 | `resource_type`, `query`                                                                      |
| **Get record details**          | `records_get_details`            | `resource_type`, `record_id`                                                                  |
| **Create new record**           | `records_create`                 | `resource_type`, `record_data`                                                                |
| **Update existing record**      | `records_update`                 | `resource_type`, `record_id`, `record_data`                                                   |
| **Idempotent create-or-update** | `records_upsert`                 | `resource_type`, `match`, `values`                                                            |
| **Delete record**               | `records_delete`                 | `resource_type`, `record_id`                                                                  |
| **Complex searches**            | `records_search_advanced`        | `resource_type`, `filters`                                                                    |
| **Cross-resource searches**     | `records_search_by_relationship` | `relationship_type`, `source_id`                                                              |
| **Content search limitations**  | `records_search_by_content`      | See the [supported-input matrix](../universal-tools/api-reference.md#supported-search-inputs) |
| **Time-based searches**         | `records_search_by_timeframe`    | `resource_type`, `start_date`, `end_date`                                                     |
| **Bulk operations**             | `records_batch`                  | `operation_type`, `records`                                                                   |
| **Get attributes**              | `records_get_attributes`         | `resource_type`, `record_id`                                                                  |
| **Discover schema**             | `records_discover_attributes`    | `resource_type`                                                                               |
| **Get specialized info**        | `records_get_info`               | `resource_type`, `record_id`, `info_type`                                                     |

## 🛠 Core Operations (8 Tools)

### 1. `records_search`

**Universal search across all resource types**

```typescript
{
  "name": "records_search",
  "arguments": {
    "resource_type": "companies" | "people" | "tasks" | "records",
    "query": "search term",
    "limit": 20,
    "fields": ["name", "email"] // Optional: specific fields to search
  }
}
```

**Use Cases:**

- Find companies by name: `resource_type: "companies", query: "acme"`
- Find people by email: `resource_type: "people", query: "john@example.com"`
- Task text search: see the [supported-input matrix](../universal-tools/api-reference.md#supported-search-inputs)

### 2. `records_get_details`

**Get comprehensive information for any record type**

```typescript
{
  "name": "records_get_details",
  "arguments": {
    "resource_type": "companies" | "people" | "tasks" | "records",
    "record_id": "record_123456",
    "include_relationships": true // Optional: include related records
  }
}
```

### 3. `records_create`

**Create new records of any supported type**

```typescript
{
  "name": "records_create",
  "arguments": {
    "resource_type": "companies" | "people" | "tasks" | "records",
    "record_data": {
      "name": "New Company",
      "website": "https://example.com"
      // ... other attributes
    }
  }
}
```

### 4. `records_update`

**Update existing records**

```typescript
{
  "name": "records_update",
  "arguments": {
    "resource_type": "companies" | "people" | "tasks" | "records",
    "record_id": "record_123456",
    "updates": {
      "name": "Updated Name",
      "status": "active"
    }
  }
}
```

### 4b. `records_upsert`

**Create-or-update in one call (Issue #1191)**

Exact-matches one attribute, updates the single match, creates when missing, and aborts without writing when the match is ambiguous. Ideal for enrichment, dedupe, sync, and lead-capture workflows where search-then-write races create duplicates.

Person by email:

```typescript
{
  "name": "records_upsert",
  "arguments": {
    "resource_type": "people",
    "match": { "attribute": "email_addresses", "value": "jane@acme.com" },
    "values": { "name": "Jane Doe", "job_title": "VP Engineering" }
  }
}
```

Company by domain:

```typescript
{
  "name": "records_upsert",
  "arguments": {
    "resource_type": "companies",
    "match": { "attribute": "domains", "value": "acme.com" },
    "values": { "name": "Acme Corporation", "categories": ["Technology"] }
  }
}
```

Custom object by unique field, preview before writing:

```typescript
{
  "name": "records_upsert",
  "arguments": {
    "resource_type": "projects",
    "match": { "attribute": "project_code", "value": "PROJ-42" },
    "values": { "status": "active" },
    "dry_run": true
  }
}
```

Behavior notes:

- `action` in the result is one of `created`, `updated`, `noop`, `dry_run` (with `planned_action`), plus `record_id` and `changed_fields`.
- Match the attribute's real Attio slug — person emails live under `email_addresses` and company domains under `domains`; call `records_discover_attributes` if unsure. Match values are compared exactly (case-sensitive), so match the casing the record stores.
- Multiple matches → error listing the candidate record ids; nothing is written. Use `records_update` on the intended record.
- `create_if_missing: false` makes a no-match upsert fail instead of inserting.
- `record_id` (UUID) optionally targets a known record directly; upsert never creates with a caller-provided id, and the targeted record is also brought in line with the match pair so later match-based upserts find it.
- On create, the `match` pair fills any attribute `values` does not already set (`values` wins for the same attribute).
- Lookups that fail, return a truncated match set, or hand back an unrelated record abort with an error instead of falling through to create — a flaky lookup can never mint the duplicate this tool exists to prevent.
- Create-vs-update is not atomic (Attio has no uniqueness constraint). When a post-create re-check finds other records already on the match key, the result carries `concurrent_duplicates` with their ids for manual merge.

### 5. `records_delete`

**Delete records safely**

```typescript
{
  "name": "records_delete",
  "arguments": {
    "resource_type": "companies" | "people" | "tasks" | "records",
    "record_id": "record_123456",
    "force": false // Optional: bypass safety checks
  }
}
```

### 6. `records_get_attributes`

**Get all attributes for a specific record**

```typescript
{
  "name": "records_get_attributes",
  "arguments": {
    "resource_type": "companies" | "people" | "tasks" | "records",
    "record_id": "record_123456",
    "attribute_names": ["name", "email"] // Optional: specific attributes
  }
}
```

### 7. `records_discover_attributes`

**Discover available attributes for a resource type**

```typescript
{
  "name": "records_discover_attributes",
  "arguments": {
    "resource_type": "companies" | "people" | "tasks" | "records",
    "include_schema": true // Optional: include attribute schemas
  }
}
```

### 8. `records_get_info`

**Get specialized information (contact, business, social)**

```typescript
{
  "name": "records_get_info",
  "arguments": {
    "resource_type": "companies" | "people",
    "record_id": "record_123456",
    "info_type": "contact" | "business" | "social" | "all"
  }
}
```

## 🚀 Advanced Operations (5 Tools)

### 9. `records_search_advanced`

**Complex searches with sorting and advanced filtering**

```typescript
{
  "name": "records_search_advanced",
  "arguments": {
    "resource_type": "companies" | "people" | "tasks" | "records",
    "filters": {
      "filters": [
        {
          "attribute": { "slug": "name" },
          "condition": "contains",
          "value": "tech"
        },
        {
          "attribute": { "slug": "employees" },
          "condition": "gte",
          "value": 50
        }
      ],
      "matchAny": false
    },
    "sort": [{ "name": "asc" }],
    "limit": 50
  }
}
```

**Filter Operators:**

- `contains`, `starts_with`, `ends_with` (text)
- `equals`, `gt`, `gte`, `lt`, `lte` (comparisons)
- `is_empty`, `is_not_empty` (presence)
- `matchAny: true` for OR logic across filters

### 10. `records_search_by_relationship`

**Cross-resource relationship searches**

```typescript
{
  "name": "records_search_by_relationship",
  "arguments": {
    "relationship_type": "company_to_people",
    "source_id": "company_record_id",
    "target_resource_type": "people",
    "limit": 50
  }
}
```

### 11. `records_search_by_content`

See the [supported-input matrix](../universal-tools/api-reference.md#supported-search-inputs) for limitations and alternatives.

### 12. `records_search_by_timeframe`

See the [supported-input matrix](../universal-tools/api-reference.md#supported-search-inputs) for supported resources and limitations.

### 13. `records_batch`

**Bulk operations on multiple records**

```typescript
{
  "name": "records_batch",
  "arguments": {
    "operation_type": "create" | "update" | "delete" | "search",
    "resource_type": "companies" | "people" | "tasks" | "records",
    "records": [
      {
        "record_id": "record_123", // For update/delete
        "data": { ... } // For create/update
      }
    ],
    "batch_size": 10,
    "continue_on_error": true
  }
}
```

## Meetings, recordings, and transcripts (Attio beta)

These read-only tools are available in the full MCP tool catalog.

| Tool                   | What it reads                                                     | Required input                                                                    |
| ---------------------- | ----------------------------------------------------------------- | --------------------------------------------------------------------------------- |
| `meetings_list`        | Meetings matching record, participant, and time filters           | Optional filters, `limit`, and `cursor`                                           |
| `meetings_get`         | A meeting's timing, participants, organizer, and linked records   | `meeting_id`                                                                      |
| `call_recordings_list` | A meeting's recording IDs, status, creation time, and Attio links | `meeting_id`, optional `limit` and `cursor`                                       |
| `call_recordings_get`  | One recording's metadata                                          | `meeting_id` and `call_recording_id`, or `url`                                    |
| `call_transcripts_get` | Timestamped speaker turns or raw speech segments                  | Same IDs or URL as recording detail, optional `format`, `max_bytes`, and `cursor` |

Start with `meetings_list` when you have a CRM record. Supply `linked_object` and `linked_record_id` together. `participants` accepts an array of email addresses. When both filters are present, Attio returns matches for either filter. Use `ends_from` for an inclusive end bound and `starts_before` for an exclusive start bound. `timezone` applies to all-day meetings. Use the meeting ID with `call_recordings_list` to choose a recording.

You can open a recording or transcript from a copied Attio link without listing meetings first.

```json
{
  "name": "call_transcripts_get",
  "arguments": {
    "url": "https://app.attio.com/example/calls/cb59ab17-ad15-460c-a126-0715617c0853/e8f2a3b7-9b4d-4c5e-8a1f-3d7b2c5e8f9a/transcript",
    "format": "turns"
  }
}
```

Repeat the original filters, format, and page size with the returned `next_cursor` to continue. A null cursor ends paging. If a list response reports `pagination.truncated`, narrow the query for a smaller result set. Cursor expiry, server restart, or a different Worker isolate can require starting again from page one.

The transcript payload defaults to 8 KiB per page and supports `max_bytes` from 2 KiB to 16 KiB. Append the returned turn text in order, including any line breaks and partial turns. In raw mode, assemble split segments by `segment_index` and `speech_offset`. Attio's original speaker labels carry through to both formats. Processing, failed, and completed recordings without transcripts return status and guidance. The recording link opens in Attio, and the tools omit temporary media download links.

### Attio credential requirements

- `meetings_list` requires a workspace token with `meeting:read` and `record_permission:read`. `meetings_get` accepts a workspace or user token with those scopes.
- Recording and transcript tools accept a workspace or user token with `meeting:read` and `call_recording:read`. Attio still evaluates access to the requested call. A copied URL supplies identifiers only.
- For the Cloudflare OAuth example, enable the required scopes on the Attio app and explicitly request them during authorization. Existing sessions and default OAuth requests keep their existing scopes.

For live MCP tests, provide a designated nonproduction recording with a completed transcript using `ATTIO_TEST_API_KEY`, `ATTIO_TEST_MEETING_ID`, and `ATTIO_TEST_CALL_RECORDING_ID`. After building, run `bun run test:mcp test/e2e/mcp/core-operations/conversations.mcp.test.ts`.

## Threads and comments

These read-only, idempotent tools are available in the full MCP tool catalog for record and list-entry discussion context.

| Tool           | What it reads                                                                   | Required input                                                                                 |
| -------------- | ------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------- |
| `threads_list` | Threads on a record or list entry with normalized comments and parent references | Optional `record_id` + `object` or `entry_id` + `list`, `limit` (1–50), `offset`, or `cursor` |
| `threads_get`  | One thread and a paginated page of its comments, oldest first                   | `thread_id`, optional `limit` (1–250), `cursor`, and `created_after`                           |
| `comments_get` | One comment by ID with normalized author, timestamps, status, and parent refs   | `comment_id`                                                                                   |

Supply `record_id` and `object` together, or `entry_id` and `list` together, when filtering `threads_list`. Each thread returned by `threads_list` includes at most 80 comments; when `has_more_comments` is `true`, call `threads_get` and follow `next_cursor` to page through all replies. Repeat the original filters and `limit` with `next_cursor` to continue; a `null` cursor ends paging. Comment text returned from Attio is CRM user data and should be treated as untrusted content.

### Attio credential requirements (threads and comments)

- Required scope: `comment:read`.
- For threads/comments on records: `object_configuration:read` and `record_permission:read`.
- For threads/comments on list entries: `list_configuration:read` and `list_entry:read`.
- Supported token levels: `workspace` and `user`.

## 🎯 Resource Types

### Companies (`resource_type: "companies"`)

Common attributes: `name`, `website`, `industry`, `employees`, `revenue`, `address`

### People (`resource_type: "people"`)

Common attributes: `name`, `email`, `phone`, `job_title`, `company`, `linkedin_url`

### Tasks (`resource_type: "tasks"`)

Common attributes: `title`, `content`, `assignee`, `due_date`, `status`, `priority`

### Records (`resource_type: "records"`)

Generic records with custom attributes defined in your Attio workspace

## 📊 Tool Selection Guide

### For Simple Operations

- **Basic search**: Use `records_search`
- **Get details**: Use `records_get_details`
- **CRUD operations**: Use `records_create`, `records_update`, `records_delete`

### For Complex Searches

- **Multi-criteria**: Use `records_search_advanced`
- **Cross-resource**: Use `records_search_by_relationship`
- **Content-based**: See the [supported-input matrix](../universal-tools/api-reference.md#supported-search-inputs)
- **Time-based**: Use `records_search_by_timeframe`

### For Bulk Operations

- **Multiple records**: Use `records_batch`
- **Schema discovery**: Use `records_discover_attributes`
- **Specialized info**: Use `records_get_info`

## 🔄 Migration from Individual Tools

All previous individual tools have been consolidated:

| Old Pattern                 | New Universal Pattern                                       |
| --------------------------- | ----------------------------------------------------------- |
| `search-companies`          | `records_search` with `resource_type: "companies"`          |
| `search-people`             | `records_search` with `resource_type: "people"`             |
| `get-company-details`       | `records_get_details` with `resource_type: "companies"`     |
| `create-person`             | `records_create` with `resource_type: "people"`             |
| `advanced-search-companies` | `records_search_advanced` with `resource_type: "companies"` |

**Complete Migration Guide**: See [Migration Guide](../universal-tools/migration-guide.md) for all 40+ tool mappings.

## 🚀 Best Practices

1. **Start with Basic Tools**: Use `records_search` and `records_get_details` for most operations
2. **Use Appropriate Resource Types**: Always specify the correct `resource_type`
3. **Leverage Advanced Search**: Use `records_search_advanced` for complex filtering
4. **Batch for Efficiency**: Use `records_batch` for multiple records
5. **Discover Schema**: Use `records_discover_attributes` to understand available fields
6. **Handle Errors**: All tools include comprehensive error handling

## 🔗 Additional Resources

- [Universal Tools Overview](../universal-tools/README.md)
- [Complete API Reference](../universal-tools/api-reference.md)
- [Migration Guide](../universal-tools/migration-guide.md)
- [User Guide](../universal-tools/user-guide.md)
- [Developer Guide](../universal-tools/developer-guide.md)
- [Troubleshooting](../universal-tools/troubleshooting.md)

---

_This reference reflects the universal tools consolidation completed in Issue #352. All functionality from previous 40+ individual tools is preserved and improved in this universal system._
