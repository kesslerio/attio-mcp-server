/**
 * Static composable MCP toolset registry and fail-closed selector parsing (#v3.0).
 *
 * Partition of all 93 canonical v3.0 tools:
 * - `core` (28): everyday CRM records, notes, lists/entries, briefings, reports, capabilities_get
 * - `meetings` (11): meetings, call recordings, transcripts
 * - `comms` (8): threads, comments, emails
 * - `admin` (27): objects, list config, schema/attribute writes, webhooks, views, workspace members/identity, activities schema
 * - `power` (15): sql_query, files, batch writes/rollback/search, relationship search, interactions, list memberships, activity records
 * - `diagnostics` (2): diagnostics_get, aaa-health-check
 * - `all`: meta-selector enabling every canonical toolset plus connector tools (`search`, `fetch`)
 */

import { getClientContext } from '@/api/client-context.js';
import {
  ALL_TOOL_NAMES,
  SEARCH_ONLY_CANONICAL_TOOL_NAMES,
} from '@/constants/tool-names.js';

export const NAMED_TOOLSETS = [
  'core',
  'meetings',
  'comms',
  'admin',
  'power',
  'diagnostics',
] as const;

export type NamedToolset = (typeof NAMED_TOOLSETS)[number];
export type ToolsetSelector = NamedToolset | 'all';

export const ALL_TOOLSET_SELECTORS: readonly ToolsetSelector[] = [
  ...NAMED_TOOLSETS,
  'all',
];

export class ToolsetConfigError extends Error {
  readonly statusCode = 400;
  readonly code = 'INVALID_TOOLSET';

  constructor(message: string) {
    super(message);
    this.name = 'ToolsetConfigError';
  }
}

export const TOOLSET_TOOLS: Record<NamedToolset, readonly string[]> = {
  core: [
    'records_search',
    'records_fuzzy_search',
    'records_get_details',
    'records_create',
    'records_update',
    'records_upsert',
    'records_delete',
    'records_merge',
    'records_discover_attributes',
    'records_get_attribute_options',
    'notes_create',
    'notes_list',
    'notes_get',
    'notes_update',
    'notes_search_content',
    'lists_list',
    'lists_get',
    'list_entries_list',
    'list_entries_get',
    'list_entries_add',
    'list_entries_update',
    'list_entries_remove',
    'list_entries_upsert',
    'account_brief',
    'deal_brief',
    'person_brief',
    'reports_run',
    'capabilities_get',
  ],
  meetings: [
    'meetings_list',
    'meetings_get',
    'meetings_create',
    'meetings_update',
    'meetings_delete',
    'call_recordings_list',
    'call_recordings_get',
    'call_recordings_create',
    'call_recordings_delete',
    'call_transcripts_get',
    'transcripts_search',
  ],
  comms: [
    'threads_list',
    'threads_get',
    'comments_get',
    'comments_create',
    'comments_delete',
    'emails_list_metadata',
    'emails_search_bodies',
    'emails_get_body',
  ],
  admin: [
    'objects_list',
    'objects_get',
    'lists_create',
    'lists_update_configuration',
    'lists_get_attributes',
    'attributes_create',
    'attributes_update',
    'attribute_options_create',
    'attribute_options_update',
    'attribute_statuses_create',
    'attribute_statuses_update',
    'webhooks_list',
    'webhooks_get',
    'webhooks_create',
    'webhooks_update',
    'webhooks_delete',
    'views_list',
    'views_get',
    'views_create',
    'views_update',
    'views_delete',
    'workspace_members_list',
    'workspace_members_search',
    'workspace_members_get',
    'workspace_identity_get',
    'activities_list',
    'activities_get_attributes',
  ],
  power: [
    'sql_query',
    'files_list',
    'files_get',
    'files_get_download',
    'records_batch',
    'records_batch_rollback',
    'records_batch_search',
    'records_search_by_relationship',
    'records_get_interactions',
    'records_get_list_memberships',
    'activity_records_list',
    'activity_records_get',
    'activity_records_create',
    'activity_records_update',
    'activity_records_upsert',
  ],
  diagnostics: ['diagnostics_get', 'aaa-health-check'],
};

