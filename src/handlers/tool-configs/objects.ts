import type { Tool } from '@modelcontextprotocol/server';
import { z } from 'zod';
import {
  ObjectReadError,
  getObject,
  listObjects,
  objectData,
  type ObjectData,
} from '@/api/operations/objects.js';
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

const objectScopes =
  'Requires object_configuration:read scope. Supports standard and custom workspace objects.';

const objectsListInput = z.strictObject({});

const objectGetInput = z.strictObject({
  object: z
    .string()
    .trim()
    .min(1)
    .max(128)
    .describe(
      'Object API slug (for example companies, deals, or a custom object slug) or object UUID.'
    ),
});

function parseArgs<T>(schema: z.ZodType<T>, args: unknown): T {
  const result = schema.safeParse(args);
  if (result.success) return result.data;
  const field = result.error.issues[0]?.path[0];
  throw new ObjectReadError(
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

export function formatObjectsListResult(result: unknown): string {
  try {
    const envelope = result as { data?: ObjectData[] };
    const objects = Array.isArray(envelope?.data) ? envelope.data : null;
    if (!objects) {
      throw new Error('Invalid objects list payload');
    }
    if (objects.length === 0) {
      return 'Found 0 objects.';
    }
    const lines = objects.map((obj, index) => {
      const label =
        obj.plural_noun || obj.singular_noun || obj.api_slug || obj.object_id;
      const slug = obj.api_slug ? `slug: ${obj.api_slug}` : 'slug: none';
      return `${index + 1}. ${label} (${slug}, id: ${obj.object_id})`;
    });
    return `Found ${objects.length} object(s):\n${lines.join('\n')}`;
  } catch (error) {
    return formatFallback(
      error,
      'objects_list#format',
      'Error formatting objects list'
    );
  }
}

export function formatObjectGetResult(result: unknown): string {
  try {
    const envelope = result as { data?: ObjectData };
    const obj = envelope?.data;
    if (!obj || typeof obj.object_id !== 'string') {
      throw new Error('Invalid object payload');
    }
    const label =
      obj.plural_noun || obj.singular_noun || obj.api_slug || obj.object_id;
    const details = [
      `Object: ${label}`,
      `- API slug: ${obj.api_slug ?? 'none'}`,
      `- Object ID: ${obj.object_id}`,
      `- Singular / Plural: ${obj.singular_noun ?? 'n/a'} / ${obj.plural_noun ?? 'n/a'}`,
    ];
    if (obj.created_at) {
      details.push(`- Created: ${obj.created_at}`);
    }
    return details.join('\n');
  } catch (error) {
    return formatFallback(
      error,
      'objects_get#format',
      'Error formatting object details'
    );
  }
}

function defineObjectRead<T>({
  name,
  capability,
  constraints,
  recovery,
  alternatives,
  input,
  example,
  contract,
  read,
  formatResult,
}: {
  name: string;
  capability: string;
  constraints: string;
  recovery: string;
  alternatives: string[];
  input: z.ZodType<T>;
  example?: unknown;
  contract: ReturnType<typeof resultContract>;
  read: (args: T) => Promise<unknown>;
  formatResult: (result: unknown) => string;
}) {
  const config = {
    name,
    ...contract,
    handler: async (args: unknown) => read(parseArgs(input, args)),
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
        action: 'metadata',
        resourceTypes: ['objects'],
        customObjectSlugs: true,
        authRequired: true,
        readOnly: true,
        destructive: false,
        idempotent: true,
        pagination: {
          kind: 'none',
          supported: false,
          cap: null,
        },
      },
      guidance: {
        capability,
        boundaries: 'create, modify, or delete object schemas or records.',
        constraints,
        recovery,
        alternatives,
      },
    },
  });
  return { config, definition };
}

const objectsListTool = defineObjectRead({
  name: TOOL_NAMES.OBJECTS_LIST,
  capability:
    'List all standard and custom objects in the Attio workspace with API slugs, nouns, and IDs.',
  constraints: `${objectScopes} Returns all workspace objects in a single response.`,
  recovery:
    'Check object_configuration:read scope if denied; inspect a specific object with objects_get.',
  alternatives: ['objects_get', 'records_discover_attributes'],
  input: objectsListInput,
  contract: resultContract(
    collection(objectData).required({ pagination: true })
  ),
  formatResult: formatObjectsListResult,
  read: async () => {
    const { data } = await listObjects();
    return {
      data,
      count: data.length,
      next_cursor: null,
      pagination: boundedPaginationMetadata(false),
    };
  },
});

const objectsGetTool = defineObjectRead({
  name: TOOL_NAMES.OBJECTS_GET,
  capability:
    'Read metadata for one standard or custom Attio object by API slug or object ID.',
  constraints: `${objectScopes} Accepts an object API slug or UUID.`,
  recovery:
    'Use objects_list to discover valid workspace object slugs and IDs.',
  alternatives: ['objects_list', 'records_get_attribute_options'],
  input: objectGetInput,
  example: { object: 'companies' },
  contract: resultContract(singular(objectData)),
  formatResult: formatObjectGetResult,
  read: ({ object }) => getObject(object),
});

const objectTools = [objectsListTool, objectsGetTool];

export const objectToolConfigs = Object.fromEntries(
  objectTools.map(({ config }) => [config.name, config])
);
export const objectToolDefinitions = objectTools.map(
  ({ definition }) => definition
);
