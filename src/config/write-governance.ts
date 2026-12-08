/**
 * MCP-boundary write governance policy module (Issue #1383).
 *
 * Enforces operator-configured write controls at the MCP boundary before any
 * upstream Attio request is made:
 * - `MCP_READ_ONLY_MODE`: restricts discovery and dispatch to read-only tools.
 * - `MCP_PROTECTED_FIELDS`: blocks mutations touching protected global or
 *   object-scoped field slugs across single writes, scoped writes, upserts,
 *   batches, merges, notes, and list entry operations.
 *
 * Reads per-request `ClientContext` / `ServerContext` first (supporting
 * Cloudflare Worker env bindings without mutating `process.env`) and falls
 * back to `process.env` for local stdio deployments.
 */

import { getClientContext } from '@/api/client-context.js';
import { TOOL_NAMES } from '@/constants/tool-names.js';

export type WriteGovernanceDenialReason =
  | 'read_only_mode'
  | 'deletes_disabled'
  | 'protected_field';

/**
 * Canonical dedicated delete/remove tools hidden from discovery and blocked at
 * dispatch when `MCP_DISABLE_DELETES` is enabled.
 */
export const DELETE_ONLY_TOOL_NAMES: ReadonlySet<string> = new Set([
  TOOL_NAMES.DELETE_RECORD,
  TOOL_NAMES.LIST_ENTRIES_REMOVE,
  TOOL_NAMES.COMMENTS_DELETE,
  TOOL_NAMES.VIEWS_DELETE,
  TOOL_NAMES.MEETINGS_DELETE,
  TOOL_NAMES.CALL_RECORDINGS_DELETE,
  TOOL_NAMES.WEBHOOKS_DELETE,
]);

export interface ProtectedFieldRule {
  /** Canonical normalized rule string (e.g. `owner` or `companies.owner`). */
  raw: string;
  /** Optional normalized object/resource scope (e.g. `companies`, `deals`, `lists`). */
  resourceType?: string;
  /** Normalized field slug (lowercase). */
  field: string;
}

export interface ProtectedFieldViolation {
  field: string;
  resourceType?: string;
  rule: string;
  location?: string;
}

interface ExtractedFieldTarget {
  resourceType?: string;
  fields: string[];
  location?: string;
}

const RESOURCE_TYPE_ALIASES: Record<string, string> = {
  company: 'companies',
  person: 'people',
  deal: 'deals',
  task: 'tasks',
  note: 'notes',
  list: 'lists',
  record: 'records',
};

const BATCH_UPDATE_SELECTOR_KEYS = new Set(['id', 'record_id']);

/**
 * Structured, non-retryable policy denial error emitted when an MCP write
 * governance rule blocks a tool call. Never includes field values or secrets.
 */
export class WriteGovernanceError extends Error {
  public readonly status = 403;
  public readonly statusCode = 403;
  public readonly code = 'PERMISSION_DENIED' as const;
  public readonly retryable = false as const;
  public readonly reason: WriteGovernanceDenialReason;
  public readonly toolName: string;
  public readonly invokedAs?: string;
  public readonly violations: readonly ProtectedFieldViolation[];
  public readonly suggestion: string;

  constructor(options: {
    message: string;
    reason: WriteGovernanceDenialReason;
    toolName: string;
    invokedAs?: string;
    violations?: readonly ProtectedFieldViolation[];
    suggestion: string;
  }) {
    super(options.message);
    this.name = 'WriteGovernanceError';
    this.reason = options.reason;
    this.toolName = options.toolName;
    this.invokedAs = options.invokedAs;
    this.violations = options.violations ?? [];
    this.suggestion = options.suggestion;
    Object.setPrototypeOf(this, WriteGovernanceError.prototype);
  }
}

export function normalizeFieldSlug(slug: string): string {
  return slug.trim().toLowerCase();
}

export function normalizeGovernanceResourceType(
  resourceType?: string
): string | undefined {
  if (!resourceType) {
    return undefined;
  }
  const normalized = resourceType.trim().toLowerCase();
  if (!normalized) {
    return undefined;
  }
  return RESOURCE_TYPE_ALIASES[normalized] ?? normalized;
}

export function parseReadOnlyFlag(value: unknown): boolean {
  if (typeof value === 'boolean') {
    return value;
  }
  if (typeof value === 'string') {
    const normalized = value.trim().toLowerCase();
    return normalized === 'true' || normalized === '1';
  }
  return false;
}

