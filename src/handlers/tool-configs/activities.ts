import type { Tool } from '@modelcontextprotocol/server';
import { z } from 'zod';
import {
  ActivityOperationError,
  activityAttributeData,
  activityData,
  activityRecordData,
  createActivityRecord,
  getActivityAttributes,
  getActivityRecord,
  listActivities,
  queryActivityRecords,
  updateActivityRecord,
  upsertActivityRecord,
  type ActivityAttributeData,
  type ActivityData,
  type ActivityRecordData,
} from '@/api/operations/activities.js';
import { TOOL_NAMES } from '@/constants/tool-names.js';
import type { ToolConfig } from '@/handlers/tool-types.js';
import { defineOperationTool } from '@/handlers/tools/operation-descriptor.js';
import {
  boundedPaginationMetadata,
  issueNextCursor,
  MAX_CURSOR_LENGTH,
  rejectCursorWithOffset,
  resolveCollectionCursor,
  splitLookaheadPage,
  type CursorScope,
} from '@/handlers/tools/result-cursor.js';
import {
  collection,
  resultContract,
  singular,
} from '@/handlers/tools/result-schemas.js';
import { createErrorResult } from '@/utils/error-handler.js';

const ACTIVITY_QUERY_LIMIT = 50;
const recordExample = 'bf071e1f-6035-429d-b874-d83ea64ea13b';

const activityIdField = z
  .string()
  .trim()
  .min(1)
  .max(128)
  .describe('Activity API slug or UUID (discover via activities_list).');

const recordIdField = z.guid().describe('Activity record UUID.');

const valuesField = z
  .record(z.string(), z.unknown())
  .describe(
    'Activity attribute values keyed by attribute API slug (inspect schema via activities_get_attributes).'
  );

const cursorSchema = z
  .string()
  .min(1)
  .max(MAX_CURSOR_LENGTH)
  .describe(
    'next_cursor from the preceding page. Repeat the original activity, filter, sorts, and limit.'
  );

function parseArgs<T>(schema: z.ZodType<T>, args: unknown): T {
  const result = schema.safeParse(args);
  if (result.success) return result.data;
  const field = result.error.issues[0]?.path[0];
  throw new ActivityOperationError(
    400,
    field
      ? `Invalid or missing ${String(field)}. Check the tool input schema.`
      : 'Invalid arguments. Check the tool input schema.'
  );
}

function formatFallback(
  error: unknown,
  context: string,
  fallbackText: string
): string {
  const err = error instanceof Error ? error : new Error(String(error));
  const payload = createErrorResult(err, context, 'FORMAT') as {
    content?: Array<{ text?: string }>;
  };
  const message = payload.content?.[0]?.text;
  return typeof message === 'string' && message.length > 0
    ? message
    : fallbackText;
}

export function formatActivitiesListResult(result: unknown): string {
  try {
    const envelope = result as { data?: ActivityData[] };
    const items = Array.isArray(envelope?.data) ? envelope.data : null;
    if (!items) throw new Error('Invalid activities payload');
    if (items.length === 0) return 'Found 0 activities.';
    const lines = items.map((item, idx) => {
      const label =
        item.plural_noun ||
        item.singular_noun ||
        item.api_slug ||
        item.activity_id;
      return `${idx + 1}. ${label} (slug: ${item.api_slug ?? 'none'}, id: ${item.activity_id})`;
    });
    return `Found ${items.length} activity type(s):\n${lines.join('\n')}`;
  } catch (error) {
    return formatFallback(
      error,
      'activities_list#format',
      'Error formatting activities list'
    );
  }
}

export function formatActivityAttributesResult(result: unknown): string {
  try {
    const envelope = result as { data?: ActivityAttributeData[] };
    const items = Array.isArray(envelope?.data) ? envelope.data : null;
    if (!items) throw new Error('Invalid activity attributes payload');
    if (items.length === 0) return 'Found 0 activity attributes.';
    const lines = items.map(
      (attr, idx) =>
        `${idx + 1}. ${attr.title || attr.api_slug} (slug: ${attr.api_slug}, type: ${attr.type ?? 'unknown'}${attr.is_required ? ', required' : ''})`
    );
    return `Found ${items.length} activity attribute(s):\n${lines.join('\n')}`;
  } catch (error) {
    return formatFallback(
      error,
      'activities_get_attributes#format',
      'Error formatting activity attributes'
    );
  }
}

