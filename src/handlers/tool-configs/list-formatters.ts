/**
 * Agent-readable formatters for list and list-entry MCP tools (Issue #1193).
 *
 * Every formatter:
 * - Always returns a concise, human-readable string (never env-dependent)
 * - Wraps formatting in try/catch with createErrorResult fallback
 * - Redacts sensitive keys and truncates long values
 * - Leaves structuredOutput / structuredContent untouched for machine clients
 */
import type { AttioList, AttioListEntry } from '@/types/attio.js';
import type { ListMembership } from '@/types/list-types.js';
import type { NormalizedListResponse } from '@/services/lists/types.js';
import { createErrorResult } from '@/utils/error-handler.js';

const SENSITIVE_KEY_PATTERN =
  /token|secret|password|api[_-]?key|authorization|credential|private[_-]?key/i;

const PRIORITY_ENTRY_KEYS = ['stage', 'status', 'priority', 'owner', 'value'];
const MAX_FIELDS_PER_ROW = 5;
const MAX_VALUE_LENGTH = 100;
const MAX_ATTRIBUTES_SHOWN = 12;
const MAX_OPTIONS_SHOWN = 5;

type FormatArgs = Record<string, unknown> | undefined;

interface ListEntriesPageLike {
  data: AttioListEntry[];
  next_cursor?: string | null;
  pagination?: { supported: boolean; truncated: boolean };
}

