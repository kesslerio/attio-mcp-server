/**
 * Canonical v3.0 tool names and removed historical names.
 *
 * Advertised names are plural resource nouns plus a verb. `search`, `fetch`,
 * and `aaa-health-check` stay unchanged for OpenAI connector compatibility.
 *
 * In v3.0.0:
 * - All v2 call-only migration aliases were removed (`migrationAliasMap()` is empty).
 * - 14 overlapping/dead v2 canonical tools were consolidated or retired.
 */

export interface ToolNameMigrationEntry {
  /** Name advertised by tools/list and dispatched directly. */
  canonical: string;
  /** Retained in the type for schema compatibility; always absent in v3.0+. */
  previous?: string;
}

export const TOOL_NAME_MIGRATION = [
  // Core records & search
  { canonical: 'records_search' },
  { canonical: 'records_fuzzy_search' },
  { canonical: 'records_search_by_relationship' },
  { canonical: 'records_get_details' },
  { canonical: 'records_create' },
  { canonical: 'records_update' },
  { canonical: 'records_upsert' },
  { canonical: 'records_delete' },
  { canonical: 'records_merge' },
  { canonical: 'records_discover_attributes' },
  { canonical: 'records_get_attribute_options' },
  { canonical: 'records_get_interactions' },
  { canonical: 'records_get_list_memberships' },
  { canonical: 'records_batch' },
  { canonical: 'records_batch_rollback' },
  { canonical: 'records_batch_search' },
  // Notes
  { canonical: 'notes_create' },
  { canonical: 'notes_list' },
  { canonical: 'notes_get' },
  { canonical: 'notes_update' },
  { canonical: 'notes_search_content' },
  // Lists & entries
  { canonical: 'lists_list' },
  { canonical: 'lists_get' },
  { canonical: 'lists_create' },
  { canonical: 'lists_update_configuration' },
  { canonical: 'lists_get_attributes' },
  { canonical: 'list_entries_list' },
  { canonical: 'list_entries_get' },
  { canonical: 'list_entries_add' },
  { canonical: 'list_entries_update' },
  { canonical: 'list_entries_remove' },
  { canonical: 'list_entries_upsert' },
  // Briefings & reports
  { canonical: 'account_brief' },
  { canonical: 'deal_brief' },
  { canonical: 'person_brief' },
  { canonical: 'reports_run' },
  // Discovery & diagnostics & connectors
  { canonical: 'capabilities_get' },
  { canonical: 'diagnostics_get' },
  { canonical: 'aaa-health-check' },
  { canonical: 'search' },
  { canonical: 'fetch' },
  // Meetings, call recordings & transcripts
  { canonical: 'meetings_list' },
  { canonical: 'meetings_get' },
  { canonical: 'meetings_create' },
  { canonical: 'meetings_update' },
  { canonical: 'meetings_delete' },
  { canonical: 'call_recordings_list' },
  { canonical: 'call_recordings_get' },
  { canonical: 'call_recordings_create' },
  { canonical: 'call_recordings_delete' },
  { canonical: 'call_transcripts_get' },
  { canonical: 'transcripts_search' },
  // Threads, comments & emails
  { canonical: 'threads_list' },
  { canonical: 'threads_get' },
  { canonical: 'comments_get' },
  { canonical: 'comments_create' },
  { canonical: 'comments_delete' },
  { canonical: 'emails_list_metadata' },
  { canonical: 'emails_search_bodies' },
  { canonical: 'emails_get_body' },
  // Workspace & objects
  { canonical: 'workspace_members_list' },
  { canonical: 'workspace_members_search' },
  { canonical: 'workspace_members_get' },
  { canonical: 'workspace_identity_get' },
  { canonical: 'objects_list' },
  { canonical: 'objects_get' },
  // Activities & views
  { canonical: 'activities_list' },
  { canonical: 'activities_get_attributes' },
  { canonical: 'activity_records_list' },
  { canonical: 'activity_records_get' },
  { canonical: 'activity_records_create' },
  { canonical: 'activity_records_update' },
  { canonical: 'activity_records_upsert' },
  { canonical: 'views_list' },
  { canonical: 'views_get' },
  { canonical: 'views_create' },
  { canonical: 'views_update' },
  { canonical: 'views_delete' },
  // Files & SQL
  { canonical: 'files_list' },
  { canonical: 'files_get' },
  { canonical: 'files_get_download' },
  { canonical: 'sql_query' },
  // Webhooks & schema writes
  { canonical: 'webhooks_list' },
  { canonical: 'webhooks_get' },
  { canonical: 'webhooks_create' },
  { canonical: 'webhooks_update' },
  { canonical: 'webhooks_delete' },
  { canonical: 'attributes_create' },
  { canonical: 'attributes_update' },
  { canonical: 'attribute_options_create' },
  { canonical: 'attribute_options_update' },
  { canonical: 'attribute_statuses_create' },
  { canonical: 'attribute_statuses_update' },
] as const satisfies readonly ToolNameMigrationEntry[];

