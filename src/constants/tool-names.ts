/**
 * Canonical v2 tool names and the one migration map.
 *
 * Advertised names are plural resource nouns plus a verb. `search`, `fetch`,
 * and `aaa-health-check` stay unchanged. `previous` is a prior default-catalog
 * name accepted only as a call-only alias. An alias renames; it does not
 * change arguments or resource_type, and it is never listed.
 *
 * Pre-v2 historical aliases (kebab names that were never the default catalog,
 * and `records_search_batch`) are removed. They do not resolve.
 */

export interface ToolNameMigrationEntry {
  /** Name advertised by tools/list and dispatched after alias resolution. */
  canonical: string;
  /** Prior default-catalog name. Absent when the name did not change. */
  previous?: string;
}

export const TOOL_NAME_MIGRATION = [
  { previous: 'search_records', canonical: 'records_search' },
  { previous: 'get_record_details', canonical: 'records_get_details' },
  { previous: 'create_record', canonical: 'records_create' },
  { previous: 'update_record', canonical: 'records_update' },
  { previous: 'upsert_record', canonical: 'records_upsert' },
  { previous: 'delete_record', canonical: 'records_delete' },
  { previous: 'merge_records', canonical: 'records_merge' },
  { previous: 'create_company', canonical: 'companies_create' },
  { previous: 'update_company', canonical: 'companies_update' },
  { previous: 'create_deal', canonical: 'deals_create' },
  { previous: 'update_deal', canonical: 'deals_update' },
  { previous: 'get_record_attributes', canonical: 'records_get_attributes' },
  {
    previous: 'discover_record_attributes',
    canonical: 'records_discover_attributes',
  },
  {
    previous: 'get_record_attribute_options',
    canonical: 'records_get_attribute_options',
  },
  { previous: 'get_record_info', canonical: 'records_get_info' },
  {
    previous: 'get_record_interactions',
    canonical: 'records_get_interactions',
  },
  { previous: 'create_note', canonical: 'notes_create' },
  { previous: 'list_notes', canonical: 'notes_list' },
  { previous: 'get_note_body', canonical: 'notes_get' },
  { previous: 'update_note', canonical: 'notes_update' },
  {
    previous: 'search_records_advanced',
    canonical: 'records_search_advanced',
  },
  {
    previous: 'search_records_by_relationship',
    canonical: 'records_search_by_relationship',
  },
  {
    previous: 'search_records_by_content',
    canonical: 'records_search_by_content',
  },
  {
    previous: 'search_records_by_timeframe',
    canonical: 'records_search_by_timeframe',
  },
  { previous: 'batch_records', canonical: 'records_batch' },
  { previous: 'batch_search_records', canonical: 'records_batch_search' },
  { previous: 'get-lists', canonical: 'lists_list' },
  {
    previous: 'get-record-list-memberships',
    canonical: 'records_get_list_memberships',
  },
  { previous: 'get-list-details', canonical: 'lists_get' },
  { previous: 'get-list-entries', canonical: 'list_entries_list' },
  { previous: 'filter-list-entries', canonical: 'list_entries_filter' },
  {
    previous: 'advanced-filter-list-entries',
    canonical: 'list_entries_filter_advanced',
  },
  { previous: 'add-record-to-list', canonical: 'list_entries_add' },
  { previous: 'remove-record-from-list', canonical: 'list_entries_remove' },
  { previous: 'update-list-entry', canonical: 'list_entries_update' },
  { previous: 'manage-list-entry', canonical: 'list_entries_manage' },
  {
    previous: 'filter-list-entries-by-parent',
    canonical: 'list_entries_filter_by_parent',
  },
  {
    previous: 'filter-list-entries-by-parent-id',
    canonical: 'list_entries_filter_by_parent_id',
  },
  { previous: 'create-list', canonical: 'lists_create' },
  {
    previous: 'update-list-configuration',
    canonical: 'lists_update_configuration',
  },
  {
    previous: 'list-workspace-members',
    canonical: 'workspace_members_list',
  },
  {
    previous: 'search-workspace-members',
    canonical: 'workspace_members_search',
  },
  { previous: 'get-workspace-member', canonical: 'workspace_members_get' },
  { previous: 'smithery_debug_config', canonical: 'diagnostics_get' },
  { canonical: 'aaa-health-check' },
  { canonical: 'search' },
  { canonical: 'fetch' },
  // New in the v2 static-discovery surface (U7/KTD8): no prior default name,
  // so it has no migration alias.
  { canonical: 'capabilities_get' },
  { canonical: 'meetings_list' },
  { canonical: 'meetings_get' },
  { canonical: 'call_recordings_list' },
  { canonical: 'call_recordings_get' },
  { canonical: 'call_transcripts_get' },
  { canonical: 'threads_list' },
  { canonical: 'threads_get' },
  { canonical: 'comments_get' },
  { canonical: 'comments_create' },
  { canonical: 'comments_delete' },
  { canonical: 'workspace_identity_get' },
  { canonical: 'objects_list' },
  { canonical: 'objects_get' },
  { canonical: 'records_fuzzy_search' },
  { canonical: 'lists_get_attributes' },
  { canonical: 'list_entries_get' },
  { canonical: 'list_entries_upsert' },
  // Compound read-only briefing tools (Issue #1382): no prior default name.
  { canonical: 'account_brief' },
  { canonical: 'deal_brief' },
  { canonical: 'person_brief' },
  // Attio Beta Activities API tools (Issue #1374): no prior default name.
  { canonical: 'activities_list' },
  { canonical: 'activities_get_attributes' },
  { canonical: 'activity_records_list' },
  { canonical: 'activity_records_get' },
  { canonical: 'activity_records_create' },
  { canonical: 'activity_records_update' },
  { canonical: 'activity_records_upsert' },
  // Attio Beta Saved Views CRUD tools (Issue #1375): no prior default name.
  { canonical: 'views_list' },
  { canonical: 'views_get' },
  { canonical: 'views_create' },
  { canonical: 'views_update' },
  { canonical: 'views_delete' },
  // Opt-in batch write rollback tool (Issue #1385): no prior default name.
  { canonical: 'records_batch_rollback' },
  // Email metadata & pragmatic email-body adapter tools (Issue #1386): no prior default name.
  { canonical: 'emails_list_metadata' },
  { canonical: 'emails_search_bodies' },
  { canonical: 'emails_get_body' },
  // Read-only file lookup tools (Issue #1153): no prior default name.
  { canonical: 'files_list' },
  { canonical: 'files_get' },
  { canonical: 'files_get_download' },
  // Power-user REST v2 tools (Issue #1379): no prior default name.
  { canonical: 'sql_query' },
  { canonical: 'reports_run' },
  { canonical: 'notes_search_content' },
  { canonical: 'transcripts_search' },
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
  { canonical: 'meetings_create' },
  { canonical: 'meetings_update' },
  { canonical: 'meetings_delete' },
  { canonical: 'call_recordings_create' },
  { canonical: 'call_recordings_delete' },
] as const satisfies readonly ToolNameMigrationEntry[];

