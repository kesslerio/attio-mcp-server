# Universal Tools Developer Guide

Learn how to extend, customize, and contribute to the universal tools system. This guide covers architecture, implementation patterns, and best practices for developers working with the universal tool consolidation.

## Architecture Overview

### System Design

The universal tools system uses parameter-based routing to consolidate 40+ resource-specific tools into 13 universal operations:

```typescript
// Core architecture components
src/handlers/tool-configs/universal/
├── index.ts              // Main module exports and mappings
├── types.ts              // TypeScript type definitions
├── schemas.ts            // MCP-compliant JSON schemas
├── core/
│   ├── search-operations.ts        // Universal search tools
│   ├── record-details-operations.ts // Record detail retrieval
│   ├── crud-operations.ts          // Create/update/delete operations
│   ├── metadata-operations.ts      // Attribute discovery
│   ├── detailed-info-operations.ts // Detailed info formatting
│   ├── notes-operations.ts         // Note creation/listing
│   └── index.ts                    // Core tool aggregator exports
├── advanced-operations.ts // 5 advanced search/batch operations
└── shared-handlers.ts    // Common handler utilities
```

### Key Design Principles

1. **Parameter-Based Routing**: Use `resource_type` to route to appropriate handlers
2. **Schema Compliance**: Follow MCP protocol requirements (no oneOf/allOf at top level)
3. **Error Isolation**: Individual operation failures don't affect others
4. **Performance Optimization**: Built-in rate limiting and batch processing
5. **Type Safety**: Comprehensive TypeScript typing throughout

### Tool Configuration Pattern

Each universal tool follows this structure:

```typescript
export const toolConfig: UniversalToolConfig = {
  name: 'tool-name',
  handler: async (params: ToolParams): Promise<Result> => {
    // 1. Validate parameters
    validateUniversalToolParams('tool-name', params);

    // 2. Route to resource-specific handler
    return await handleUniversalOperation(params);
  },
  formatResult: (
    result: Result,
    resourceType?: UniversalResourceType
  ): string => {
    // ✅ NEW ARCHITECTURE (PR #483): Always returns string
    // - No environment-dependent behavior
    // - 89.7% performance improvement
    // - Type-safe Record<string, unknown> patterns
    return formatResult(result, resourceType);
  },
};
```

### Structured results (v2 boundary A)

`records_search` and `records_get_details` publish `outputSchema` through
`tools/list`. Their `tools/call` results include `structuredContent` with a stable
envelope. For both success and execution failure, `content[0].text` serializes
the final sanitized structured envelope for MCP clients that consume JSON text.
Optional human-readable prose follows in `content[1]`. With
`MCP_TEXT_RESULTS=false`, only the envelope JSON remains:

```typescript
// records_search
{ data: records, count: records.length, next_cursor, pagination }
// records_get_details (including task, list, and custom-object details)
{ data: record }
// execution failures
{ error: { code: 'PERMISSION_DENIED', message: '...', retryable: false } }
```

