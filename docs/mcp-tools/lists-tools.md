# Attio MCP Lists Tools

The Attio MCP server provides tools for listing, inspecting, filtering, configuring, and managing entries in Attio lists.

## Agent-Readable Summaries & Structured Output

All active list tools (`lists_list`, `lists_get`, `list_entries_list`, `list_entries_filter`, `list_entries_manage`, `records_get_list_memberships`, `lists_create`, `lists_update_configuration`, and deprecated aliases) return a dual-channel MCP result:

- **`structuredContent` (and `content[0]`)**: The validated machine-readable JSON envelope for programmatic clients.
- **`content[1]`**: A concise, human-readable summary for conversational MCP clients (list name, API slug, IDs, parent record, key fields, filter/action context, and pagination hints). Set `MCP_TEXT_RESULTS=false` to omit the prose block while keeping `structuredContent` and `content[0]` unchanged.

Example summaries emitted in `content[1]`:

```text
# lists_list
Found 2 lists:
1. Sales Pipeline [companies] (slug: sales-pipeline, ID: list-1, 42 entries)
2. Recruiting Tracker [people] (ID: list-2)

# list_entries_list (paginated)
Found 2 list entries (showing 21-22; more available via next_cursor):
1. Entry entry-1 | Parent: Acme Corp (companies: comp-1) | stage: Demo Scheduling, priority: High
2. Entry entry-2 | Parent: Globex (companies: comp-2) | stage: Qualified

# list_entries_filter
Matched 1 list entry (filter: stage equals "Qualified"):
1. Entry entry-10 | Parent: companies: comp-10 | stage: Qualified, priority: High

# list_entries_manage (update / remove)
Updated list entry:
- Entry ID: entry-42
- List ID: list-99
- Updated Values: stage: Negotiation, priority: High

Removed list entry entry-42 from list list-99.
```

## Available Tools

### records_get_list_memberships

Find all lists that a specific record (company, person, etc.) belongs to.

#### Parameters

| Parameter          | Type    | Description                                                   | Required |
| ------------------ | ------- | ------------------------------------------------------------- | -------- |
| recordId           | string  | ID of the record to find in lists                             | Yes      |
| objectType         | string  | Type of record (e.g., "companies", "people")                  | No       |
| includeEntryValues | boolean | Whether to include entry values in the response (e.g., stage) | No       |
| batchSize          | number  | Number of lists to process in parallel (1-20, default: 5)     | No       |

#### Example Usage

```json
{
  "name": "records_get_list_memberships",
  "arguments": {
    "recordId": "company_01abcdef"
  }
}
```

```json
{
  "name": "records_get_list_memberships",
  "arguments": {
    "recordId": "person_02ghijkl",
    "objectType": "people",
    "includeEntryValues": true
  }
}
```

#### Response Format

```json
{
  "content": [
    {
      "type": "text",
      "text": "Found 2 list membership(s):\n\n- List: Sales Pipeline (ID: list_01abcdef)\n  Entry ID: entry_03mnopqr\n  Entry Values:\n    stage: Negotiation\n    priority: High\n    expected_value: 75000\n\n- List: Key Accounts (ID: list_04stuvwx)\n  Entry ID: entry_05yzabcd"
    }
  ],
  "isError": false,
  "metadata": {
    "memberships": [
      {
        "listId": "list_01abcdef",
        "listName": "Sales Pipeline",
        "entryId": "entry_03mnopqr",
        "entryValues": {
          "stage": "Negotiation",
          "priority": "High",
          "expected_value": 75000
        }
      },
      {
        "listId": "list_04stuvwx",
        "listName": "Key Accounts",
        "entryId": "entry_05yzabcd"
      }
    ]
  }
}
```

### list-lists

Get all lists in the Attio workspace.

#### Parameters

| Parameter  | Type   | Description                                               | Required |
| ---------- | ------ | --------------------------------------------------------- | -------- |
| limit      | number | Maximum number of lists to return (default: 20)           | No       |
| objectSlug | string | Filter lists by object type (e.g., 'people', 'companies') | No       |

#### Example Usage

```json
{
  "name": "list-lists",
  "arguments": {
    "limit": 10
  }
}
```

```json
{
  "name": "list-lists",
  "arguments": {
    "objectSlug": "people",
    "limit": 5
  }
}
```

#### Response Format

