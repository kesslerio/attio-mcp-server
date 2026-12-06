import type { Tool } from '@modelcontextprotocol/server';
import { z } from 'zod';
import {
  ViewOperationError,
  createView,
  deleteView,
  getView,
  listViews,
  updateView,
  viewData,
  viewDeleteData,
  type ViewData,
  type ViewDeleteData,
} from '@/api/operations/views.js';
import { TOOL_NAMES } from '@/constants/tool-names.js';
import type { ToolConfig } from '@/handlers/tool-types.js';
import { defineOperationTool } from '@/handlers/tools/operation-descriptor.js';
import { boundedPaginationMetadata } from '@/handlers/tools/result-cursor.js';
import {
  collection,
  resultContract,
  singular,
} from '@/handlers/tools/result-schemas.js';
import { createErrorResult } from '@/utils/error-handler.js';

const viewExample = 'aa1dc1d9-93ac-4c6c-987e-16b6eea9aab2';

const targetField = z
  .enum(['objects', 'lists'])
  .describe('Whether the saved view belongs to an object or a list.');

const identifierField = z
  .string()
  .trim()
  .min(1)
  .max(128)
  .describe(
    'Object API slug/UUID (when target is "objects") or list API slug/UUID (when target is "lists").'
  );

const viewIdField = z.guid().describe('Saved view UUID.');