/**
 * v2 tools consolidated or retired in v3.0.0. Calling any of these fails cleanly.
 */
export const REMOVED_V2_TOOLS = [
  'records_search_advanced',
  'records_search_by_timeframe',
  'records_search_by_content',
  'list_entries_filter',
  'list_entries_filter_advanced',
  'list_entries_filter_by_parent',
  'list_entries_filter_by_parent_id',
  'list_entries_manage',
  'companies_create',
  'companies_update',
  'deals_create',
  'deals_update',
  'records_get_info',
  'records_get_attributes',
] as const;

/**
 * Historical v1/v2 aliases removed in v2 and v3.0.0. Calling one fails.
 */
export const REMOVED_PRE_V2_TOOL_ALIASES = [
  'search-records',
  'get-record-details',
  'get-attributes',
  'discover-attributes',
  'get-detailed-info',
  'get-record-interactions',
  'advanced-search',
  'search-by-relationship',
  'search-by-content',
  'search-by-timeframe',
  'batch-operations',
  'batch-search',
  'create-record',
  'update-record',
  'delete-record',
  'create-note',
  'list-notes',
  'smithery-debug-config',
  'records_search_batch',
  // Retired v2 call-only migration aliases (removed in v3.0.0)
  'search_records',
  'get_record_details',
  'create_record',
  'update_record',
  'upsert_record',
  'delete_record',
  'merge_records',
  'create_company',
  'update_company',
  'create_deal',
  'update_deal',
  'get_record_attributes',
  'discover_record_attributes',
  'get_record_attribute_options',
  'get_record_info',
  'get_record_interactions',
  'create_note',
  'list_notes',
  'get_note_body',
  'update_note',
  'search_records_advanced',
  'search_records_by_relationship',
  'search_records_by_content',
  'search_records_by_timeframe',
  'batch_records',
  'batch_search_records',
  'get-lists',
  'get-record-list-memberships',
  'get-list-details',
  'get-list-entries',
  'filter-list-entries',
  'advanced-filter-list-entries',
  'add-record-to-list',
  'remove-record-from-list',
  'update-list-entry',
  'manage-list-entry',
  'filter-list-entries-by-parent',
  'filter-list-entries-by-parent-id',
  'create-list',
  'update-list-configuration',
  'list-workspace-members',
  'search-workspace-members',
  'get-workspace-member',
  'smithery_debug_config',
] as const;

/** Search-only mode allows these canonical operations and no aliases. */
export const SEARCH_ONLY_CANONICAL_TOOL_NAMES = [
  'search',
  'fetch',
  'aaa-health-check',
] as const;

const canonicalName = (name: string): string => {
  const entry = TOOL_NAME_MIGRATION.find((item) => item.canonical === name);
  if (!entry) {
    throw new Error(`Unknown canonical tool name: ${name}`);
  }
  return entry.canonical;
};

