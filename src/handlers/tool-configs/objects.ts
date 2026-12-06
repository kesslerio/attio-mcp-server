import type { Tool } from '@modelcontextprotocol/server';
import { z } from 'zod';
import {
  FUZZY_SEARCH_MAX_LIMIT,
  ObjectReadError,
  fuzzySearchRecordData,
  getObject,
  listObjects,
  objectData,
  searchRecordsFuzzy,
  type FuzzySearchRecordData,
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

const recordsFuzzySearchInput = z.strictObject({
  query: z
    .string()
    .trim()
    .min(1)
    .max(256)
    .describe('Fuzzy search query string (name, domain, email, or keyword).'),
  objects: z
    .array(z.string().trim().min(1).max(128))
    .min(1)
    .max(20)
    .optional()
    .describe(
      'Object API slugs or UUIDs to search across (defaults to ["companies", "people", "deals"]).'
    ),
  limit: z
    .number()
    .int()
    .min(1)
    .max(FUZZY_SEARCH_MAX_LIMIT)
    .default(10)
    .describe(
      `Maximum results to return (1-${FUZZY_SEARCH_MAX_LIMIT}, default 10).`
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

export function formatRecordsFuzzySearchResult(result: unknown): string {
  try {
    const envelope = result as { data?: FuzzySearchRecordData[] };
    const matches = Array.isArray(envelope?.data) ? envelope.data : null;
    if (!matches) {
      throw new Error('Invalid fuzzy search payload');
    }
    if (matches.length === 0) {
      return 'Found 0 matching records across objects.';
    }
    const lines = matches.map((item, index) => {
      const slug = item.object_slug || item.object_id;
      const text = item.record_text
        ? JSON.stringify(item.record_text.replace(/\s+/g, ' ').trim())
        : '"(untitled)"';
      const extras: string[] = [];
      if (item.domains.length > 0)
        extras.push(`domains: ${item.domains.join(', ')}`);
      if (item.email_addresses.length > 0)
        extras.push(`emails: ${item.email_addresses.join(', ')}`);
      const extraSuffix = extras.length > 0 ? ` | ${extras.join('; ')}` : '';
      return `${index + 1}. [${slug}] ${text} (id: ${item.record_id})${extraSuffix}`;
    });
    return `Found ${matches.length} matching record(s) (untrusted CRM data):\n${lines.join('\n')}`;
  } catch (error) {
    return formatFallback(
      error,
      'records_fuzzy_search#format',
      'Error formatting fuzzy search results'
    );
  }
}

const recordsFuzzySearchTool = (() => {
  const contract = resultContract(
    collection(fuzzySearchRecordData).required({ pagination: true })
  );
  const config = {
    name: TOOL_NAMES.RECORDS_FUZZY_SEARCH,
    ...contract,
    handler: async (args: unknown) => {
      const parsed = parseArgs(recordsFuzzySearchInput, args);
      const { data } = await searchRecordsFuzzy(parsed);
      return {
        data,
        count: data.length,
        next_cursor: null,
        pagination: boundedPaginationMetadata(false),
      };
    },
    structuredOutput: (result: Record<string, unknown>) => result,
    formatResult: formatRecordsFuzzySearchResult,
  } satisfies ToolConfig;

  const jsonSchema = z.toJSONSchema(recordsFuzzySearchInput, {
    target: 'draft-7',
    io: 'input',
  });
  const definition = defineOperationTool({
    name: TOOL_NAMES.RECORDS_FUZZY_SEARCH,
    inputSchema: {
      ...jsonSchema,
      examples: [
        { query: 'Acme', objects: ['companies', 'people', 'deals'], limit: 10 },
      ],
    } as Tool['inputSchema'],
    facts: {
      operation: {
        action: 'search',
        resourceTypes: ['companies', 'people', 'deals'],
        customObjectSlugs: true,
        authRequired: true,
        readOnly: true,
        destructive: false,
        idempotent: true,
        pagination: {
          kind: 'none',
          supported: false,
          cap: FUZZY_SEARCH_MAX_LIMIT,
        },
      },
      guidance: {
        capability:
          'Run native cross-object fuzzy search across standard and custom Attio objects via POST /v2/objects/records/search.',
        boundaries:
          'mutate records or paginate beyond the 25-result Attio cap.',
        constraints:
          'Requires record_permission:read and object_configuration:read scopes. Defaults to ["companies", "people", "deals"] when objects is omitted.',
        recovery:
          'Use objects_list to verify custom object slugs, or records_search for structured filters and cursor pagination.',
        alternatives: [
          'records_search',
          'records_search_advanced',
          'objects_list',
        ],
      },
    },
  });
  return { config, definition };
})();

const objectTools = [objectsListTool, objectsGetTool, recordsFuzzySearchTool];

export const objectToolConfigs = Object.fromEntries(
  objectTools.map(({ config }) => [config.name, config])
);
export const objectToolDefinitions = objectTools.map(
  ({ definition }) => definition
);