```json
{
  "content": [
    {
      "type": "text",
      "text": "Lists in Attio workspace:\n\n1. Sales Pipeline\n   ID: list_01abcdef\n   Object: companies\n   Description: Active sales opportunities\n\n2. Leads\n   ID: list_02ghijkl\n   Object: people\n   Description: Potential leads to contact\n\n3. Enterprise Customers\n   ID: list_03mnopqr\n   Object: companies\n   Description: Enterprise-tier customers\n\nShowing 3 of 3 total lists."
    }
  ],
  "isError": false,
  "metadata": {
    "items": [
      {
        "id": "list_01abcdef",
        "name": "Sales Pipeline",
        "description": "Active sales opportunities",
        "object_slug": "companies",
        "workspace_id": "workspace_01abcdef",
        "created_at": "2023-01-15T10:00:00Z",
        "updated_at": "2023-05-20T14:30:00Z"
      },
      {
        "id": "list_02ghijkl",
        "name": "Leads",
        "description": "Potential leads to contact",
        "object_slug": "people",
        "workspace_id": "workspace_01abcdef",
        "created_at": "2023-02-10T09:15:00Z",
        "updated_at": "2023-06-01T11:45:00Z"
      },
      {
        "id": "list_03mnopqr",
        "name": "Enterprise Customers",
        "description": "Enterprise-tier customers",
        "object_slug": "companies",
        "workspace_id": "workspace_01abcdef",
        "created_at": "2023-03-05T13:30:00Z",
        "updated_at": "2023-05-25T16:20:00Z"
      }
    ],
    "pagination": {
      "total": 3,
      "hasMore": false
    }
  }
}
```

### get-list

Get detailed information about a specific list.

#### Parameters

| Parameter | Type   | Description | Required |
| --------- | ------ | ----------- | -------- |
| id        | string | List ID     | Yes      |

#### Example Usage

```json
{
  "name": "get-list",
  "arguments": {
    "id": "list_01abcdef"
  }
}
```

#### Response Format

```json
{
  "content": [
    {
      "type": "text",
      "text": "List Details:\n\nName: Sales Pipeline\nID: list_01abcdef\nObject Type: companies\nDescription: Active sales opportunities\nCreated: 2023-01-15\nLast Updated: 2023-05-20\nEntry Count: 24"
    }
  ],
  "isError": false,
  "metadata": {
    "list": {
      "id": "list_01abcdef",
      "name": "Sales Pipeline",
      "description": "Active sales opportunities",
      "object_slug": "companies",
      "workspace_id": "workspace_01abcdef",
      "created_at": "2023-01-15T10:00:00Z",
      "updated_at": "2023-05-20T14:30:00Z",
      "entry_count": 24,
      "columns": [
        {
          "id": "column_01abcdef",
          "name": "Stage",
          "type": "select"
        },
        {
          "id": "column_02ghijkl",
          "name": "Deal Size",
          "type": "currency"
        },
        {
          "id": "column_03mnopqr",
          "name": "Expected Close Date",
          "type": "date"
        }
      ]
    }
  }
}
```

### list_entries_list

Get entries for a specific list.

#### Parameters

| Parameter | Type   | Description                                       | Required |
| --------- | ------ | ------------------------------------------------- | -------- |
| id        | string | List ID                                           | Yes      |
| limit     | number | Maximum number of entries to return (default: 20) | No       |
| offset    | number | Number of entries to skip (default: 0)            | No       |

#### Example Usage

```json
{
  "name": "list_entries_list",
  "arguments": {
    "id": "list_01abcdef",
    "limit": 5
  }
}
```

#### Response Format

```json
{
  "content": [
    {
      "type": "text",
      "text": "Entries for list 'Sales Pipeline':\n\n1. Acme Inc.\n   Entry ID: entry_01abcdef\n   Record ID: company_01abcdef\n   Stage: Negotiation\n   Deal Size: $75,000\n   Expected Close Date: 2023-07-15\n\n2. TechCorp\n   Entry ID: entry_02ghijkl\n   Record ID: company_03stuvwx\n   Stage: Proposal\n   Deal Size: $120,000\n   Expected Close Date: 2023-08-10\n\n3. GlobalSoft\n   Entry ID: entry_03mnopqr\n   Record ID: company_04yzabcd\n   Stage: Discovery\n   Deal Size: $50,000\n   Expected Close Date: 2023-09-05\n\nShowing 3 of 24 total entries."
    }
  ],
  "isError": false,
  "metadata": {
    "items": [
      {
        "id": "entry_01abcdef",
        "list_id": "list_01abcdef",
        "record_id": "company_01abcdef",
        "created_at": "2023-04-10T11:30:00Z",
        "updated_at": "2023-06-02T14:15:00Z",
        "values": {
          "Stage": "Negotiation",
          "Deal Size": "$75,000",
          "Expected Close Date": "2023-07-15"
        },
        "record": {
          "id": {
            "record_id": "company_01abcdef"
          },
          "values": {
            "name": [{ "value": "Acme Inc." }]
          }
        }
      },
      {
        "id": "entry_02ghijkl",
        "list_id": "list_01abcdef",
        "record_id": "company_03stuvwx",
        "created_at": "2023-04-25T09:45:00Z",
        "updated_at": "2023-05-30T16:30:00Z",
        "values": {
          "Stage": "Proposal",
          "Deal Size": "$120,000",
          "Expected Close Date": "2023-08-10"
        },
        "record": {
          "id": {
            "record_id": "company_03stuvwx"
          },
          "values": {
            "name": [{ "value": "TechCorp" }]
          }
        }
      },
      {
        "id": "entry_03mnopqr",
        "list_id": "list_01abcdef",
        "record_id": "company_04yzabcd",
        "created_at": "2023-05-12T13:20:00Z",
        "updated_at": "2023-05-12T13:20:00Z",
        "values": {
          "Stage": "Discovery",
          "Deal Size": "$50,000",
          "Expected Close Date": "2023-09-05"
        },
        "record": {
          "id": {
            "record_id": "company_04yzabcd"
          },
          "values": {
            "name": [{ "value": "GlobalSoft" }]
          }
        }
      }
    ],
    "pagination": {
      "total": 24,
      "hasMore": true,
      "nextCursor": "cursor_hash_value"
    }
  }
}
```