export const TOOL_NAMES = {
  SEARCH_RECORDS: canonicalName('records_search'),
  GET_RECORD_DETAILS: canonicalName('records_get_details'),
  DISCOVER_RECORD_ATTRIBUTES: canonicalName('records_discover_attributes'),
  GET_RECORD_ATTRIBUTE_OPTIONS: canonicalName('records_get_attribute_options'),
  GET_RECORD_INTERACTIONS: canonicalName('records_get_interactions'),
  SEARCH_RECORDS_BY_RELATIONSHIP: canonicalName(
    'records_search_by_relationship'
  ),
  BATCH_RECORDS: canonicalName('records_batch'),
  BATCH_SEARCH_RECORDS: canonicalName('records_batch_search'),
  CREATE_RECORD: canonicalName('records_create'),
  UPDATE_RECORD: canonicalName('records_update'),
  UPSERT_RECORD: canonicalName('records_upsert'),
  DELETE_RECORD: canonicalName('records_delete'),
  MERGE_RECORDS: canonicalName('records_merge'),
  CREATE_NOTE: canonicalName('notes_create'),
  LIST_NOTES: canonicalName('notes_list'),
  GET_NOTE: canonicalName('notes_get'),
  UPDATE_NOTE: canonicalName('notes_update'),
  SMITHERY_DEBUG_CONFIG: canonicalName('diagnostics_get'),
  LISTS_LIST: canonicalName('lists_list'),
  RECORDS_GET_LIST_MEMBERSHIPS: canonicalName('records_get_list_memberships'),
  LISTS_GET: canonicalName('lists_get'),
  LISTS_GET_ATTRIBUTES: canonicalName('lists_get_attributes'),
  LIST_ENTRIES_GET: canonicalName('list_entries_get'),
  LIST_ENTRIES_UPSERT: canonicalName('list_entries_upsert'),
  LIST_ENTRIES_LIST: canonicalName('list_entries_list'),
  LIST_ENTRIES_ADD: canonicalName('list_entries_add'),
  LIST_ENTRIES_REMOVE: canonicalName('list_entries_remove'),
  LIST_ENTRIES_UPDATE: canonicalName('list_entries_update'),
  LISTS_CREATE: canonicalName('lists_create'),
  LISTS_UPDATE_CONFIGURATION: canonicalName('lists_update_configuration'),
  WORKSPACE_MEMBERS_LIST: canonicalName('workspace_members_list'),
  WORKSPACE_MEMBERS_SEARCH: canonicalName('workspace_members_search'),
  WORKSPACE_MEMBERS_GET: canonicalName('workspace_members_get'),
  WORKSPACE_IDENTITY_GET: canonicalName('workspace_identity_get'),
  AAA_HEALTH_CHECK: canonicalName('aaa-health-check'),
  SEARCH: canonicalName('search'),
  FETCH: canonicalName('fetch'),
  CAPABILITIES_GET: canonicalName('capabilities_get'),
  MEETINGS_LIST: canonicalName('meetings_list'),
  MEETINGS_GET: canonicalName('meetings_get'),
  CALL_RECORDINGS_LIST: canonicalName('call_recordings_list'),
  CALL_RECORDINGS_GET: canonicalName('call_recordings_get'),
  CALL_TRANSCRIPTS_GET: canonicalName('call_transcripts_get'),
  THREADS_LIST: canonicalName('threads_list'),
  THREADS_GET: canonicalName('threads_get'),
  COMMENTS_GET: canonicalName('comments_get'),
  COMMENTS_CREATE: canonicalName('comments_create'),
  COMMENTS_DELETE: canonicalName('comments_delete'),
  OBJECTS_LIST: canonicalName('objects_list'),
  OBJECTS_GET: canonicalName('objects_get'),
  RECORDS_FUZZY_SEARCH: canonicalName('records_fuzzy_search'),
  ACCOUNT_BRIEF: canonicalName('account_brief'),
  DEAL_BRIEF: canonicalName('deal_brief'),
  PERSON_BRIEF: canonicalName('person_brief'),
  ACTIVITIES_LIST: canonicalName('activities_list'),
  ACTIVITIES_GET_ATTRIBUTES: canonicalName('activities_get_attributes'),
  ACTIVITY_RECORDS_LIST: canonicalName('activity_records_list'),
  ACTIVITY_RECORDS_GET: canonicalName('activity_records_get'),
  ACTIVITY_RECORDS_CREATE: canonicalName('activity_records_create'),
  ACTIVITY_RECORDS_UPDATE: canonicalName('activity_records_update'),
  ACTIVITY_RECORDS_UPSERT: canonicalName('activity_records_upsert'),
  VIEWS_LIST: canonicalName('views_list'),
  VIEWS_GET: canonicalName('views_get'),
  VIEWS_CREATE: canonicalName('views_create'),
  VIEWS_UPDATE: canonicalName('views_update'),
  VIEWS_DELETE: canonicalName('views_delete'),
  RECORDS_BATCH_ROLLBACK: canonicalName('records_batch_rollback'),
  EMAILS_LIST_METADATA: canonicalName('emails_list_metadata'),
  EMAILS_SEARCH_BODIES: canonicalName('emails_search_bodies'),
  EMAILS_GET_BODY: canonicalName('emails_get_body'),
  FILES_LIST: canonicalName('files_list'),
  FILES_GET: canonicalName('files_get'),
  FILES_GET_DOWNLOAD: canonicalName('files_get_download'),
  SQL_QUERY: canonicalName('sql_query'),
  REPORTS_RUN: canonicalName('reports_run'),
  NOTES_SEARCH_CONTENT: canonicalName('notes_search_content'),
  TRANSCRIPTS_SEARCH: canonicalName('transcripts_search'),
  WEBHOOKS_LIST: canonicalName('webhooks_list'),
  WEBHOOKS_GET: canonicalName('webhooks_get'),
  WEBHOOKS_CREATE: canonicalName('webhooks_create'),
  WEBHOOKS_UPDATE: canonicalName('webhooks_update'),
  WEBHOOKS_DELETE: canonicalName('webhooks_delete'),
  ATTRIBUTES_CREATE: canonicalName('attributes_create'),
  ATTRIBUTES_UPDATE: canonicalName('attributes_update'),
  ATTRIBUTE_OPTIONS_CREATE: canonicalName('attribute_options_create'),
  ATTRIBUTE_OPTIONS_UPDATE: canonicalName('attribute_options_update'),
  ATTRIBUTE_STATUSES_CREATE: canonicalName('attribute_statuses_create'),
  ATTRIBUTE_STATUSES_UPDATE: canonicalName('attribute_statuses_update'),
  MEETINGS_CREATE: canonicalName('meetings_create'),
  MEETINGS_UPDATE: canonicalName('meetings_update'),
  MEETINGS_DELETE: canonicalName('meetings_delete'),
  CALL_RECORDINGS_CREATE: canonicalName('call_recordings_create'),
  CALL_RECORDINGS_DELETE: canonicalName('call_recordings_delete'),
} as const;