/**
 * Returns true when `MCP_READ_ONLY_MODE` is enabled for the active request
 * context or process environment.
 */
export function isReadOnlyMode(): boolean {
  const ctx = getClientContext();
  if (ctx) {
    if (ctx.readOnlyMode !== undefined) {
      return parseReadOnlyFlag(ctx.readOnlyMode);
    }
    if (ctx.MCP_READ_ONLY_MODE !== undefined) {
      return parseReadOnlyFlag(ctx.MCP_READ_ONLY_MODE);
    }
  }
  return parseReadOnlyFlag(process.env.MCP_READ_ONLY_MODE);
}

/**
 * Returns true when `MCP_DISABLE_DELETES` is enabled for the active request
 * context or process environment.
 */
export function isDeletesDisabled(): boolean {
  const ctx = getClientContext();
  if (ctx) {
    if (ctx.disableDeletes !== undefined) {
      return parseReadOnlyFlag(ctx.disableDeletes);
    }
    if (ctx.MCP_DISABLE_DELETES !== undefined) {
      return parseReadOnlyFlag(ctx.MCP_DISABLE_DELETES);
    }
  }
  return parseReadOnlyFlag(process.env.MCP_DISABLE_DELETES);
}

/**
 * Returns true when `canonicalToolName` is a dedicated destructive delete tool.
 */
export function isDeleteOnlyTool(canonicalToolName: string): boolean {
  return DELETE_ONLY_TOOL_NAMES.has(canonicalToolName);
}

function resolveRawProtectedFields(): string | readonly string[] | undefined {
  const ctx = getClientContext();
  if (ctx) {
    if (ctx.protectedFields !== undefined) {
      return ctx.protectedFields as string | readonly string[];
    }
    if (ctx.MCP_PROTECTED_FIELDS !== undefined) {
      return ctx.MCP_PROTECTED_FIELDS as string | readonly string[];
    }
  }
  return process.env.MCP_PROTECTED_FIELDS;
}

/**
 * Parse a comma-separated string or string list of protected field rules.
 *
 * Supported formats:
 * - Global field slug: `owner`, `consent_to_contact`
 * - Object-scoped field slug: `companies.owner`, `deals.arr`, `people.email_addresses`
 */
export function parseProtectedFields(
  raw?: string | readonly string[]
): ProtectedFieldRule[] {
  if (raw === undefined) {
    return [];
  }

  const parts = Array.isArray(raw)
    ? raw.flatMap((entry) => String(entry).split(','))
    : String(raw).split(',');

  const rules: ProtectedFieldRule[] = [];
  const seen = new Set<string>();

  for (const rawPart of parts) {
    const trimmed = rawPart.trim();
    if (!trimmed) {
      continue;
    }

    const dotIndex = trimmed.indexOf('.');
    if (dotIndex !== -1) {
      const resourceType = normalizeGovernanceResourceType(
        trimmed.slice(0, dotIndex)
      );
      const field = normalizeFieldSlug(trimmed.slice(dotIndex + 1));
      if (!resourceType || !field) {
        continue;
      }
      const key = `${resourceType}:${field}`;
      if (seen.has(key)) {
        continue;
      }
      seen.add(key);
      rules.push({
        raw: `${resourceType}.${field}`,
        resourceType,
        field,
      });
    } else {
      const field = normalizeFieldSlug(trimmed);
      if (!field) {
        continue;
      }
      const key = `*:${field}`;
      if (seen.has(key)) {
        continue;
      }
      seen.add(key);
      rules.push({
        raw: field,
        field,
      });
    }
  }

  return rules;
}

/**
 * Returns the active protected field rules for the current request context or
 * process environment.
 */
export function getProtectedFieldRules(): ProtectedFieldRule[] {
  return parseProtectedFields(resolveRawProtectedFields());
}

/**
 * Find the matching protected-field rule for a given field slug and optional
 * resource type. Object-scoped rules take precedence over global rules so
 * diagnostics report the most specific rule.
 */
export function findMatchingProtectedRule(
  rules: readonly ProtectedFieldRule[],
  field: string,
  resourceType?: string
): ProtectedFieldRule | undefined {
  const normalizedField = normalizeFieldSlug(field);
  if (!normalizedField) {
    return undefined;
  }
  const normalizedScope = normalizeGovernanceResourceType(resourceType);

  let globalMatch: ProtectedFieldRule | undefined;
  for (const rule of rules) {
    if (rule.field !== normalizedField) {
      continue;
    }
    if (rule.resourceType !== undefined) {
      if (normalizedScope && rule.resourceType === normalizedScope) {
        return rule;
      }
    } else if (!globalMatch) {
      globalMatch = rule;
    }
  }
  return globalMatch;
}