export function formatActivityRecordsListResult(result: unknown): string {
  try {
    const envelope = result as {
      data?: ActivityRecordData[];
      next_cursor?: string | null;
    };
    const items = Array.isArray(envelope?.data) ? envelope.data : null;
    if (!items) throw new Error('Invalid activity records payload');
    if (items.length === 0) return 'Found 0 activity records.';
    const lines = items.map((rec, idx) => {
      const keys = Object.keys(rec.values).slice(0, 5).join(', ');
      return `${idx + 1}. Activity record ${rec.record_id} (created: ${rec.created_at ?? 'unknown'}, fields: ${keys || 'none'})`;
    });
    const suffix = envelope.next_cursor
      ? '\nMore activity records available; pass next_cursor to continue.'
      : '';
    return `Found ${items.length} activity record(s):\n${lines.join('\n')}${suffix}`;
  } catch (error) {
    return formatFallback(
      error,
      'activity_records_list#format',
      'Error formatting activity records list'
    );
  }
}

export function formatActivityRecordSingleResult(
  verb: string
): (result: unknown) => string {
  return (result: unknown): string => {
    try {
      const envelope = result as { data?: ActivityRecordData };
      const rec = envelope?.data;
      if (!rec || typeof rec.record_id !== 'string') {
        throw new Error('Invalid activity record payload');
      }
      const keys = Object.keys(rec.values).join(', ');
      return `${verb} activity record ${rec.record_id} (created: ${rec.created_at ?? 'unknown'}, fields: ${keys || 'none'}).`;
    } catch (error) {
      return formatFallback(
        error,
        'activity_records#format',
        'Error formatting activity record'
      );
    }
  };
}

function defineActivityTool<T>({
  name,
  action,
  readOnly,
  destructive,
  idempotent,
  cap,
  capability,
  boundaries,
  constraints,
  recovery,
  alternatives,
  input,
  example,
  contract,
  execute,
  formatResult,
}: {
  name: string;
  action: 'metadata' | 'read' | 'write';
  readOnly: boolean;
  destructive: boolean;
  idempotent: boolean;
  cap: number | null;
  capability: string;
  boundaries: string;
  constraints: string;
  recovery: string;
  alternatives: string[];
  input: z.ZodType<T>;
  example?: unknown;
  contract: ReturnType<typeof resultContract>;
  execute: (args: T) => Promise<unknown>;
  formatResult: (result: unknown) => string;
}) {
  const config = {
    name,
    ...contract,
    handler: (args: unknown) => execute(parseArgs(input, args)),
    structuredOutput: (result: Record<string, unknown>) => result,
    formatResult,
  } satisfies ToolConfig;

  const jsonSchema = z.toJSONSchema(input, { target: 'draft-7', io: 'input' });
  const definition = defineOperationTool({
    name,
    inputSchema: {
      ...jsonSchema,
      ...(example !== undefined ? { examples: [example] } : {}),
    } as Tool['inputSchema'],
    facts: {
      operation: {
        action,
        resourceTypes: ['activities'],
        customObjectSlugs: true,
        authRequired: true,
        readOnly,
        destructive,
        idempotent,
        pagination: {
          kind: cap ? 'cursor' : 'none',
          supported: cap !== null,
          cap,
        },
      },
      guidance: {
        capability,
        boundaries,
        constraints,
        recovery,
        alternatives,
      },
    },
  });
  return { config, definition };
}

const activitiesListTool = defineActivityTool({
  name: TOOL_NAMES.ACTIVITIES_LIST,
  action: 'metadata',
  readOnly: true,
  destructive: false,
  idempotent: true,
  cap: null,
  capability:
    'List all Attio activity types configured in the workspace via GET /v2/activities.',
  boundaries: 'modify activity schemas or query activity record instances.',
  constraints: 'Requires object_configuration:read scope.',
  recovery:
    'Check object_configuration:read scope; inspect attributes with activities_get_attributes.',
  alternatives: ['activities_get_attributes', 'objects_list'],
  input: z.strictObject({}),
  contract: resultContract(
    collection(activityData).required({ pagination: true })
  ),
  formatResult: formatActivitiesListResult,
  execute: async () => {
    const { data } = await listActivities();
    return {
      data,
      count: data.length,
      next_cursor: null,
      pagination: boundedPaginationMetadata(false),
    };
  },
});