const VALID_SELECTORS = new Set<string>(ALL_TOOLSET_SELECTORS);

/**
 * Parse a comma-separated toolset selector string fail-closed.
 * Throws ToolsetConfigError on empty explicit values or unknown names.
 */
export function parseToolsetList(
  raw: string,
  sourceLabel: string = 'MCP_TOOLSETS'
): readonly NamedToolset[] {
  const trimmed = raw.trim();
  if (!trimmed) {
    throw new ToolsetConfigError(
      `${sourceLabel} must not be empty. Valid toolsets: ${ALL_TOOLSET_SELECTORS.join(', ')}`
    );
  }

  const tokens = trimmed.split(',').map((t) => t.trim().toLowerCase());
  if (tokens.some((t) => t.length === 0)) {
    throw new ToolsetConfigError(
      `${sourceLabel} contains an empty toolset entry. Valid toolsets: ${ALL_TOOLSET_SELECTORS.join(', ')}`
    );
  }

  const unknown = tokens.filter((t) => !VALID_SELECTORS.has(t));
  if (unknown.length > 0) {
    throw new ToolsetConfigError(
      `Unknown toolset(s) in ${sourceLabel}: ${unknown.join(', ')}. Valid toolsets: ${ALL_TOOLSET_SELECTORS.join(', ')}`
    );
  }

  if (tokens.includes('all')) {
    return [...NAMED_TOOLSETS];
  }

  const unique = new Set<NamedToolset>(tokens as NamedToolset[]);
  return NAMED_TOOLSETS.filter((name) => unique.has(name));
}

export function includesAllSelector(raw: string | undefined): boolean {
  if (!raw) return false;
  return raw
    .split(',')
    .map((t) => t.trim().toLowerCase())
    .includes('all');
}

export interface ResolvedToolsetState {
  activeToolsets: readonly NamedToolset[];
  includesAll: boolean;
  allowedTools: ReadonlySet<string>;
  selectedByHeader: boolean;
}

/**
 * Resolve effective toolset state for the active request context or process env.
 * Defaults to `core` when `MCP_TOOLSETS` is unset.
 */
export function resolveActiveToolsets(): ResolvedToolsetState {
  const ctx = getClientContext();
  if (ctx && Array.isArray(ctx.activeToolsets)) {
    const active = ctx.activeToolsets as readonly NamedToolset[];
    const includesAll = ctx.toolsetsIncludeAll === true;
    return {
      activeToolsets: active,
      includesAll,
      allowedTools: buildToolSet(active, includesAll),
      selectedByHeader: ctx.toolsetSelectedByHeader === true,
    };
  }

  const rawEnv = process.env.MCP_TOOLSETS;
  if (rawEnv === undefined) {
    const active: readonly NamedToolset[] = ['core'];
    return {
      activeToolsets: active,
      includesAll: false,
      allowedTools: buildToolSet(active, false),
      selectedByHeader: false,
    };
  }

  const active = parseToolsetList(rawEnv, 'MCP_TOOLSETS');
  const includesAll = includesAllSelector(rawEnv);
  return {
    activeToolsets: active,
    includesAll,
    allowedTools: buildToolSet(active, includesAll),
    selectedByHeader: false,
  };
}

export function buildToolSet(
  toolsets: readonly NamedToolset[],
  includesAll: boolean = false
): ReadonlySet<string> {
  if (includesAll) {
    return new Set<string>(ALL_TOOL_NAMES);
  }
  const set = new Set<string>();
  for (const ts of toolsets) {
    for (const tool of TOOLSET_TOOLS[ts] ?? []) {
      set.add(tool);
    }
  }
  return set;
}