function asNonEmptyString(value: unknown): string | undefined {
  if (typeof value !== 'string') {
    return undefined;
  }
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function extractKeysFromPayloadObject(
  payload: unknown,
  excludeKeys?: ReadonlySet<string>
): string[] {
  if (!isPlainObject(payload)) {
    return [];
  }
  const keys = new Set<string>();
  for (const key of Object.keys(payload)) {
    if (excludeKeys?.has(key)) {
      continue;
    }
    keys.add(key);
  }
  if (isPlainObject(payload.values)) {
    for (const nestedKey of Object.keys(payload.values)) {
      if (excludeKeys?.has(nestedKey)) {
        continue;
      }
      keys.add(nestedKey);
    }
  }
  return [...keys];
}

function extractStringArray(value: unknown): string[] {
  if (!Array.isArray(value)) {
    return [];
  }
  return value.filter((item): item is string => typeof item === 'string');
}

function extractBatchTargets(
  args: Record<string, unknown>
): ExtractedFieldTarget[] {
  const targets: ExtractedFieldTarget[] = [];
  const resourceType = asNonEmptyString(args.resource_type);

  if (Array.isArray(args.operations)) {
    args.operations.forEach((op, index) => {
      if (!isPlainObject(op)) {
        return;
      }
      const opType = asNonEmptyString(op.operation)?.toLowerCase();
      if (opType === 'delete') {
        return;
      }
      const fields = extractKeysFromPayloadObject(
        op.record_data,
        opType === 'update' ? BATCH_UPDATE_SELECTOR_KEYS : undefined
      );
      if (fields.length > 0) {
        targets.push({
          resourceType,
          fields,
          location: `operations[${index}]`,
        });
      }
    });
  }

  if (Array.isArray(args.records)) {
    const opType = asNonEmptyString(args.operation_type)?.toLowerCase();
    if (opType !== 'get' && opType !== 'search' && opType !== 'delete') {
      args.records.forEach((record, index) => {
        const fields = extractKeysFromPayloadObject(
          record,
          opType === 'update' ? BATCH_UPDATE_SELECTOR_KEYS : undefined
        );
        if (fields.length > 0) {
          targets.push({
            resourceType,
            fields,
            location: `records[${index}]`,
          });
        }
      });
    }
  }

  return targets;
}

function extractMutatedFieldTargets(
  canonicalToolName: string,
  args: Record<string, unknown>
): ExtractedFieldTarget[] {
  switch (canonicalToolName) {
    case TOOL_NAMES.CREATE_RECORD:
    case TOOL_NAMES.UPDATE_RECORD:
      return [
        {
          resourceType: asNonEmptyString(args.resource_type),
          fields: extractKeysFromPayloadObject(args.record_data),
        },
      ];

    case TOOL_NAMES.CREATE_COMPANY:
    case TOOL_NAMES.UPDATE_COMPANY:
      return [
        {
          resourceType: 'companies',
          fields: extractKeysFromPayloadObject(args.record_data),
        },
      ];

    case TOOL_NAMES.CREATE_DEAL:
    case TOOL_NAMES.UPDATE_DEAL:
      return [
        {
          resourceType: 'deals',
          fields: extractKeysFromPayloadObject(args.record_data),
        },
      ];

    case TOOL_NAMES.UPSERT_RECORD:
      return [
        {
          resourceType: asNonEmptyString(args.resource_type),
          fields: extractKeysFromPayloadObject(args.values),
        },
      ];

    case TOOL_NAMES.BATCH_RECORDS:
      return extractBatchTargets(args);

    case TOOL_NAMES.MERGE_RECORDS: {
      const resourceType = asNonEmptyString(args.resource_type);
      const targets: ExtractedFieldTarget[] = [];
      const keepFields = extractStringArray(args.keep_from_leftover);
      if (keepFields.length > 0) {
        targets.push({
          resourceType,
          fields: keepFields,
          location: 'keep_from_leftover',
        });
      }
      const skipFields = extractStringArray(args.skip_leftover_attributes);
      if (skipFields.length > 0) {
        targets.push({
          resourceType,
          fields: skipFields,
          location: 'skip_leftover_attributes',
        });
      }
      return targets;
    }

    case TOOL_NAMES.CREATE_NOTE:
    case TOOL_NAMES.UPDATE_NOTE: {
      const fields: string[] = [];
      if (args.title !== undefined) fields.push('title');
      if (args.content !== undefined) fields.push('content');
      return [{ resourceType: 'notes', fields }];
    }

    case TOOL_NAMES.LIST_ENTRIES_UPDATE:
      return [
        {
          resourceType: 'lists',
          fields: extractKeysFromPayloadObject(args.attributes),
        },
      ];

    case TOOL_NAMES.LIST_ENTRIES_ADD:
      return [
        {
          resourceType: 'lists',
          fields: extractKeysFromPayloadObject(args.initialValues),
        },
      ];
    case TOOL_NAMES.LIST_ENTRIES_UPSERT:
      return [
        {
          resourceType: 'lists',
          fields: extractKeysFromPayloadObject(args.entryValues),
        },
      ];
    case TOOL_NAMES.ACTIVITY_RECORDS_CREATE:
    case TOOL_NAMES.ACTIVITY_RECORDS_UPDATE:
    case TOOL_NAMES.ACTIVITY_RECORDS_UPSERT: {
      const activityScope =
        typeof args.activity === 'string' && args.activity.trim()
          ? args.activity.trim().toLowerCase()
          : 'activities';
      return [
        {
          resourceType: activityScope,
          fields: extractKeysFromPayloadObject(args.values),
        },
      ];
    }

    case TOOL_NAMES.LIST_ENTRIES_MANAGE: {
      const fields = [
        ...extractKeysFromPayloadObject(args.attributes),
        ...extractKeysFromPayloadObject(args.initialValues),
      ];
      return [{ resourceType: 'lists', fields }];
    }

    case TOOL_NAMES.LISTS_CREATE:
    case TOOL_NAMES.LISTS_UPDATE_CONFIGURATION: {
      const fields = new Set<string>(
        extractKeysFromPayloadObject(args.attributes)
      );
      for (const topLevelKey of [
        'name',
        'description',
        'workspace_access',
        'workspace_member_access',
      ]) {
        if (args[topLevelKey] !== undefined) {
          fields.add(topLevelKey);
        }
      }
      return [{ resourceType: 'lists', fields: [...fields] }];
    }

    default:
      return [];
  }
}

/**
 * Create a structured policy-denial error for a blocked write tool when
 * `MCP_READ_ONLY_MODE` is enabled.
 */
export function createReadOnlyModeError(
  canonicalToolName: string,
  invokedAs?: string
): WriteGovernanceError {
  const aliasNote =
    invokedAs && invokedAs !== canonicalToolName
      ? ` (invoked via alias "${invokedAs}")`
      : '';
  return new WriteGovernanceError({
    message: `Write blocked by MCP governance policy: tool "${canonicalToolName}"${aliasNote} is disabled because MCP_READ_ONLY_MODE is enabled.`,
    reason: 'read_only_mode',
    toolName: canonicalToolName,
    invokedAs,
    suggestion:
      'Use read-only tools only, or unset MCP_READ_ONLY_MODE in the server configuration to allow mutations.',
  });
}

/**
 * Create a structured policy-denial error for a blocked delete tool or delete
 * sub-operation when `MCP_DISABLE_DELETES` is enabled.
 */
export function createDeletesDisabledError(
  canonicalToolName: string,
  invokedAs?: string,
  detail?: string
): WriteGovernanceError {
  const aliasNote =
    invokedAs && invokedAs !== canonicalToolName
      ? ` (invoked via alias "${invokedAs}")`
      : '';
  const detailSuffix = detail ? ` (${detail})` : '';
  return new WriteGovernanceError({
    message: `Delete blocked by MCP governance policy: tool "${canonicalToolName}"${aliasNote}${detailSuffix} is disabled because MCP_DISABLE_DELETES is enabled.`,
    reason: 'deletes_disabled',
    toolName: canonicalToolName,
    invokedAs,
    suggestion:
      'Use non-destructive read/create/update operations only, or unset MCP_DISABLE_DELETES in the server configuration to allow deletes.',
  });
}

/**
 * Enforce `MCP_DISABLE_DELETES` for a canonical tool invocation, including
 * delete sub-operations inside multi-operation tools (`records_batch` and
 * `list_entries_manage`). Throws `WriteGovernanceError` before any upstream
 * Attio request is made.
 */
export function assertDeletesAllowed(
  canonicalToolName: string,
  args: Record<string, unknown>,
  invokedAs?: string
): void {
  if (!isDeletesDisabled()) {
    return;
  }

  if (isDeleteOnlyTool(canonicalToolName)) {
    throw createDeletesDisabledError(canonicalToolName, invokedAs);
  }

  if (canonicalToolName === TOOL_NAMES.BATCH_RECORDS) {
    const topOpType = asNonEmptyString(args.operation_type)?.toLowerCase();
    if (topOpType === 'delete') {
      throw createDeletesDisabledError(
        canonicalToolName,
        invokedAs,
        'operation_type="delete"'
      );
    }
    if (Array.isArray(args.operations)) {
      const deleteIndex = args.operations.findIndex(
        (op) =>
          isPlainObject(op) &&
          asNonEmptyString(op.operation)?.toLowerCase() === 'delete'
      );
      if (deleteIndex !== -1) {
        throw createDeletesDisabledError(
          canonicalToolName,
          invokedAs,
          `operations[${deleteIndex}].operation="delete"`
        );
      }
    }
  }

  if (canonicalToolName === TOOL_NAMES.LIST_ENTRIES_MANAGE) {
    const action = asNonEmptyString(args.action)?.toLowerCase();
    if (action === 'remove') {
      throw createDeletesDisabledError(
        canonicalToolName,
        invokedAs,
        'action="remove"'
      );
    }
  }
}

/**
 * Inspect a canonical tool call against `MCP_PROTECTED_FIELDS` and return all
 * violations (empty array when permitted).
 */
export function findProtectedFieldViolations(
  canonicalToolName: string,
  args: Record<string, unknown>,
  rules: readonly ProtectedFieldRule[] = getProtectedFieldRules()
): ProtectedFieldViolation[] {
  if (rules.length === 0) {
    return [];
  }

  const targets = extractMutatedFieldTargets(canonicalToolName, args);
  const violations: ProtectedFieldViolation[] = [];
  const seen = new Set<string>();

  for (const target of targets) {
    const normalizedScope = normalizeGovernanceResourceType(
      target.resourceType
    );
    for (const rawField of target.fields) {
      const matched = findMatchingProtectedRule(
        rules,
        rawField,
        normalizedScope
      );
      if (!matched) {
        continue;
      }
      const normalizedField = normalizeFieldSlug(rawField);
      const dedupeKey = `${target.location ?? ''}|${normalizedScope ?? ''}|${normalizedField}|${matched.raw}`;
      if (seen.has(dedupeKey)) {
        continue;
      }
      seen.add(dedupeKey);
      violations.push({
        field: normalizedField,
        ...(normalizedScope ? { resourceType: normalizedScope } : {}),
        rule: matched.raw,
        ...(target.location ? { location: target.location } : {}),
      });
    }
  }

  return violations;
}

/**
 * Enforce `MCP_PROTECTED_FIELDS` for a canonical tool invocation.
 * Throws `WriteGovernanceError` before any upstream Attio request is made if
 * any mutated field matches a configured rule.
 */
export function assertProtectedFieldsAllowed(
  canonicalToolName: string,
  args: Record<string, unknown>,
  invokedAs?: string
): void {
  const violations = findProtectedFieldViolations(canonicalToolName, args);
  if (violations.length === 0) {
    return;
  }

  const aliasNote =
    invokedAs && invokedAs !== canonicalToolName
      ? ` (invoked via alias "${invokedAs}")`
      : '';
  const summary = violations
    .map((v) => {
      const scopePart = v.resourceType ? ` on "${v.resourceType}"` : '';
      const locationPart = v.location ? ` at ${v.location}` : '';
      return `"${v.field}"${scopePart}${locationPart} (rule "${v.rule}")`;
    })
    .join(', ');

  throw new WriteGovernanceError({
    message: `Write blocked by MCP governance policy: tool "${canonicalToolName}"${aliasNote} attempted to modify protected field(s): ${summary} under MCP_PROTECTED_FIELDS.`,
    reason: 'protected_field',
    toolName: canonicalToolName,
    invokedAs,
    violations,
    suggestion:
      'Remove the protected field(s) from the request, or update MCP_PROTECTED_FIELDS in the server configuration if this agent should be permitted to modify them.',
  });
}