### add-to-list

Add a record to a list.

#### Parameters

| Parameter | Type   | Description                  | Required |
| --------- | ------ | ---------------------------- | -------- |
| listId    | string | List ID                      | Yes      |
| recordId  | string | Record ID to add to the list | Yes      |

#### Example Usage

```json
{
  "name": "add-to-list",
  "arguments": {
    "listId": "list_01abcdef",
    "recordId": "company_05efghij"
  }
}
```

#### Response Format

```json
{
  "content": [
    {
      "type": "text",
      "text": "Successfully added Innovatech to list 'Sales Pipeline'.\n\nEntry ID: entry_04stuvwx\nRecord ID: company_05efghij\nList ID: list_01abcdef"
    }
  ],
  "isError": false,
  "metadata": {
    "entry": {
      "id": "entry_04stuvwx",
      "list_id": "list_01abcdef",
      "record_id": "company_05efghij",
      "created_at": "2023-06-15T10:30:00Z",
      "updated_at": "2023-06-15T10:30:00Z",
      "values": {},
      "record": {
        "id": {
          "record_id": "company_05efghij"
        },
        "values": {
          "name": [{ "value": "Innovatech" }]
        }
      }
    }
  }
}
```

### remove-from-list

Remove a record from a list.

#### Parameters

| Parameter | Type   | Description        | Required |
| --------- | ------ | ------------------ | -------- |
| listId    | string | List ID            | Yes      |
| entryId   | string | Entry ID to remove | Yes      |

#### Example Usage

```json
{
  "name": "remove-from-list",
  "arguments": {
    "listId": "list_01abcdef",
    "entryId": "entry_02ghijkl"
  }
}
```

#### Response Format

```json
{
  "content": [
    {
      "type": "text",
      "text": "Successfully removed TechCorp (entry_02ghijkl) from list 'Sales Pipeline'."
    }
  ],
  "isError": false,
  "metadata": {
    "success": true,
    "listId": "list_01abcdef",
    "entryId": "entry_02ghijkl"
  }
}
```

## Implementation Details

### List Operations

The Lists API implements a set of operations for managing lists and list entries in Attio:

- `getAllLists`: Get all lists in the workspace, optionally filtered by object type
- `getListDetails`: Get detailed information about a specific list
- `getListEntries`: Get entries for a specific list, with paging support
- `addRecordToList`: Add a record to a list
- `removeRecordFromList`: Remove a record from a list
- `getRecordListMemberships`: Find all lists that a specific record belongs to

### Fallback Endpoints for List Entries

`getListEntries` delegates to the shared list-entry API operation; the former
alternate-endpoint fallback has been removed. See
[`getListEntries`](../../src/api/operations/lists.ts) for the request implementation.

### Retry Logic

See [API call retry logic](../api/error-handling.md#api-call-retry-logic)
for read retry eligibility and mutation recovery constraints.

### Response Formatting

All responses follow a standardized format for consistency:

```typescript
{
  content: [{ type: 'text', text: '...' }],
  isError: false,
  metadata: { ... }
}
```

This provides both human-readable text responses and structured metadata that can be used programmatically.

### Finding List Memberships

The `getRecordListMemberships` function implements an efficient batch processing strategy to find all lists that contain a specific record:

```typescript
export async function getRecordListMemberships(
  recordId: string,
  objectType?: string,
  includeEntryValues: boolean = false,
  batchSize: number = 5
): Promise<ListMembership[]> {
  // 1. Get all lists in the workspace (filtered by objectType if provided)
  const lists = await getLists(objectType);

  // 2. Process lists in batches to avoid overwhelming the API
  for (let i = 0; i < lists.length; i += batchSize) {
    const batchLists = lists.slice(i, i + batchSize);

    // 3. Process each batch in parallel
    await Promise.all(
      batchLists.map(async (list) => {
        // 4. Get entries for this list
        const entries = await getListEntries(list.id);

        // 5. Filter entries to find those matching the record ID
        const matchingEntries = entries.filter(
          (entry) => entry.record_id === recordId
        );

        // 6. Add matching entries to results
        // ...
      })
    );
  }

  return allMemberships;
}
```

This efficient implementation:

- Optimizes API calls by filtering lists by object type
- Uses parallel processing for better performance
- Configurable batch size to control concurrency
- Continues processing remaining lists if one list fails
- Optionally includes entry values (like stages, statuses, etc.)