/**
 * Historical aliases removed rather than pointed at the new canonical names.
 * Calling one fails. They are not tools/list entries.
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
  GET_RECORD_ATTRIBUTES: canonicalName('records_get_attributes'),
  DISCOVER_RECORD_ATTRIBUTES: canonicalName('records_discover_attributes'),
  GET_RECORD_ATTRIBUTE_OPTIONS: canonicalName('records_get_attribute_options'),
  GET_RECORD_INFO: canonicalName('records_get_info'),
  GET_RECORD_INTERACTIONS: canonicalName('records_get_interactions'),
  SEARCH_RECORDS_ADVANCED: canonicalName('records_search_advanced'),
  SEARCH_RECORDS_BY_RELATIONSHIP: canonicalName(
    'records_search_by_relationship'
  ),
  SEARCH_RECORDS_BY_CONTENT: canonicalName('records_search_by_content'),
  SEARCH_RECORDS_BY_TIMEFRAME: canonicalName('records_search_by_timeframe'),
  BATCH_RECORDS: canonicalName('records_batch'),
  BATCH_SEARCH_RECORDS: canonicalName('records_batch_search'),
  CREATE_RECORD: canonicalName('records_create'),
  UPDATE_RECORD: canonicalName('records_update'),
  UPSERT_RECORD: canonicalName('records_upsert'),
  DELETE_RECORD: canonicalName('records_delete'),
  MERGE_RECORDS: canonicalName('records_merge'),
  CREATE_COMPANY: canonicalName('companies_create'),
  UPDATE_COMPANY: canonicalName('companies_update'),
  CREATE_DEAL: canonicalName('deals_create'),
  UPDATE_DEAL: canonicalName('deals_update'),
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
  LIST_ENTRIES_FILTER: canonicalName('list_entries_filter'),
  LIST_ENTRIES_FILTER_ADVANCED: canonicalName('list_entries_filter_advanced'),
  LIST_ENTRIES_ADD: canonicalName('list_entries_add'),
  LIST_ENTRIES_REMOVE: canonicalName('list_entries_remove'),
  LIST_ENTRIES_UPDATE: canonicalName('list_entries_update'),
  LIST_ENTRIES_MANAGE: canonicalName('list_entries_manage'),
  LIST_ENTRIES_FILTER_BY_PARENT: canonicalName('list_entries_filter_by_parent'),
  LIST_ENTRIES_FILTER_BY_PARENT_ID: canonicalName(
    'list_entries_filter_by_parent_id'
  ),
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

function previousOf(
  entry: (typeof TOOL_NAME_MIGRATION)[number]
): string | undefined {
  if (!('previous' in entry)) {
    return undefined;
  }
  return entry.previous;
}

export function migrationAliasMap(): ReadonlyMap<string, string> {
  const aliases = new Map<string, string>();
  for (const entry of TOOL_NAME_MIGRATION) {
    const previous = previousOf(entry);
    if (previous) {
      aliases.set(previous, entry.canonical);
    }
  }
  return aliases;
}

export function assertToolNameMigrationIntegrity(): void {
  const canonicals = new Set<string>();
  const previousNames = new Set<string>();

  for (const entry of TOOL_NAME_MIGRATION) {
    if (canonicals.has(entry.canonical)) {
      throw new Error(`Duplicate canonical tool name: ${entry.canonical}`);
    }
    canonicals.add(entry.canonical);

    const previous = previousOf(entry);
    if (!previous) {
      continue;
    }
    if (previous === entry.canonical) {
      throw new Error(`Self-target tool alias: ${previous}`);
    }
    if (previousNames.has(previous)) {
      throw new Error(`Duplicate migration alias: ${previous}`);
    }
    previousNames.add(previous);
  }

  for (const previous of previousNames) {
    if (canonicals.has(previous)) {
      throw new Error(
        `Migration alias collides with a canonical name: ${previous}`
      );
    }
  }

  for (const removed of REMOVED_PRE_V2_TOOL_ALIASES) {
    if (canonicals.has(removed) || previousNames.has(removed)) {
      throw new Error(
        `Removed pre-v2 alias overlaps the migration map: ${removed}`
      );
    }
  }

  const aliasTargets = new Set(migrationAliasMap().values());
  for (const target of aliasTargets) {
    if (!canonicals.has(target)) {
      throw new Error(`Alias target is not canonical: ${target}`);
    }
    if (previousNames.has(target)) {
      throw new Error(`Alias target is itself an alias: ${target}`);
    }
  }

  for (const name of SEARCH_ONLY_CANONICAL_TOOL_NAMES) {
    const entry = TOOL_NAME_MIGRATION.find((item) => item.canonical === name);
    if (!entry) {
      throw new Error(`Search-only tool is not in the migration map: ${name}`);
    }
    if (previousOf(entry)) {
      throw new Error(`Search-only tool must not have an alias: ${name}`);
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
 * Alias names and removed historical names must not be advertised or suggested.
 */
export function findAdvertisedNameViolations(
  tools: ReadonlyArray<{ name?: string; description?: string }>
): AdvertisedNameViolation[] {
  assertToolNameMigrationIntegrity();
  const violations: AdvertisedNameViolation[] = [];
  const seen = new Set<string>();
  const canonical = new Set(canonicalToolNames());
  const forbiddenAdvice = [
    ...migrationAliasMap().keys(),
    ...REMOVED_PRE_V2_TOOL_ALIASES,
  ];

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
        message: `Advertised name ${name} is not in the v2 canonical map`,
      });
    }

    const description = tool.description ?? '';
    for (const token of forbiddenAdvice) {
      if (tokenPattern(token).test(description)) {
        violations.push({
          tool: name,
          code: 'tool.description_historical_alias',
          message: `Description mentions historical name ${token}`,
        });
      }
    }
  }

  return violations;
}