/** Execute formatter safely, falling back to createErrorResult on unexpected errors. */
function safeFormat(
  toolName: string,
  fallbackMessage: string,
  format: () => string
): string {
  try {
    return format();
  } catch (error: unknown) {
    const err = error instanceof Error ? error : new Error(String(error));
    const fallback = createErrorResult(err, `${toolName}#format`, 'FORMAT') as {
      content?: Array<{ text?: string }>;
    };
    const prose = fallback.content?.[1]?.text;
    const primary = fallback.content?.[0]?.text;
    if (typeof prose === 'string' && prose.length > 0) return prose;
    if (typeof primary === 'string' && primary.length > 0) return primary;
    return fallbackMessage;
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function nonEmptyString(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

function truncateText(text: string, maxLength = MAX_VALUE_LENGTH): string {
  const singleLine = text.replace(/\s+/g, ' ').trim();
  if (singleLine.length <= maxLength) return singleLine;
  return `${singleLine.slice(0, maxLength - 1)}…`;
}

function redactIfSensitive(key: string, value: string): string {
  return SENSITIVE_KEY_PATTERN.test(key) ? '[REDACTED]' : value;
}

/** Extract a concise scalar string from an Attio attribute value (raw or wrapped). */
function extractDisplayValue(raw: unknown): string | undefined {
  if (raw === null || raw === undefined) return undefined;
  if (typeof raw === 'string') return nonEmptyString(raw);
  if (typeof raw === 'number' || typeof raw === 'boolean') return String(raw);

  if (Array.isArray(raw)) {
    const items = raw
      .map((item) => extractDisplayValue(item))
      .filter((item): item is string => Boolean(item));
    return items.length > 0 ? items.slice(0, 3).join(', ') : undefined;
  }

  if (!isRecord(raw)) return undefined;

  if (isRecord(raw.status)) {
    const title = nonEmptyString(raw.status.title);
    if (title) return title;
  }
  if (isRecord(raw.option)) {
    const title = nonEmptyString(raw.option.title);
    if (title) return title;
  }
  if (typeof raw.currency_value === 'number') {
    const code = nonEmptyString(raw.currency_code);
    return code ? `${raw.currency_value} ${code}` : String(raw.currency_value);
  }

  for (const key of [
    'value',
    'title',
    'full_name',
    'name',
    'email_address',
    'domain',
    'phone_number',
    'target_record_id',
  ]) {
    const extracted = extractDisplayValue(raw[key]);
    if (extracted) return extracted;
  }

  return undefined;
}

/** Format a map of key/value pairs concisely with priority ordering and redaction. */
function formatFieldPairs(
  fields: Record<string, unknown> | undefined,
  maxFields = MAX_FIELDS_PER_ROW
): string {
  if (!fields || !isRecord(fields)) return '';
  const entries = Object.entries(fields).filter(
    ([, val]) => val !== undefined && val !== null
  );
  if (entries.length === 0) return '';

  const prioritized = [...entries].sort(([keyA], [keyB]) => {
    const idxA = PRIORITY_ENTRY_KEYS.indexOf(keyA);
    const idxB = PRIORITY_ENTRY_KEYS.indexOf(keyB);
    if (idxA !== -1 && idxB !== -1) return idxA - idxB;
    if (idxA !== -1) return -1;
    if (idxB !== -1) return 1;
    return 0;
  });

  const rendered: string[] = [];
  for (const [key, raw] of prioritized) {
    if (SENSITIVE_KEY_PATTERN.test(key)) {
      rendered.push(`${key}: [REDACTED]`);
      continue;
    }
    const display = extractDisplayValue(raw);
    if (display) {
      rendered.push(`${key}: ${truncateText(display)}`);
    }
  }

  if (rendered.length === 0) return '';
  const visible = rendered.slice(0, maxFields);
  const remaining = rendered.length - visible.length;
  return remaining > 0
    ? `${visible.join(', ')} (+${remaining} more)`
    : visible.join(', ');
}

function getListName(list: AttioList): string {
  return (
    nonEmptyString(list.name) || nonEmptyString(list.title) || 'Unnamed List'
  );
}

function getListId(list: AttioList): string {
  if (isRecord(list.id)) {
    const id = nonEmptyString(list.id.list_id);
    if (id) return id;
  }
  return 'unknown';
}

function getEntryId(entry: AttioListEntry, args?: FormatArgs): string {
  if (isRecord(entry.id)) {
    const id = nonEmptyString(entry.id.entry_id);
    if (id) return id;
  }
  return (
    nonEmptyString(entry.entry_id) || nonEmptyString(args?.entryId) || 'unknown'
  );
}

function getEntryListId(
  entry: AttioListEntry,
  args?: FormatArgs
): string | undefined {
  if (isRecord(entry.id)) {
    const id = nonEmptyString(entry.id.list_id);
    if (id) return id;
  }
  return nonEmptyString(entry.list_id) || nonEmptyString(args?.listId);
}

function getEntryValues(
  entry: AttioListEntry
): Record<string, unknown> | undefined {
  if (isRecord(entry.values)) return entry.values;
  if (isRecord(entry.entry_values)) return entry.entry_values;
  if (isRecord(entry.attribute_values)) return entry.attribute_values;
  return undefined;
}

function formatParentRecord(
  entry: AttioListEntry,
  args?: FormatArgs
): string | undefined {
  const parentObj =
    nonEmptyString(entry.parent_object) ||
    nonEmptyString(entry.target_object) ||
    (isRecord(entry.record)
      ? nonEmptyString(entry.record.object_slug)
      : undefined) ||
    nonEmptyString(args?.objectType);

  const parentId =
    nonEmptyString(entry.parent_record_id) ||
    nonEmptyString(entry.record_id) ||
    (isRecord(entry.record) && isRecord(entry.record.id)
      ? nonEmptyString(entry.record.id.record_id)
      : undefined) ||
    (isRecord(entry.record)
      ? nonEmptyString(entry.record.record_id)
      : undefined) ||
    nonEmptyString(entry.parent_record) ||
    nonEmptyString(args?.recordId);

  const parentName =
    isRecord(entry.record) && isRecord(entry.record.values)
      ? extractDisplayValue(
          entry.record.values.name ??
            entry.record.values.full_name ??
            entry.record.values.title
        )
      : undefined;

  if (parentName && parentObj && parentId) {
    return `${truncateText(parentName)} (${parentObj}: ${parentId})`;
  }
  if (parentName && parentId)
    return `${truncateText(parentName)} (${parentId})`;
  if (parentName) return truncateText(parentName);
  if (parentObj && parentId && parentObj !== parentId) {
    return `${parentObj}: ${parentId}`;
  }
  return parentId || parentObj;
}

function formatEntryRow(entry: AttioListEntry, index: number): string {
  const entryId = getEntryId(entry);
  const parent = formatParentRecord(entry);
  const fields = formatFieldPairs(getEntryValues(entry));

  const parts = [`${index + 1}. Entry ${entryId}`];
  if (parent) parts.push(`Parent: ${parent}`);
  if (fields) parts.push(fields);
  return parts.join(' | ');
}

function extractAttributeSummary(list: AttioList): string | undefined {
  const rawAttrs = list.attributes ?? list.fields;
  if (!Array.isArray(rawAttrs) || rawAttrs.length === 0) return undefined;

  const summaries: string[] = [];
  for (const attr of rawAttrs.slice(0, MAX_ATTRIBUTES_SHOWN)) {
    if (!isRecord(attr)) continue;
    const label =
      nonEmptyString(attr.api_slug) ||
      nonEmptyString(attr.title) ||
      nonEmptyString(attr.name);
    if (!label) continue;
    const type = nonEmptyString(attr.type);
    const options = extractAttributeOptions(attr);
    if (type && options) {
      summaries.push(`${label} (${type}: ${options})`);
    } else if (type) {
      summaries.push(`${label} (${type})`);
    } else {
      summaries.push(label);
    }
  }

  if (summaries.length === 0) return undefined;
  const extra =
    rawAttrs.length > MAX_ATTRIBUTES_SHOWN
      ? ` (+${rawAttrs.length - MAX_ATTRIBUTES_SHOWN} more)`
      : '';
  return `Attributes (${rawAttrs.length}): ${summaries.join(', ')}${extra}`;
}

function extractAttributeOptions(
  attr: Record<string, unknown>
): string | undefined {
  const rawOptions = attr.options ?? attr.statuses;
  if (!Array.isArray(rawOptions) || rawOptions.length === 0) return undefined;
  const titles = rawOptions
    .map((opt) =>
      typeof opt === 'string'
        ? nonEmptyString(opt)
        : isRecord(opt)
          ? nonEmptyString(opt.title) || nonEmptyString(opt.value)
          : undefined
    )
    .filter((t): t is string => Boolean(t));
  if (titles.length === 0) return undefined;
  const shown = titles.slice(0, MAX_OPTIONS_SHOWN).join(', ');
  return titles.length > MAX_OPTIONS_SHOWN
    ? `${shown}, +${titles.length - MAX_OPTIONS_SHOWN} more`
    : shown;
}

function buildFilterSummary(args: FormatArgs): string | undefined {
  if (!args) return undefined;

  const parentRecordId =
    nonEmptyString(args.parentRecordId) || nonEmptyString(args.recordId);
  if (parentRecordId) {
    return `parent_record_id = ${parentRecordId}`;
  }

  const parentObjectType = nonEmptyString(args.parentObjectType);
  const parentAttr = nonEmptyString(args.parentAttributeSlug);
  const condition = nonEmptyString(args.condition);
  if (parentObjectType && parentAttr && condition) {
    const val = formatFilterValue(args.value);
    return `${parentObjectType}.${parentAttr} ${condition}${val ? ` ${val}` : ''}`;
  }

  if (isRecord(args.filters) && Array.isArray(args.filters.filters)) {
    const list = args.filters.filters;
    const joiner = args.filters.matchAny === true ? 'OR' : 'AND';
    const previews = list
      .slice(0, 3)
      .map((item) => {
        if (!isRecord(item)) return undefined;
        const slug = isRecord(item.attribute)
          ? nonEmptyString(item.attribute.slug)
          : undefined;
        const cond = nonEmptyString(item.condition);
        if (!slug || !cond) return undefined;
        const val = formatFilterValue(item.value);
        return `${slug} ${cond}${val ? ` ${val}` : ''}`;
      })
      .filter((s): s is string => Boolean(s));

    if (previews.length > 0) {
      const extra = list.length > 3 ? ` (+${list.length - 3} more)` : '';
      return `${previews.join(` ${joiner} `)}${extra}`;
    }
    return `${list.length} filter condition${list.length === 1 ? '' : 's'} (${joiner})`;
  }

  const attrSlug = nonEmptyString(args.attributeSlug);
  if (attrSlug && condition) {
    const val = formatFilterValue(args.value);
    return `${attrSlug} ${condition}${val ? ` ${val}` : ''}`;
  }

  return undefined;
}

function formatFilterValue(value: unknown): string | undefined {
  if (value === undefined || value === null) return undefined;
  const extracted = extractDisplayValue(value);
  return extracted ? `"${truncateText(extracted, 40)}"` : undefined;
}

function buildPaginationNote(
  count: number,
  offset: number | undefined,
  nextCursor: string | null | undefined,
  pagination: { supported: boolean; truncated: boolean } | undefined
): string {
  const notes: string[] = [];
  if (typeof offset === 'number' && offset > 0 && count > 0) {
    notes.push(`showing ${offset + 1}-${offset + count}`);
  }
  if (typeof nextCursor === 'string' && nextCursor.length > 0) {
    notes.push('more available via next_cursor');
  } else if (pagination?.supported && !pagination.truncated) {
    notes.push('end of list');
  }
  return notes.length > 0 ? ` (${notes.join('; ')})` : '';
}

/** Format `lists_list` collection results. */
export function formatListsCollection(
  results: AttioList[] | null | undefined
): string {
  return safeFormat('lists_list', 'Error formatting lists result', () => {
    if (!Array.isArray(results) || results.length === 0) {
      return 'No lists found.';
    }

    const header = `Found ${results.length} list${results.length === 1 ? '' : 's'}:`;
    const rows = results.map((list, index) => {
      const name = getListName(list);
      const id = getListId(list);
      const objectSlug = nonEmptyString(list.object_slug);
      const apiSlug = nonEmptyString(list.api_slug);
      const meta: string[] = [];
      if (apiSlug) meta.push(`slug: ${apiSlug}`);
      meta.push(`ID: ${id}`);
      if (typeof list.entry_count === 'number') {
        meta.push(
          `${list.entry_count} ${list.entry_count === 1 ? 'entry' : 'entries'}`
        );
      }
      const objectTag = objectSlug ? ` [${objectSlug}]` : '';
      return `${index + 1}. ${name}${objectTag} (${meta.join(', ')})`;
    });

    return `${header}\n${rows.join('\n')}`;
  });
}

/** Format `lists_get` detail results. */
export function formatListDetails(
  result: AttioList | null | undefined
): string {
  return safeFormat('lists_get', 'Error formatting list details', () => {
    if (!result || !isRecord(result)) {
      return 'List not found.';
    }

    const lines = [`List: ${getListName(result)} (ID: ${getListId(result)})`];
    const apiSlug = nonEmptyString(result.api_slug);
    const objectSlug = nonEmptyString(result.object_slug);
    const description = nonEmptyString(result.description);
    const workspaceAccess =
      result.workspace_access === null
        ? 'private (null)'
        : nonEmptyString(result.workspace_access);

    if (apiSlug) lines.push(`- API Slug: ${apiSlug}`);
    if (objectSlug) lines.push(`- Parent Object: ${objectSlug}`);
    if (description)
      lines.push(`- Description: ${truncateText(description, 160)}`);
    if (workspaceAccess) lines.push(`- Workspace Access: ${workspaceAccess}`);
    if (
      Array.isArray(result.workspace_member_access) &&
      result.workspace_member_access.length > 0
    ) {
      const n = result.workspace_member_access.length;
      lines.push(`- Member Access Rules: ${n}`);
    }
    if (typeof result.entry_count === 'number') {
      lines.push(`- Entries: ${result.entry_count}`);
    }
    const attrSummary = extractAttributeSummary(result);
    if (attrSummary) lines.push(`- ${attrSummary}`);
    const createdAt = nonEmptyString(result.created_at);
    if (createdAt) lines.push(`- Created: ${createdAt}`);

    return lines.join('\n');
  });
}

/** Format `list_entries_list` paginated or plain entry collections. */
export function formatListEntriesPage(
  results: AttioListEntry[] | ListEntriesPageLike | null | undefined,
  args?: FormatArgs
): string {
  return safeFormat(
    'list_entries_list',
    'Error formatting list entries',
    () => {
      const isEnvelope =
        isRecord(results) &&
        Array.isArray((results as ListEntriesPageLike).data);
      const entries = Array.isArray(results)
        ? results
        : isEnvelope
          ? (results as ListEntriesPageLike).data
          : [];
      const nextCursor = isEnvelope
        ? (results as ListEntriesPageLike).next_cursor
        : undefined;
      const pagination = isEnvelope
        ? (results as ListEntriesPageLike).pagination
        : undefined;
      const listId = nonEmptyString(args?.listId);
      const offset = typeof args?.offset === 'number' ? args.offset : undefined;

      if (entries.length === 0) {
        const offsetNote =
          typeof offset === 'number' && offset > 0 ? ` (offset ${offset})` : '';
        return `No entries found${listId ? ` in list ${listId}` : ''}${offsetNote}.`;
      }

      const noun = entries.length === 1 ? 'entry' : 'entries';
      const pageNote = buildPaginationNote(
        entries.length,
        offset,
        nextCursor,
        pagination
      );
      const header = `Found ${entries.length} list ${noun}${pageNote}:`;
      const rows = entries.map((entry, idx) => formatEntryRow(entry, idx));
      return `${header}\n${rows.join('\n')}`;
    }
  );
}

/** Format filtered list entry results across all filter tools. */
export function formatFilteredListEntries(
  results: AttioListEntry[] | ListEntriesPageLike | null | undefined,
  args?: FormatArgs
): string {
  return safeFormat(
    'list_entries_filter',
    'Error formatting filtered list entries',
    () => {
      const entries = Array.isArray(results)
        ? results
        : isRecord(results) && Array.isArray(results.data)
          ? results.data
          : [];
      const filterSummary = buildFilterSummary(args);
      const offset = typeof args?.offset === 'number' ? args.offset : undefined;
      const filterNote = filterSummary ? ` (filter: ${filterSummary})` : '';

      if (entries.length === 0) {
        return `Matched 0 list entries${filterNote}.`;
      }

      const noun = entries.length === 1 ? 'entry' : 'entries';
      const rangeNote =
        typeof offset === 'number' && offset > 0
          ? ` [showing ${offset + 1}-${offset + entries.length}]`
          : '';
      const header = `Matched ${entries.length} list ${noun}${filterNote}${rangeNote}:`;
      const rows = entries.map((entry, idx) => formatEntryRow(entry, idx));
      return `${header}\n${rows.join('\n')}`;
    }
  );
}

/** Format `list_entries_get` results. */
export function formatListEntryGet(
  result: AttioListEntry | null | undefined,
  args?: FormatArgs
): string {
  return safeFormat('list_entries_get', 'Error formatting list entry', () => {
    if (!result || !isRecord(result)) {
      return 'List entry not found.';
    }
    const entryId = getEntryId(result, args);
    const listId = getEntryListId(result, args);
    const parent = formatParentRecord(result, args);
    const values = formatFieldPairs(getEntryValues(result));

    const lines = ['List entry details:', `- Entry ID: ${entryId}`];
    if (listId) lines.push(`- List ID: ${listId}`);
    if (parent) lines.push(`- Parent Record: ${parent}`);
    if (values) lines.push(`- Values: ${values}`);
    return lines.join('\n');
  });
}

/** Format `list_entries_upsert` results. */
export function formatListEntryUpsert(
  result: AttioListEntry | null | undefined,
  args?: FormatArgs
): string {
  return safeFormat(
    'list_entries_upsert',
    'Error formatting upserted list entry',
    () => {
      if (!result || !isRecord(result)) {
        return 'List entry was not upserted.';
      }
      const entryId = getEntryId(result, args);
      const listId = getEntryListId(result, args);
      const parent = formatParentRecord(result, args);
      const values =
        formatFieldPairs(getEntryValues(result)) ||
        formatFieldPairs(
          isRecord(args?.entryValues) ? args.entryValues : undefined
        );

      const lines = ['Upserted list entry:', `- Entry ID: ${entryId}`];
      if (listId) lines.push(`- List ID: ${listId}`);
      if (parent) lines.push(`- Parent Record: ${parent}`);
      if (values) lines.push(`- Values: ${values}`);
      return lines.join('\n');
    }
  );
}

/** Format `list_entries_add` results. */
export function formatListEntryAdd(
  result: AttioListEntry | null | undefined,
  args?: FormatArgs
): string {
  return safeFormat(
    'list_entries_add',
    'Error formatting added list entry',
    () => {
      if (!result || !isRecord(result)) {
        return 'List entry was not created.';
      }
      const entryId = getEntryId(result, args);
      const listId = getEntryListId(result, args);
      const parent = formatParentRecord(result, args);
      const values =
        formatFieldPairs(getEntryValues(result)) ||
        formatFieldPairs(
          isRecord(args?.initialValues) ? args.initialValues : undefined
        );

      const lines = ['Added record to list:', `- Entry ID: ${entryId}`];
      if (listId) lines.push(`- List ID: ${listId}`);
      if (parent) lines.push(`- Parent Record: ${parent}`);
      if (values) lines.push(`- Values: ${values}`);
      return lines.join('\n');
    }
  );
}

/** Format `list_entries_update` results. */
export function formatListEntryUpdate(
  result: AttioListEntry | null | undefined,
  args?: FormatArgs
): string {
  return safeFormat(
    'list_entries_update',
    'Error formatting updated list entry',
    () => {
      if (!result || !isRecord(result)) {
        return 'List entry was not updated.';
      }
      const entryId = getEntryId(result, args);
      const listId = getEntryListId(result, args);
      const parent = formatParentRecord(result, args);
      const changed =
        formatFieldPairs(
          isRecord(args?.attributes) ? args.attributes : undefined
        ) || formatFieldPairs(getEntryValues(result));

      const lines = ['Updated list entry:', `- Entry ID: ${entryId}`];
      if (listId) lines.push(`- List ID: ${listId}`);
      if (parent) lines.push(`- Parent Record: ${parent}`);
      if (changed) lines.push(`- Updated Values: ${changed}`);
      return lines.join('\n');
    }
  );
}

/** Format `list_entries_remove` results. */
export function formatListEntryRemove(
  result: boolean | null | undefined,
  args?: FormatArgs
): string {
  return safeFormat(
    'list_entries_remove',
    'Error formatting list entry removal',
    () => {
      const entryId = nonEmptyString(args?.entryId);
      const listId = nonEmptyString(args?.listId);
      const entryPart = entryId ? ` ${entryId}` : '';
      const listPart = listId ? ` from list ${listId}` : '';
      if (result === true) {
        return `Removed list entry${entryPart}${listPart}.`;
      }
      return `Failed to remove list entry${entryPart}${listPart}.`;
    }
  );
}

/** Format unified `list_entries_manage` results (add, update, or remove). */
export function formatListEntryManage(
  result: AttioListEntry | boolean | null | undefined,
  args?: FormatArgs
): string {
  return safeFormat(
    'list_entries_manage',
    'Error formatting list entry management result',
    () => {
      if (typeof result === 'boolean') {
        return formatListEntryRemove(result, args);
      }
      if (args && isRecord(args.attributes)) {
        return formatListEntryUpdate(result, args);
      }
      return formatListEntryAdd(result, args);
    }
  );
}

/** Format `records_get_list_memberships` results. */
export function formatListMemberships(
  results: ListMembership[] | null | undefined,
  args?: FormatArgs
): string {
  return safeFormat(
    'records_get_list_memberships',
    'Error formatting list memberships',
    () => {
      const recordId = nonEmptyString(args?.recordId);
      if (!Array.isArray(results) || results.length === 0) {
        return `No list memberships found${recordId ? ` for record ${recordId}` : ''}.`;
      }

      const noun = results.length === 1 ? 'membership' : 'memberships';
      const header = `Found ${results.length} list ${noun}${recordId ? ` for record ${recordId}` : ''}:`;
      const rows = results.map((membership, index) => {
        const listName = nonEmptyString(membership.listName) || 'Unnamed List';
        const listId = nonEmptyString(membership.listId) || 'unknown';
        const entryId = nonEmptyString(membership.entryId) || 'unknown';
        const values = formatFieldPairs(membership.entryValues);
        const base = `${index + 1}. ${listName} (List ID: ${listId}, Entry ID: ${entryId})`;
        return values ? `${base} | ${values}` : base;
      });

      return `${header}\n${rows.join('\n')}`;
    }
  );
}

/** Format `lists_create` and `lists_update_configuration` results. */
function formatListConfigResult(
  action: 'create' | 'update',
  result: NormalizedListResponse | Record<string, unknown> | null | undefined,
  args?: FormatArgs
): string {
  const toolName =
    action === 'create' ? 'lists_create' : 'lists_update_configuration';
  return safeFormat(toolName, `Error formatting list ${action} result`, () => {
    if (!result || !isRecord(result)) {
      return action === 'create'
        ? 'List was not created.'
        : 'List configuration was not updated.';
    }

    const name =
      nonEmptyString(result.name) ||
      nonEmptyString(result.title) ||
      nonEmptyString(args?.name) ||
      'Unnamed List';
    const listId =
      nonEmptyString(result.list_id) ||
      (isRecord(result.id) ? nonEmptyString(result.id.list_id) : undefined) ||
      nonEmptyString(args?.listId) ||
      'unknown';
    const parentObject =
      nonEmptyString(result.parent_object) ||
      nonEmptyString(result.object_slug) ||
      nonEmptyString(args?.parent_object);
    const isDryRun = result.dry_run === true || args?.dry_run === true;

    const heading = isDryRun
      ? `Dry-run preview — would ${action} list "${name}"`
      : action === 'create'
        ? `Created list "${name}"`
        : `Updated list "${name}"`;

    const lines = [`${heading}:`, `- List ID: ${listId}`];
    if (parentObject) lines.push(`- Parent Object: ${parentObject}`);

    const summary = isRecord(result.fields_summary)
      ? result.fields_summary
      : undefined;
    if (summary) {
      const formattedFields = formatFieldPairs(summary, 8);
      if (formattedFields) {
        lines.push(`- Configuration: ${formattedFields}`);
      }
    }

    return lines.join('\n');
  });
}

/** Format `lists_create` results. */
export function formatListCreate(result: unknown, args?: FormatArgs): string {
  return formatListConfigResult(
    'create',
    result as
      | NormalizedListResponse
      | Record<string, unknown>
      | null
      | undefined,
    args
  );
}

/** Format `lists_update_configuration` results. */
export function formatListUpdateConfiguration(
  result: unknown,
  args?: FormatArgs
): string {
  return formatListConfigResult(
    'update',
    result as
      | NormalizedListResponse
      | Record<string, unknown>
      | null
      | undefined,
    args
  );
}

/** Format `lists_get_attributes` results. */
export function formatListAttributes(
  result: unknown,
  args?: FormatArgs
): string {
  return safeFormat(
    'lists_get_attributes',
    'List attributes retrieved.',
    () => {
      const listRef = nonEmptyString(args?.listId);
      const listLabel = listRef ? ` for list "${listRef}"` : '';
      const attributes = Array.isArray(result)
        ? result
        : isRecord(result) && Array.isArray(result.data)
          ? result.data
          : null;

      if (!attributes) {
        throw new Error('Invalid list attributes payload');
      }

      if (attributes.length === 0) {
        return `Found 0 attributes${listLabel}.`;
      }

      const lines = attributes.map((raw, index) => {
        const attr = isRecord(raw) ? raw : {};
        const title =
          nonEmptyString(attr.title) ||
          nonEmptyString(attr.name) ||
          nonEmptyString(attr.api_slug) ||
          'Unnamed';
        const slug = nonEmptyString(attr.api_slug);
        const type = nonEmptyString(attr.type) || 'unknown';
        const flags: string[] = [];
        if (attr.is_required === true) flags.push('required');
        if (attr.is_multiselect === true) flags.push('multiselect');
        if (attr.is_archived === true) flags.push('archived');
        const slugText = slug && slug !== title ? ` [slug: ${slug}]` : '';
        const flagText = flags.length > 0 ? ` (${flags.join(', ')})` : '';
        return `${index + 1}. ${title}${slugText} — ${type}${flagText}`;
      });

      return `Found ${attributes.length} attribute(s)${listLabel}:\n${lines.join('\n')}`;
    }
  );
}

// Exported for targeted unit testing of redaction/value extraction helpers
export { extractDisplayValue, redactIfSensitive };