For example, read a record identifier from
`result.structuredContent.data.id.record_id`, or from
`JSON.parse(result.content[0].text).data.id.record_id`. Details JSON text retains
the `data` wrapper; search JSON text includes `data`, `count`, and `next_cursor`.
For a failed call, read `JSON.parse(result.content[0].text).error`; it contains
the same sanitized `code`, `message`, and `retryable` as `structuredContent.error`.
There is no third JSON block. Search counts describe the
returned array. `next_cursor` carries an opaque sealed continuation token on
supported families (U5) or null; see
[Collection Continuation](api-reference.md#collection-continuation-u5) for the
token contract. On bounded families the `pagination` disclosure states whether
the tool withheld capped results, and null there never guarantees an unbounded
search was complete.

The config owns its adapter and paired runtime/discovery schemas. The shared
result boundary validates JSON-compatible adapter data, sanitizes it, then
validates the final envelope before reporting success. Missing identifiers,
unsupported values, sanitizer fallbacks, and changed domain data produce
`RESULT_ENCODING_FAILED`, with `isError: true` and `retryable: false`. A prose
formatter failure leaves completed machine data successful.

Execution errors use the stable codes defined by
[`executionErrorCodes`](../../src/handlers/tools/result-schemas.ts);
`INVALID_CURSOR` is reserved for continuation. Messages retain sanitized guidance
and correlation references.
Read rate limits and upstream outages may be retryable; uncertain write outcomes
are non-retryable and require readback before another write. The execution
`retryable` field does not trigger a server retry; see
[API call retry logic](../api/error-handling.md#api-call-retry-logic) for automatic
retry and mutation fallback rules. Unknown tools and
malformed MCP requests remain protocol errors rather than execution results.

See [U1 delivery scope](u1-delivery-notes.md) for historical verification evidence.

### Structured core writes and notes (v2 boundary B)

`records_create`, `records_update`, `records_delete`, `records_upsert`,
`companies_create`, `companies_update`, `deals_create`, `deals_update`, `records_merge`,
`notes_create`, `notes_get`, `notes_list`, and `notes_update` also advertise output schemas and use the shared
validated result boundary, including the JSON-text ordering and prose opt-out
described above.

Create/update, `notes_create`, and `notes_update` results preserve their existing JSON projections:
record identifiers are in `structuredContent.id` (including `task_id`, `list_id`,
and `note_id`), while `notes_get` uses the `{ data: note }` details envelope. Delete results contain `{ success: true, record_id }`.
Upsert preserves `action`, optional `planned_action`, `record_id` (required except
for dry runs), `matched_on`, `changed_fields`, and optional `concurrent_duplicates`.
Merge preserves its dry-run plan/fingerprint, or its `complete`/`wait` mode,
status, `new_record_id`, and original IDs. Notes lists use the [collection envelope](api-reference.md#collection-continuation-u5).

See [API call retry logic](../api/error-handling.md#api-call-retry-logic) for
post-write decoding and uncertain-mutation recovery. Merge confirmation, plan
freshness, upsert dry-run, and scoped resource controls remain enforced by their
handlers.

### Structured universal reads and batches (v2 boundary C)

The remaining universal search, metadata, detailed-info, interaction, and batch
families also advertise output schemas and use the shared validated result
boundary, including the JSON-text ordering, prose opt-out, and execution errors
described above. Exact runtime and discovery schemas are derived together from
[`result-schemas.ts`](../../src/handlers/tools/result-schemas.ts); the read and
batch projections are owned by
[`read-result-adapters.ts`](../../src/handlers/tool-configs/universal/read-result-adapters.ts)
and each tool's `structuredOutput` adapter.

Advanced, relationship, content, and timeframe searches use the same collection
envelope as `records_search`. Metadata arrays include a response count; grouped
metadata and record attribute maps retain their native structure inside `data`.
Only discovery removes its service-generated string usage guidance; record
attribute maps and note bodies remain domain data. Attribute options retain
their IDs and titles inside `data`, with a response count and `attribute_type`
(`select` or `status`). Detailed info wraps the native record in `data`.
Interactions wrap record identity/name and interaction aggregates in `data`,
preserving dates and owner metadata. Metadata and options also include `pagination` disclosures as defined by the
[collection contract](api-reference.md#collection-continuation-u5). Metadata,
options, interaction, and batch envelopes have no continuation cursor.

`records_batch` and `records_batch_search` return per-input outcomes in `data`,
with a response count and a summary of total, successful, and failed items.
Outcomes retain input order and a zero-based `index`, including duplicate search
queries, plus `query` or `record_id` where supplied. Successful items carry
`result`; failed items carry the shared sanitized error fields. A completed batch
has `isError: false`, even if every item failed; a whole-call failure uses only
the shared error envelope and has `isError: true`. Legacy batch search now
retains query outcomes instead of flattening records and dropping failures.
Batch search is read-only; `records_batch` remains write-capable and requires
existing host controls. Batch writes are never replayed after result encoding or
companion formatting fails; uncertain completion requires readback before retry.

Connector and list/member/diagnostic families are covered by the next boundary;
see below. Every registered tool now reaches the shared result boundary. For
the removed registration surface, see the
[legacy migration guide](../MIGRATION-GUIDE.md#migration-2-legacy-tools--universal-tools-1022).

Verify deterministic contracts with
`bun run test:single test/handlers/tools/result-contract.test.ts test/handlers/tools/structured-protocol.test.ts test/handlers/tools/structured-writes-protocol.test.ts test/handlers/tools/universal-output-schemas.test.ts test/api/universal-batch-results.test.ts test/api/retry-safety.test.ts`.
After `bun run build`, run
`bun run test:mcp test/e2e/mcp/core-operations/structured-results.mcp.test.ts`
for real stdio discovery/error serialization. Its read-only Attio composition
case requires `ATTIO_API_KEY` or `ATTIO_ACCESS_TOKEN` and a readable company.
The test uses the installed SDK directly because `mcp-test-client@1.0.1` strips
`structuredContent` and `isError` and does not close its stdio transport.

### Structured surface coverage (v2 boundary D)

Every tool in the default catalogue now advertises an output schema and publishes
its results through the shared validated boundary. Coverage checks every tool
discovered from the registry and verifies the program's inventory ledger in
`test/handlers/tools/catalog-output-coverage.test.ts`.

List tools keep their native identifier nesting. List collections and list
details use `{ data: lists, count, next_cursor: null }` and `{ data: list }`,
with `id.list_id` retained; entry queries and entry writes use the entry
collection/entry envelopes, retaining `id.entry_id`. Entry writes fill `list_id`
from the request when the Attio response omits it. Removals report
`{ success: true, list_id, entry_id }` rather than a bare `true`, matching the
record delete shape, so a caller can verify which entry the outcome describes.
`list_entries_manage` publishes either the written entry or the removal outcome,
depending on the detected mode. `lists_create` and `lists_update_configuration`
publish the normalized flat projection in `data` (`list_id`, `name`,
`parent_object`, `fields_summary`, and `dry_run` for previews). Membership
outcomes keep their camelCase domain shape (`listId`, `listName`, `entryId`,
optional `entryValues`) inside a collection envelope.

Workspace member tools publish `{ data: members, count, next_cursor: null }` and
`{ data: member }`, preserving `id.workspace_member_id` and allowing a null
`avatar_url`. A member lookup that returns nothing is now a `NOT_FOUND` execution
failure instead of a not-found success string.

`aaa-health-check` and `diagnostics_get` return their payload in `data`
instead of hand-building an MCP text block, so both stay schema-valid with no
Attio credentials configured and still expose no credential material.

Connector `search` and `fetch` are the one documented exception to
native-fallback equality (KTD4). Their `content[0]` keeps the JSON document
ChatGPT already parses — `{ "results": [...] }` for `search`, the record document
for `fetch` — while `structuredContent` carries the shared envelope
(`{ data, count, next_cursor }` and `{ data }`). The projection is derived from
the validated envelope, never re-parsed from formatted prose, and connector
successes carry no prose companion under either `MCP_TEXT_RESULTS` setting because
the text channel already holds the payload. Failures use the shared error envelope
in both `structuredContent` and `content[0].text`, with `isError: true`; error
codes depend on the failure as described in boundary A above.

List and connector adapters omit absent optional fields rather than publishing
them as null. Exact runtime and discovery schemas are generated together from
[`result-schemas.ts`](../../src/handlers/tools/result-schemas.ts); use MCP
`tools/list` for the current catalogue and each tool's advertised `outputSchema`.

`next_cursor` stays `null` for every collection in this boundary unless U5
continuation is supported for that family; bounded families disclose their cap
and truncation state through the `pagination` metadata (see
[Collection Continuation](api-reference.md#collection-continuation-u5)), and
`null` alone never claims a bounded result set was complete.

### formatResult Architecture Update (PR #483)

**CRITICAL CHANGE**: All formatResult functions now use consistent `: string` return types:

```typescript
// ✅ CORRECT: Consistent string return type
formatResult: (
  data: AttioRecord | AttioRecord[],
  resourceType?: UniversalResourceType
): string => {
  if (!data || (Array.isArray(data) && data.length === 0)) {
    return `No ${resourceType || 'records'} found`;
  }

  const records = Array.isArray(data) ? data : [data];
  return records
    .map((record, index) => {
      const name = record.values?.name?.[0]?.value || 'Unknown';
      const id = record.id?.record_id || 'Unknown ID';
      return `${index + 1}. ${name} (ID: ${id})`;
    })
    .join('\n');
};

// ❌ ELIMINATED: Dual-mode anti-pattern
formatResult: (data: any): string | object => {
  if (process.env.NODE_ENV === 'test') return data; // REMOVED
  return formatString(data);
};
```

**Benefits Achieved**:

- **Performance**: 89.7% speed improvement
- **Memory**: 227KB reduction through optimized string templates
- **Type Safety**: 59% ESLint warning reduction (957→395)
- **Quality**: 97.15/100 production readiness score

## Quality Gates & Linting (Issue #776 Phase 0)

- **Schema linter**: `npm run lint:tools` runs `scripts/tool-schema-lint.ts` against every tool definition.
  - Default mode reports violations without failing; set `MCP_TOOL_LINT_MODE=strict` to enforce during CI or focused cleanup.
  - Warnings highlight missing description boundaries or schema examples; drive these to zero as you touch each category.
- **Discovery snapshot**: `scripts/generate-tools-snapshot.ts` produces `docs/tools/tool-discovery-baseline.json` for golden testing and regression review.
  - Regenerate and commit the snapshot whenever tool metadata changes.
- **Alias registry**: Use `src/config/tool-aliases.ts` when renaming tools; toggled by `MCP_DISABLE_TOOL_ALIASES=true` for rollback scenarios.

## Adding New Resource Types

### Step 1: Extend UniversalResourceType Enum

```typescript
// src/handlers/tool-configs/universal/types.ts
export enum UniversalResourceType {
  COMPANIES = 'companies',
  PEOPLE = 'people',
  RECORDS = 'records',
  TASKS = 'tasks',
  PROJECTS = 'projects', // New resource type
  DEALS = 'deals', // New resource type
}
```

### Step 2: Accept the New Resource-Type Spellings

Resource-type arguments come from the caller, so accepted spellings live in one
shared map rather than per tool.

```typescript
// src/constants/universal.constants.ts
export const RESOURCE_TYPE_MAPPINGS: Record<string, UniversalResourceType> = {
  // Existing mappings...

  // New resource type and accepted spelling forms
  project: UniversalResourceType.PROJECTS,
  projects: UniversalResourceType.PROJECTS,
};
```

New record resources use the existing universal tools with `resource_type`
(e.g. `records_search` with `resource_type: 'projects'`); adding a resource
does not register new tool names or require a legacy-name routing table.

### Step 3: Implement Resource Handlers

```typescript
// src/handlers/tool-configs/universal/shared-handlers.ts
export async function handleUniversalSearch(
  params: UniversalSearchParams
): Promise<AttioRecord[]> {
  const { resource_type, query, filters, limit, offset } = params;

  switch (resource_type) {
    case UniversalResourceType.COMPANIES:
      return await searchCompanies(query, filters, limit, offset);

    case UniversalResourceType.PEOPLE:
      return await searchPeople(query, filters, limit, offset);

    case UniversalResourceType.PROJECTS: // New handler
      return await searchProjects(query, filters, limit, offset);

    case UniversalResourceType.DEALS: // New handler
      return await searchDeals(query, filters, limit, offset);

    default:
      throw new Error(`Unsupported resource type: ${resource_type}`);
  }
}
```

### Step 4: Create Resource-Specific Operations

```typescript
// src/objects/projects/operations.ts
export async function searchProjects(
  query?: string,
  filters?: any,
  limit?: number,
  offset?: number
): Promise<AttioRecord[]> {
  const projectList = await getListByType('projects');

  return await searchListEntries({
    list: projectList,
    query,
    filters,
    limit: limit || 10,
    offset: offset || 0,
  });
}

export async function createProject(projectData: any): Promise<AttioRecord> {
  const projectList = await getListByType('projects');

  return await createListEntry({
    list: projectList,
    data: projectData,
  });
}

export async function getProjectDetails(
  recordId: string
): Promise<AttioRecord> {
  const projectList = await getListByType('projects');

  return await getListEntry({
    list: projectList,
    record_id: recordId,
  });
}
```

### Step 5: Update Schema Validation

```typescript
// src/handlers/tool-configs/universal/schemas.ts
const resourceTypeProperty = {
  type: 'string' as const,
  enum: Object.values(UniversalResourceType), // Automatically includes new types
  description:
    'Type of resource to operate on (companies, people, records, tasks, projects, deals)',
};
```

### Step 6: Add Format Support

```typescript
// src/handlers/tool-configs/universal/shared-handlers.ts
export function formatResourceType(
  resourceType: UniversalResourceType
): string {
  switch (resourceType) {
    case UniversalResourceType.COMPANIES:
      return 'company';
    case UniversalResourceType.PEOPLE:
      return 'person';
    case UniversalResourceType.RECORDS:
      return 'record';
    case UniversalResourceType.TASKS:
      return 'task';
    case UniversalResourceType.PROJECTS:
      return 'project'; // New
    case UniversalResourceType.DEALS:
      return 'deal'; // New
    default:
      return 'record';
  }
}
```

## Capability Metadata For A New Or Changed Tool

Every advertised tool owns its operation facts beside its input schema.
`defineOperationTool` derives its description and MCP hints from those facts;
ordinary discovery and the capability manifest project the same descriptor.

```typescript
// Beside the callable config and input schema for this operation
import { defineOperationTool } from '@/handlers/tools/operation-descriptor.js';

export const duplicateRecordDefinition = defineOperationTool({
  name: 'records_duplicate',
  inputSchema: duplicateRecordSchema,
  facts: {
    operation: {
      action: 'write',
      resourceTypes: ['companies', 'people'],
      customObjectSlugs: false,
      authRequired: true,
      readOnly: false,
      destructive: false,
      idempotent: false,
      pagination: { kind: 'none', supported: false, cap: null },
    },
    guidance: {
      capability: 'Copy one record into a new record of the same object type.',
      boundaries: 'update either record, or copy attributes across objects.',
      constraints: 'Requires resource_type and the source record_id.',
      recovery: 'Confirm the source with records_get_details before copying.',
      alternatives: ['records_create', 'records_get_details'],
    },
  },
});
```

The rules, and why they are shaped that way:

- **Facts belong to the descriptor.** Do not add a name-indexed catalog or a
  separate hand-written description or read/write hint. Missing facts are
  reported as `unannotated`, never inferred from the tool name.
- **Both views are projections.** `getPermittedToolDescriptors` applies mode
  restrictions and attaches the callable config's output schema. Ordinary
  discovery strips internal `facts`; the manifest publishes its existing v1
  operation/guidance shape. Neither projection calls Attio, stores a second
  cache, or claims that the current credential has access.
- **Edit supported-input advice once.** Change `facts.guidance.constraints`
  beside the operation. Both the ordinary description and manifest guidance
  update on the next discovery call. Alternative tool pointers are limited to
  the permitted set, and aliases remain call-only.
- **Annotations are derived.** `readOnlyHint`, `destructiveHint`, and
  `idempotentHint` come from the operation facts. A descriptor may additionally
  set `openWorldHint`; it must not maintain independent operation flags.
- **Pagination states what the tool actually offers.** `kind: 'cursor'` means a
  sealed continuation token from this exact query; `offset` means a live view
  with concurrent-write drift. Conditional routes conservatively publish `supported: false`
  and explain the supported cases in guidance; `cap` is the documented page limit; `none` means
  do not offer paging.
- **Health stays light.** It projects `operations`, `annotations`, and
  `guidance` and points schema documents at `capabilities_get` in full mode
  or `tools/list` in search-only mode; the section set
  is published in `capabilities.projection` rather than being silently dropped.

### Checklist For Adding A Tool

1. Register the descriptor and config (name, input schema, `outputSchema` /
   `resultSchema` from the shared result contract).
2. Add the canonical name to `TOOL_NAME_MIGRATION` (no `previous` unless it is
   genuinely a renamed prior default).
3. Author the descriptor's `facts` object above.
4. Run `bun run lint:tools`, then
   `bun run test:single test/handlers/tools/capability-manifest.test.ts
test/utils/mcp-discovery.test.ts`.

`scripts/tool-schema-lint.ts` checks registry, schema, annotation, and manifest
consistency together, so missing descriptor facts fail the same gate as a
missing schema.

## Extending Universal Operations

### Adding New Operation Types

Example: Adding a `duplicate-record` operation to core tools:

#### Step 1: Define Operation Schema

```typescript
// src/handlers/tool-configs/universal/schemas.ts
export const duplicateRecordSchema = {
  type: 'object' as const,
  properties: {
    resource_type: resourceTypeProperty,
    source_record_id: {
      type: 'string' as const,
      description: 'ID of record to duplicate',
    },
    modifications: {
      type: 'object' as const,
      description: 'Fields to modify in the duplicate',
      additionalProperties: true,
    },
  },
  required: ['resource_type' as const, 'source_record_id' as const],
  additionalProperties: false,
};
```

#### Step 2: Create Handler Function

```typescript
// src/handlers/tool-configs/universal/shared-handlers.ts
export async function handleUniversalDuplicate(params: {
  resource_type: UniversalResourceType;
  source_record_id: string;
  modifications?: Record<string, any>;
}): Promise<AttioRecord> {
  const { resource_type, source_record_id, modifications = {} } = params;

  // Get original record
  const original = await handleUniversalGetDetails({
    resource_type,
    record_id: source_record_id,
  });

  // Create duplicate with modifications
  const duplicateData = {
    ...original.values,
    ...modifications,
    // Remove ID and system fields
    id: undefined,
    created_at: undefined,
    updated_at: undefined,
  };

  return await handleUniversalCreate({
    resource_type,
    record_data: duplicateData,
  });
}
```

#### Step 3: Create Tool Configuration

```typescript
// src/handlers/tool-configs/universal/core/crud-operations.ts
export const duplicateRecordConfig: UniversalToolConfig = {
  name: 'duplicate-record',
  handler: async (params: any): Promise<AttioRecord> => {
    try {
      validateUniversalToolParams('duplicate-record', params);
      return await handleUniversalDuplicate(params);
    } catch (error) {
      throw createUniversalError('duplicate', params.resource_type, error);
    }
  },
  formatResult: (record: AttioRecord, resourceType?: UniversalResourceType) => {
    const resourceTypeName = resourceType
      ? getSingularResourceType(resourceType)
      : 'record';
    const name = record.values?.name?.[0]?.value || 'Unnamed';
    const id = record.id?.record_id || 'unknown';

    return `✅ Successfully duplicated ${resourceTypeName}: ${name} (ID: ${id})`;
  },
};
```

#### Step 4: Register Tool

```typescript
// src/handlers/tool-configs/universal/core/index.ts
export const coreOperationsToolConfigs = {
  'records.search': searchRecordsConfig,
  'records.get_details': getRecordDetailsConfig,
  records_create: createRecordConfig,
  records_update: updateRecordConfig,
  records_delete: deleteRecordConfig,
  'duplicate-record': duplicateRecordConfig, // New tool
  'records.get_attributes': getAttributesConfig,
  'records.discover_attributes': discoverAttributesConfig,
  'records.get_info': getDetailedInfoConfig,
};

export const coreOperationsToolDefinitions = {
  // ... existing definitions
  'duplicate-record': {
    name: 'duplicate-record',
    description: 'Duplicate a record with optional modifications',
    inputSchema: duplicateRecordSchema,
  },
};
```

## Advanced Operation Patterns

### Complex Search Operations

Example: Multi-resource search across different types:

````typescript
// src/handlers/tool-configs/universal/advanced-operations.ts
export const crossResourceSearchConfig: UniversalToolConfig = {
  name: 'cross-resource-search',
  handler: async (params: {
    query: string;
    resource_types: UniversalResourceType[];
    limit?: number;
  }): Promise<{ resource_type: string; results: AttioRecord[] }[]> => {
    const { query, resource_types, limit = 10 } = params;

    const searchPromises = resource_types.map(async (resource_type) => {
      try {
        const results = await handleUniversalSearch({
          resource_type,
          query,
          limit,
        });
        return { resource_type, results };
      } catch (error) {
        console.warn(`Search failed for ${resource_type}:`, error);
        return { resource_type, results: [] };
      }
    });

    return await Promise.all(searchPromises);
  },
  formatResult: (searchResults: any[]) => {
    const totalResults = searchResults.reduce(
      (sum, r) => sum + r.results.length,
      0
    );

    let output = `Cross-resource search found ${totalResults} total results:\n\n`;

    for (const { resource_type, results } of searchResults) {
      if (results.length > 0) {
        output += `${formatResourceType(resource_type)}s (${results.length}):\n`;
        results.forEach((record: any, index: number) => {
          const name = record.values?.name?.[0]?.value || 'Unnamed';
          output += `  ${index + 1}. ${name}\n`;
        });
        output += '\n';
      }
    }

    return output;
  },
};

## Development Tooling

### TypeScript Path Aliases

To keep imports readable the project defines shared TypeScript path aliases in `tsconfig.json` and `test/tsconfig.json`. They are also surfaced to Vitest through `configs/vitest/aliases.ts` and to ESLint via `eslint.config.js`. The most commonly used aliases are:

- `@src/*` → `src/*`
- `@api/*` → `src/api/*`
- `@config/*` → `src/config/*`
- `@constants/*` → `src/constants/*`
- `@handlers/*` → `src/handlers/*`
- `@services/*` → `src/services/*`
- `@errors/*` → `src/errors/*`
- `@shared-types/*` → `src/types/*`
- `@utils/*` → `src/utils/*`
- `@test-support/*` → `src/test-support/*`
- `@test/*` → `test/*`

When adding new modules prefer these aliases over deep relative paths. If you introduce a new top-level folder, update the alias definitions in:

- `tsconfig.json`
- `test/tsconfig.json`
- `configs/vitest/aliases.ts`
- `eslint.config.js`

and run `npx tsc --noEmit` to confirm TypeScript resolves the new paths.

### Batch Operation Extensions

Example: Adding conditional batch operations:

```typescript
export const conditionalBatchConfig: UniversalToolConfig = {
  name: 'conditional-records.batch',
  handler: async (params: {
    resource_type: UniversalResourceType;
    operation_type: BatchOperationType;
    conditions: any[];
    actions: any[];
  }): Promise<any[]> => {
    const { resource_type, operation_type, conditions, actions } = params;

    // Find records matching conditions
    const candidates = await handleUniversalSearch({
      resource_type,
      filters: { and: conditions },
      limit: 50,
    });

    // Apply actions to matching records
    const results = await processInParallelWithErrorIsolation(
      candidates,
      async (record) => {
        switch (operation_type) {
          case BatchOperationType.UPDATE:
            return await handleUniversalUpdate({
              resource_type,
              record_id: record.id.record_id,
              record_data: actions[0], // First action for updates
            });
          case BatchOperationType.DELETE:
            return await handleUniversalDelete({
              resource_type,
              record_id: record.id.record_id,
            });
          default:
            throw new Error(
              `Unsupported conditional operation: ${operation_type}`
            );
        }
      }
    );

    return results;
  },
  formatResult: (results: any[]) => {
    const successful = results.filter((r) => r.success).length;
    const failed = results.filter((r) => !r.success).length;

    return `Conditional batch operation completed:\n✅ ${successful} successful\n❌ ${failed} failed`;
  },
};
````

## Testing Strategies

### Unit Testing Universal Tools

```typescript
// test/universal-tools/records.search.test.ts
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { searchRecordsConfig } from '../../src/handlers/tool-configs/universal/core/index.js';
import { UniversalResourceType } from '../../src/handlers/tool-configs/universal/types.js';

describe('records.search universal tool', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('should search companies successfully', async () => {
    const params = {
      resource_type: UniversalResourceType.COMPANIES,
      query: 'tech startup',
      limit: 10,
    };

    const mockResults = [
      {
        id: { record_id: 'comp_1' },
        values: { name: [{ value: 'TechCorp' }] },
      },
    ];

    // Mock the handler
    vi.spyOn(searchRecordsConfig, 'handler').mockResolvedValue(mockResults);

    const result = await searchRecordsConfig.handler(params);
    expect(result).toEqual(mockResults);
  });

  it('should validate required parameters', async () => {
    const invalidParams = {
      query: 'tech startup',
      // Missing resource_type
    };

    await expect(searchRecordsConfig.handler(invalidParams)).rejects.toThrow(
      'Missing required parameter: resource_type'
    );
  });

  it('should format results correctly', () => {
    const mockResults = [
      {
        id: { record_id: 'comp_1' },
        values: {
          name: [{ value: 'TechCorp' }],
          website: [{ value: 'https://techcorp.com' }],
        },
      },
    ];

    const formatted = searchRecordsConfig.formatResult(
      mockResults,
      UniversalResourceType.COMPANIES
    );
    expect(formatted).toContain('Found 1 company:');
    expect(formatted).toContain('TechCorp (https://techcorp.com)');
  });
});
```

### Integration Testing

```typescript
// test/integration/universal-tools.test.ts
import { describe, it, expect, beforeAll } from 'vitest';
import { universalToolConfigs } from '../../src/handlers/tool-configs/universal/index.js';

describe('Universal Tools Integration', () => {
  beforeAll(async () => {
    // Setup test environment
    process.env.ATTIO_API_KEY = 'test-key';
  });

  it('should handle complete CRUD workflow', async () => {
    // Create
    const createResult = await universalToolConfigs['records_create'].handler({
      resource_type: 'companies',
      record_data: {
        name: 'Test Company',
        website: 'https://test.com',
      },
    });

    expect(createResult.id).toBeDefined();
    const recordId = createResult.id.record_id;

    // Read
    const getResult = await universalToolConfigs['records.get_details'].handler(
      {
        resource_type: 'companies',
        record_id: recordId,
      }
    );

    expect(getResult.values.name[0].value).toBe('Test Company');

    // Update
    const updateResult = await universalToolConfigs['records_update'].handler({
      resource_type: 'companies',
      record_id: recordId,
      record_data: {
        industry: 'Technology',
      },
    });

    expect(updateResult.values.industry[0].value).toBe('Technology');

    // Delete
    const deleteResult = await universalToolConfigs['records_delete'].handler({
      resource_type: 'companies',
      record_id: recordId,
    });

    expect(deleteResult.success).toBe(true);
  });
});
```

### Mock Patterns for Testing

```typescript
// test/mocks/universal-handlers.ts
import { vi } from 'vitest';

export const mockUniversalHandlers = {
  handleUniversalSearch: vi.fn(),
  handleUniversalGetDetails: vi.fn(),
  handleUniversalCreate: vi.fn(),
  handleUniversalUpdate: vi.fn(),
  handleUniversalDelete: vi.fn(),
};

// Use importOriginal pattern for proper mocking
vi.mock(
  '../../src/handlers/tool-configs/universal/shared-handlers.js',
  async (importOriginal) => {
    const actual = await importOriginal();
    return {
      ...actual,
      ...mockUniversalHandlers,
    };
  }
);
```

## Performance Optimization

### Caching Strategies

```typescript
// src/handlers/tool-configs/universal/cache.ts
class UniversalToolCache {
  private cache = new Map<string, { data: any; timestamp: number }>();
  private ttl = 5 * 60 * 1000; // 5 minutes

  get(key: string): any | null {
    const entry = this.cache.get(key);
    if (!entry) return null;

    if (Date.now() - entry.timestamp > this.ttl) {
      this.cache.delete(key);
      return null;
    }

    return entry.data;
  }

  set(key: string, data: any): void {
    this.cache.set(key, {
      data,
      timestamp: Date.now(),
    });
  }

  generateKey(operation: string, params: any): string {
    return `${operation}:${JSON.stringify(params)}`;
  }
}

export const universalCache = new UniversalToolCache();

// Usage in handlers
export async function handleUniversalGetDetails(
  params: UniversalRecordDetailsParams
): Promise<AttioRecord> {
  const cacheKey = universalCache.generateKey('get-details', params);
  const cached = universalCache.get(cacheKey);

  if (cached) return cached;

  const result = await getRecordDetails(params);
  universalCache.set(cacheKey, result);

  return result;
}
```

### Rate Limiting Implementation

```typescript
// src/handlers/tool-configs/universal/rate-limiter.ts
class RateLimiter {
  private requests = new Map<string, number[]>();
  private windowMs = 60 * 1000; // 1 minute window
  private maxRequests = 100; // Max requests per window

  async checkLimit(identifier: string): Promise<boolean> {
    const now = Date.now();
    const windowStart = now - this.windowMs;

    const requestTimes = this.requests.get(identifier) || [];
    const recentRequests = requestTimes.filter((time) => time > windowStart);

    if (recentRequests.length >= this.maxRequests) {
      return false; // Rate limit exceeded
    }

    recentRequests.push(now);
    this.requests.set(identifier, recentRequests);
    return true;
  }

  async waitForSlot(identifier: string): Promise<void> {
    while (!(await this.checkLimit(identifier))) {
      await new Promise((resolve) => setTimeout(resolve, 1000));
    }
  }
}

export const rateLimiter = new RateLimiter();
```

## Error Handling Patterns

### Comprehensive Error Types

```typescript
// src/handlers/tool-configs/universal/errors.ts
export class UniversalToolError extends Error {
  constructor(
    public operation: string,
    public resourceType: string,
    public originalError: Error,
    public code: string = 'UNIVERSAL_TOOL_ERROR'
  ) {
    super(
      `Universal ${operation} failed for ${resourceType}: ${originalError.message}`
    );
    this.name = 'UniversalToolError';
  }
}

export class ValidationError extends UniversalToolError {
  constructor(operation: string, resourceType: string, message: string) {
    super(operation, resourceType, new Error(message), 'VALIDATION_ERROR');
    this.name = 'ValidationError';
  }
}

export class ResourceNotFoundError extends UniversalToolError {
  constructor(operation: string, resourceType: string, resourceId: string) {
    super(
      operation,
      resourceType,
      new Error(`Resource not found: ${resourceId}`),
      'RESOURCE_NOT_FOUND'
    );
    this.name = 'ResourceNotFoundError';
  }
}
```

### Error Recovery Strategies

Use the shared [API call retry logic](../api/error-handling.md#api-call-retry-logic)
instead of wrapping mutation handlers in a generic retry loop.

## Contribution Guidelines

### Code Style

1. **TypeScript**: Use strict typing throughout
2. **Naming**: Follow existing patterns (`handleUniversal*`, `*Config`, `*Schema`)
3. **Documentation**: Include JSDoc comments for public APIs
4. **Error Handling**: Use comprehensive error types and messages

### Testing Requirements

1. **Unit Tests**: Test each handler function independently
2. **Integration Tests**: Test complete workflows
3. **Error Cases**: Test all error conditions
4. **Performance**: Include performance benchmarks for new features

### Pull Request Process

1. **Feature Branch**: Create from `main` branch
2. **Tests**: Ensure all tests pass
3. **Documentation**: Update relevant documentation
4. **Backwards Compatibility**: Maintain compatibility with existing tools

## Migration Utilities

### Name Resolution

`src/config/tool-aliases.ts` resolves call-only aliases using
`TOOL_NAME_MIGRATION` in `src/constants/tool-names.ts`. See
[Migration 1](../MIGRATION-GUIDE.md#migration-1-resource-first-tool-names)
for the alias contract, and
[Migration 2](../MIGRATION-GUIDE.md#migration-2-legacy-tools--universal-tools-1022)
for removed resource-specific names and payload migration.

## Next Steps

- **Start building?** → See practical examples in [User Guide](user-guide.md)
- **Need API reference?** → Check [API Reference](api-reference.md)
- **Migrating existing code?** → Review [Migration Guide](migration-guide.md)
- **Having issues?** → Visit [Troubleshooting](troubleshooting.md)