export type ToolName = (typeof TOOL_NAMES)[keyof typeof TOOL_NAMES];

export const ALL_TOOL_NAMES = Object.values(TOOL_NAMES);
export const TOOL_COUNT = ALL_TOOL_NAMES.length;

export function isToolName(name: string): name is ToolName {
  return (ALL_TOOL_NAMES as readonly string[]).includes(name);
}

export function canonicalToolNames(): readonly string[] {
  return TOOL_NAME_MIGRATION.map((entry) => entry.canonical);
}

export function migrationAliasMap(): ReadonlyMap<string, string> {
  return new Map<string, string>();
}

export function assertToolNameMigrationIntegrity(): void {
  const canonicals = new Set<string>();

  for (const entry of TOOL_NAME_MIGRATION) {
    if (canonicals.has(entry.canonical)) {
      throw new Error(`Duplicate canonical tool name: ${entry.canonical}`);
    }
    canonicals.add(entry.canonical);
  }

  for (const removed of [...REMOVED_PRE_V2_TOOL_ALIASES, ...REMOVED_V2_TOOLS]) {
    if (canonicals.has(removed)) {
      throw new Error(
        `Removed historical tool name overlaps canonical catalog: ${removed}`
      );
    }
  }

  for (const name of SEARCH_ONLY_CANONICAL_TOOL_NAMES) {
    if (!canonicals.has(name)) {
      throw new Error(`Search-only tool is not in the canonical map: ${name}`);
    }
  }
}

export interface AdvertisedNameViolation {
  tool: string;
  code: string;
  message: string;
}

function tokenPattern(token: string): RegExp {
  const escaped = token.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`(?<![A-Za-z0-9_-])${escaped}(?![A-Za-z0-9_-])`);
}

/**
 * Catalog agreement for tools/list, the schema linter, and CLI discovery.
 * Removed historical aliases and retired v2 names must not be advertised.
 */
export function findAdvertisedNameViolations(
  tools: ReadonlyArray<{ name?: string; description?: string }>
): AdvertisedNameViolation[] {
  assertToolNameMigrationIntegrity();
  const violations: AdvertisedNameViolation[] = [];
  const seen = new Set<string>();
  const canonical = new Set(canonicalToolNames());
  const forbiddenAdvice = [...REMOVED_PRE_V2_TOOL_ALIASES, ...REMOVED_V2_TOOLS];

  for (const tool of tools) {
    const name = tool.name ?? '';
    if (!name) {
      continue;
    }
    if (seen.has(name)) {
      violations.push({
        tool: name,
        code: 'tool.name_duplicate',
        message: `Duplicate advertised tool name: ${name}`,
      });
    }
    seen.add(name);

    if (!canonical.has(name)) {
      violations.push({
        tool: name,
        code: 'tool.name_not_canonical',
        message: `Advertised name ${name} is not in the v3 canonical map`,
      });
    }

    const description = tool.description ?? '';
    for (const token of forbiddenAdvice) {
      if (tokenPattern(token).test(description)) {
        violations.push({
          tool: name,
          code: 'tool.description_historical_alias',
          message: `Description mentions retired name ${token}`,
        });
      }
    }
  }

  return violations;
}