function parseArgs<T>(schema: z.ZodType<T>, args: unknown): T {
  const result = schema.safeParse(args);
  if (result.success) return result.data;
  const field = result.error.issues[0]?.path[0];
  throw new ViewOperationError(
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

export function formatViewsListResult(result: unknown): string {
  try {
    const envelope = result as { data?: ViewData[] };
    const items = Array.isArray(envelope?.data) ? envelope.data : null;
    if (!items) throw new Error('Invalid views list payload');
    if (items.length === 0) return 'Found 0 saved views.';
    const lines = items.map(
      (v, idx) =>
        `${idx + 1}. ${v.title || '(untitled)'} (type: ${v.view_type ?? 'unknown'}, id: ${v.view_id})`
    );
    return `Found ${items.length} saved view(s):\n${lines.join('\n')}`;
  } catch (error) {
    return formatFallback(error, 'views_list#format', 'Error formatting views');
  }
}

export function formatViewSingleResult(
  verb: string
): (result: unknown) => string {
  return (result: unknown): string => {
    try {
      const envelope = result as { data?: ViewData };
      const view = envelope?.data;
      if (!view || typeof view.view_id !== 'string') {
        throw new Error('Invalid view payload');
      }
      return `${verb} saved view "${view.title || '(untitled)'}" (id: ${view.view_id}, target: ${view.target}, type: ${view.view_type ?? 'unknown'}).`;
    } catch (error) {
      return formatFallback(error, 'views#format', 'Error formatting view');
    }
  };
}

export function formatViewDeleteResult(result: unknown): string {
  try {
    const envelope = result as { data?: ViewDeleteData };
    const deleted = envelope?.data;
    if (
      !deleted ||
      typeof deleted.view_id !== 'string' ||
      deleted.deleted !== true
    ) {
      throw new Error('Invalid view delete payload');
    }
    return `Deleted saved view ${deleted.view_id}.`;
  } catch (error) {
    return formatFallback(
      error,
      'views_delete#format',
      'Error formatting deleted view'
    );
  }
}

function defineViewTool<T>({
  name,
  action,
  readOnly,
  destructive,
  idempotent,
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
  action: 'read' | 'write';
  readOnly: boolean;
  destructive: boolean;
  idempotent: boolean;
  capability: string;
  boundaries: string;
  constraints: string;
  recovery: string;
  alternatives: string[];
  input: z.ZodType<T>;
  example: unknown;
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
      examples: [example],
    } as Tool['inputSchema'],
    facts: {
      operation: {
        action,
        resourceTypes: ['views', 'objects', 'lists'],
        customObjectSlugs: true,
        authRequired: true,
        readOnly,
        destructive,
        idempotent,
        pagination: {
          kind: 'none',
          supported: false,
          cap: null,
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

const viewsListTool = defineViewTool({
  name: TOOL_NAMES.VIEWS_LIST,
  action: 'read',
  readOnly: true,
  destructive: false,
  idempotent: true,
  capability:
    'List saved views for an Attio object or list via GET /v2/{objects|lists}/{identifier}/views.',
  boundaries: 'modify views or return records inside a view.',
  constraints:
    'Requires object_configuration:read (objects) or list_configuration:read (lists).',
  recovery: 'Verify valid object or list slugs via objects_list or lists_list.',
  alternatives: ['views_get', 'objects_list', 'lists_list'],
  input: z.strictObject({
    target: targetField,
    identifier: identifierField,
    limit: z.number().int().min(1).max(100).optional(),
    offset: z.number().int().min(0).optional(),
  }),
  example: { target: 'objects', identifier: 'deals' },
  contract: resultContract(collection(viewData).required({ pagination: true })),
  formatResult: formatViewsListResult,
  execute: async ({ target, identifier, limit, offset }) => {
    const { data } = await listViews(target, identifier, { limit, offset });
    return {
      data,
      count: data.length,
      next_cursor: null,
      pagination: boundedPaginationMetadata(false),
    };
  },
});

const viewsGetTool = defineViewTool({
  name: TOOL_NAMES.VIEWS_GET,
  action: 'read',
  readOnly: true,
  destructive: false,
  idempotent: true,
  capability:
    'Read one Attio saved view by UUID via GET /v2/{objects|lists}/{identifier}/views/{view_id}.',
  boundaries: 'modify views or query matching records.',
  constraints: 'Requires a valid view_id UUID and read configuration scope.',
  recovery: 'Find valid view UUIDs with views_list.',
  alternatives: ['views_list', 'views_update'],
  input: z.strictObject({
    target: targetField,
    identifier: identifierField,
    view_id: viewIdField,
  }),
  example: { target: 'objects', identifier: 'deals', view_id: viewExample },
  contract: resultContract(singular(viewData)),
  formatResult: formatViewSingleResult('Retrieved'),
  execute: ({ target, identifier, view_id }) =>
    getView(target, identifier, view_id),
});

const viewsCreateTool = defineViewTool({
  name: TOOL_NAMES.VIEWS_CREATE,
  action: 'write',
  readOnly: false,
  destructive: false,
  idempotent: false,
  capability:
    'Create a saved view on an Attio object or list via POST /v2/{objects|lists}/{identifier}/views.',
  boundaries: 'modify existing views or delete views.',
  constraints:
    'Requires object_configuration:read-write or list_configuration:read-write scope. Never auto-retried on uncertain failure.',
  recovery:
    'Inspect existing views with views_list before retrying after an uncertain error.',
  alternatives: ['views_list', 'views_update'],
  input: z.strictObject({
    target: targetField,
    identifier: identifierField,
    title: z.string().trim().min(1).max(200).describe('Saved view title.'),
    view_type: z
      .string()
      .trim()
      .min(1)
      .max(64)
      .optional()
      .describe('Optional view layout type (for example table or kanban).'),
    filter: z
      .record(z.string(), z.unknown())
      .optional()
      .describe('Optional Attio filter definition for the view.'),
    sorts: z
      .array(z.record(z.string(), z.unknown()))
      .optional()
      .describe('Optional sort definitions for the view.'),
  }),
  example: {
    target: 'objects',
    identifier: 'deals',
    title: 'Enterprise Deals',
    view_type: 'table',
  },
  contract: resultContract(singular(viewData)),
  formatResult: formatViewSingleResult('Created'),
  execute: ({ target, identifier, title, view_type, filter, sorts }) =>
    createView(target, identifier, { title, view_type, filter, sorts }),
});

const viewsUpdateTool = defineViewTool({
  name: TOOL_NAMES.VIEWS_UPDATE,
  action: 'write',
  readOnly: false,
  destructive: false,
  idempotent: true,
  capability:
    'Update a saved view on an Attio object or list via PATCH /v2/{objects|lists}/{identifier}/views/{view_id}.',
  boundaries: 'create or delete views.',
  constraints:
    'Requires a valid view_id UUID and at least one field (title, filter, or sorts). Never auto-retried on uncertain failure.',
  recovery:
    'Read the current view via views_get before retrying after an uncertain error.',
  alternatives: ['views_get', 'views_delete'],
  input: z.strictObject({
    target: targetField,
    identifier: identifierField,
    view_id: viewIdField,
    title: z.string().trim().min(1).max(200).optional(),
    filter: z.record(z.string(), z.unknown()).nullable().optional(),
    sorts: z.array(z.record(z.string(), z.unknown())).optional(),
  }),
  example: {
    target: 'lists',
    identifier: 'prospecting',
    view_id: viewExample,
    title: 'Q4 Prospecting Kanban',
  },
  contract: resultContract(singular(viewData)),
  formatResult: formatViewSingleResult('Updated'),
  execute: ({ target, identifier, view_id, title, filter, sorts }) =>
    updateView(target, identifier, view_id, { title, filter, sorts }),
});

const viewsDeleteTool = defineViewTool({
  name: TOOL_NAMES.VIEWS_DELETE,
  action: 'write',
  readOnly: false,
  destructive: true,
  idempotent: true,
  capability:
    'Delete a saved view on an Attio object or list via DELETE /v2/{objects|lists}/{identifier}/views/{view_id}.',
  boundaries: 'undo deletion or delete underlying records.',
  constraints:
    'Requires a valid view_id UUID and write configuration scope. Never auto-retried on uncertain failure.',
  recovery:
    'Verify remaining views with views_list if deletion status is uncertain.',
  alternatives: ['views_list', 'views_get'],
  input: z.strictObject({
    target: targetField,
    identifier: identifierField,
    view_id: viewIdField,
  }),
  example: { target: 'objects', identifier: 'deals', view_id: viewExample },
  contract: resultContract(singular(viewDeleteData)),
  formatResult: formatViewDeleteResult,
  execute: ({ target, identifier, view_id }) =>
    deleteView(target, identifier, view_id),
});

const viewTools = [
  viewsListTool,
  viewsGetTool,
  viewsCreateTool,
  viewsUpdateTool,
  viewsDeleteTool,
];

export const viewToolConfigs = Object.fromEntries(
  viewTools.map(({ config }) => [config.name, config])
);
export const viewToolDefinitions = viewTools.map(
  ({ definition }) => definition
);