const activitiesGetAttributesTool = defineActivityTool({
  name: TOOL_NAMES.ACTIVITIES_GET_ATTRIBUTES,
  action: 'metadata',
  readOnly: true,
  destructive: false,
  idempotent: true,
  cap: null,
  capability:
    'List attribute definitions for an Attio activity type via GET /v2/activities/{activity}/attributes.',
  boundaries: 'modify attributes or query activity records.',
  constraints: 'Requires object_configuration:read scope.',
  recovery: 'Discover valid activity slugs via activities_list.',
  alternatives: ['activities_list', 'activity_records_list'],
  input: z.strictObject({ activity: activityIdField }),
  example: { activity: 'site_visits' },
  contract: resultContract(
    collection(activityAttributeData).required({ pagination: true })
  ),
  formatResult: formatActivityAttributesResult,
  execute: async ({ activity }) => {
    const { data } = await getActivityAttributes(activity);
    return {
      data,
      count: data.length,
      next_cursor: null,
      pagination: boundedPaginationMetadata(false),
    };
  },
});

const activityRecordsListTool = defineActivityTool({
  name: TOOL_NAMES.ACTIVITY_RECORDS_LIST,
  action: 'read',
  readOnly: true,
  destructive: false,
  idempotent: true,
  cap: ACTIVITY_QUERY_LIMIT,
  capability:
    'Query activity records for an Attio activity type via POST /v2/activities/{activity}/records/query with honest lookahead cursor pagination.',
  boundaries: 'create, update, or delete activity records.',
  constraints:
    'Requires record_permission:read scope. Cannot combine cursor with offset.',
  recovery:
    'Use activities_list and activities_get_attributes to check valid activity slugs and filter fields.',
  alternatives: ['activity_records_get', 'activities_get_attributes'],
  input: z.strictObject({
    activity: activityIdField,
    filter: z
      .record(z.string(), z.unknown())
      .optional()
      .describe('Optional Attio filter object.'),
    sorts: z
      .array(z.record(z.string(), z.unknown()))
      .optional()
      .describe('Optional Attio sort definitions.'),
    limit: z.number().int().min(1).max(ACTIVITY_QUERY_LIMIT).default(20),
    offset: z.number().int().min(0).optional(),
    cursor: cursorSchema.optional(),
  }),
  example: { activity: 'site_visits', limit: 10 },
  contract: resultContract(
    collection(activityRecordData).required({ pagination: true })
  ),
  formatResult: formatActivityRecordsListResult,
  execute: async ({ activity, filter, sorts, limit, offset, cursor }) => {
    rejectCursorWithOffset({ cursor, offset });
    const scope: CursorScope = {
      operation: TOOL_NAMES.ACTIVITY_RECORDS_LIST,
      resource: activity,
      query: { filter: filter ?? null, sorts: sorts ?? null, limit },
    };
    const effectiveOffset = cursor
      ? resolveCollectionCursor(cursor, scope).offset
      : (offset ?? 0);

    const collected: ActivityRecordData[] = [];
    while (collected.length < limit + 1) {
      const fetchSize = Math.min(
        limit + 1 - collected.length,
        ACTIVITY_QUERY_LIMIT
      );
      const { data } = await queryActivityRecords(activity, {
        filter,
        sorts,
        limit: fetchSize,
        offset: effectiveOffset + collected.length,
      });
      collected.push(...data);
      if (data.length < fetchSize) break;
    }

    const { page, hasMore } = splitLookaheadPage(collected, limit);
    const issued = issueNextCursor({
      scope,
      pageSize: limit,
      offset: effectiveOffset + page.length,
      hasMore,
    });
    return {
      data: page,
      count: page.length,
      ...issued,
    };
  },
});

const activityRecordsGetTool = defineActivityTool({
  name: TOOL_NAMES.ACTIVITY_RECORDS_GET,
  action: 'read',
  readOnly: true,
  destructive: false,
  idempotent: true,
  cap: null,
  capability:
    'Read one Attio activity record by UUID via GET /v2/activities/{activity}/records/{record_id}.',
  boundaries: 'modify or delete activity records.',
  constraints: 'Requires record_permission:read scope and a valid record UUID.',
  recovery: 'Find valid record UUIDs with activity_records_list.',
  alternatives: ['activity_records_list', 'activities_list'],
  input: z.strictObject({
    activity: activityIdField,
    record_id: recordIdField,
  }),
  example: { activity: 'site_visits', record_id: recordExample },
  contract: resultContract(singular(activityRecordData)),
  formatResult: formatActivityRecordSingleResult('Retrieved'),
  execute: ({ activity, record_id }) => getActivityRecord(activity, record_id),
});