/**
 * Parse and enforce per-request Cloudflare Worker toolset selection against
 * `MCP_TOOLSETS` (default) and `MCP_ALLOWED_TOOLSETS` (ceiling, defaulting to
 * `MCP_TOOLSETS` when unset). Fails closed with ToolsetConfigError (HTTP 400)
 * on invalid names, empty selectors, duplicate query params, conflicting
 * query+header selectors, or over-ceiling requests.
 */
export function resolveWorkerRequestToolsets(params: {
  url: URL;
  headers: Headers;
  defaultToolsetsEnv?: string;
  allowedToolsetsEnv?: string;
}): {
  activeToolsets: readonly NamedToolset[];
  includesAll: boolean;
  selectedByHeader: boolean;
} {
  const defaultRaw =
    params.defaultToolsetsEnv !== undefined &&
    params.defaultToolsetsEnv.trim().length > 0
      ? params.defaultToolsetsEnv
      : 'core';
  const defaultToolsets = parseToolsetList(defaultRaw, 'MCP_TOOLSETS');
  const defaultIncludesAll = includesAllSelector(defaultRaw);

  const ceilingRaw =
    params.allowedToolsetsEnv !== undefined &&
    params.allowedToolsetsEnv.trim().length > 0
      ? params.allowedToolsetsEnv
      : defaultRaw;
  const ceilingToolsets = parseToolsetList(ceilingRaw, 'MCP_ALLOWED_TOOLSETS');
  const ceilingIncludesAll = includesAllSelector(ceilingRaw);
  const ceilingSet = new Set<NamedToolset>(ceilingToolsets);

  const queryValues = params.url.searchParams.getAll('toolsets');
  if (queryValues.length > 1) {
    throw new ToolsetConfigError(
      'Duplicate ?toolsets= query parameters are not allowed.'
    );
  }
  const hasQuery = queryValues.length === 1;
  const hasHeader = params.headers.has('X-MCP-Toolsets');

  if (!hasQuery && !hasHeader) {
    return {
      activeToolsets: defaultToolsets,
      includesAll: defaultIncludesAll,
      selectedByHeader: false,
    };
  }

  let queryResolved: readonly NamedToolset[] | null = null;
  let queryAll = false;
  if (hasQuery) {
    queryResolved = parseToolsetList(queryValues[0], '?toolsets=');
    queryAll = includesAllSelector(queryValues[0]);
  }

  let headerResolved: readonly NamedToolset[] | null = null;
  let headerAll = false;
  if (hasHeader) {
    headerResolved = parseToolsetList(
      params.headers.get('X-MCP-Toolsets') ?? '',
      'X-MCP-Toolsets'
    );
    headerAll = includesAllSelector(params.headers.get('X-MCP-Toolsets') ?? '');
  }

  if (queryResolved && headerResolved) {
    const sameSet =
      queryAll === headerAll &&
      queryResolved.length === headerResolved.length &&
      queryResolved.every((t, idx) => t === headerResolved![idx]);
    if (!sameSet) {
      throw new ToolsetConfigError(
        'Conflicting ?toolsets= query parameter and X-MCP-Toolsets header values.'
      );
    }
  }

  const chosen = (queryResolved ?? headerResolved)!;
  const chosenAll = queryResolved ? queryAll : headerAll;

  if (chosenAll && !ceilingIncludesAll) {
    throw new ToolsetConfigError(
      `Requested toolset "all" exceeds operator ceiling (${ceilingToolsets.join(', ')}).`
    );
  }

  const disallowed = chosen.filter((t) => !ceilingSet.has(t));
  if (disallowed.length > 0) {
    throw new ToolsetConfigError(
      `Requested toolset(s) exceed operator ceiling (${ceilingToolsets.join(', ')}): ${disallowed.join(', ')}`
    );
  }

  return {
    activeToolsets: chosen,
    includesAll: chosenAll,
    selectedByHeader: hasHeader,
  };
}

export function isConnectorOnlyTool(name: string): boolean {
  return (
    (SEARCH_ONLY_CANONICAL_TOOL_NAMES as readonly string[]).includes(name) &&
    name !== 'aaa-health-check'
  );
}