const activityRecordsCreateTool = defineActivityTool({
  name: TOOL_NAMES.ACTIVITY_RECORDS_CREATE,
  action: 'write',
  readOnly: false,
  destructive: false,
  idempotent: false,
  cap: null,
  capability:
    'Create an Attio activity record via POST /v2/activities/{activity}/records.',
  boundaries: 'update existing activity records or modify activity schemas.',
  constraints:
    'Requires record_permission:read-write scope. Never auto-retried on uncertain failure.',
  recovery:
    'Inspect required attributes via activities_get_attributes; query activity_records_list before retrying after an uncertain error.',
  alternatives: ['activity_records_upsert', 'activities_get_attributes'],
  input: z.strictObject({
    activity: activityIdField,
    values: valuesField,
  }),
  example: { activity: 'site_visits', values: { summary: 'On-site demo' } },
  contract: resultContract(singular(activityRecordData)),
  formatResult: formatActivityRecordSingleResult('Created'),
  execute: ({ activity, values }) => createActivityRecord(activity, values),
});

const activityRecordsUpdateTool = defineActivityTool({
  name: TOOL_NAMES.ACTIVITY_RECORDS_UPDATE,
  action: 'write',
  readOnly: false,
  destructive: false,
  idempotent: true,
  cap: null,
  capability:
    'Update an Attio activity record via PATCH /v2/activities/{activity}/records/{record_id}.',
  boundaries: 'create new activity records or delete records.',
  constraints:
    'Requires record_permission:read-write scope and a valid record UUID. Never auto-retried on uncertain failure.',
  recovery:
    'Inspect current values via activity_records_get before retrying after an uncertain error.',
  alternatives: ['activity_records_get', 'activity_records_upsert'],
  input: z.strictObject({
    activity: activityIdField,
    record_id: recordIdField,
    values: valuesField,
  }),
  example: {
    activity: 'site_visits',
    record_id: recordExample,
    values: { outcome: 'Completed' },
  },
  contract: resultContract(singular(activityRecordData)),
  formatResult: formatActivityRecordSingleResult('Updated'),
  execute: ({ activity, record_id, values }) =>
    updateActivityRecord(activity, record_id, values),
});

const activityRecordsUpsertTool = defineActivityTool({
  name: TOOL_NAMES.ACTIVITY_RECORDS_UPSERT,
  action: 'write',
  readOnly: false,
  destructive: false,
  idempotent: true,
  cap: null,
  capability:
    'Atomically create or update an Attio activity record by matching_attribute via PUT /v2/activities/{activity}/records.',
  boundaries: 'delete activity records or modify activity schemas.',
  constraints:
    'Requires record_permission:read-write scope and a unique matching_attribute slug. Never auto-retried on uncertain failure.',
  recovery:
    'Check unique attributes via activities_get_attributes; inspect with activity_records_list before retrying after an uncertain error.',
  alternatives: ['activity_records_create', 'activity_records_update'],
  input: z.strictObject({
    activity: activityIdField,
    matching_attribute: z
      .string()
      .trim()
      .min(1)
      .max(128)
      .describe('Unique attribute API slug or UUID used for upsert matching.'),
    values: valuesField,
  }),
  example: {
    activity: 'site_visits',
    matching_attribute: 'external_id',
    values: { external_id: 'visit-101', outcome: 'Completed' },
  },
  contract: resultContract(singular(activityRecordData)),
  formatResult: formatActivityRecordSingleResult('Upserted'),
  execute: ({ activity, matching_attribute, values }) =>
    upsertActivityRecord(activity, matching_attribute, values),
});

const activityTools = [
  activitiesListTool,
  activitiesGetAttributesTool,
  activityRecordsListTool,
  activityRecordsGetTool,
  activityRecordsCreateTool,
  activityRecordsUpdateTool,
  activityRecordsUpsertTool,
];

export const activityToolConfigs = Object.fromEntries(
  activityTools.map(({ config }) => [config.name, config])
);
export const activityToolDefinitions = activityTools.map(
  ({ definition }) => definition
);
