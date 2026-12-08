import type { Tool } from '@modelcontextprotocol/server';
import { z } from 'zod';
import {
  attributeResultDataSchema,
  createAttributeSelectOption,
  createAttributeStatus,
  createSchemaAttribute,
  schemaTargetSchema,
  SchemaWriteOperationError,
  selectOptionResultDataSchema,
  statusResultDataSchema,
  updateAttributeSelectOption,
  updateAttributeStatus,
  updateSchemaAttribute,
  type AttributeResultData,
  type SelectOptionResultData,
  type StatusResultData,
} from '@/api/operations/schema-writes.js';
import { TOOL_NAMES } from '@/constants/tool-names.js';
import type { ToolConfig } from '@/handlers/tool-types.js';
import { defineOperationTool } from '@/handlers/tools/operation-descriptor.js';
import { resultContract, singular } from '@/handlers/tools/result-schemas.js';
import { createErrorResult } from '@/utils/error-handler.js';

function parseArgs<T>(schema: z.ZodType<T>, args: unknown): T {
  const result = schema.safeParse(args);
  if (result.success) return result.data;
  const field = result.error.issues[0]?.path[0];
  throw new SchemaWriteOperationError(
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

function defineSchemaWriteTool<T>({
  name,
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
        action: 'write',
        resourceTypes: ['objects', 'lists'],
        customObjectSlugs: true,
        authRequired: true,
        readOnly: false,
        destructive,
        idempotent,
        pagination: { kind: 'none', supported: false, cap: null },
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

const attributesCreateTool = defineSchemaWriteTool({
  name: TOOL_NAMES.ATTRIBUTES_CREATE,
  destructive: false,
  idempotent: false,
  capability:
    'Create a new attribute on an Attio object or list via POST /v2/{objects|lists}/{identifier}/attributes.',
  boundaries:
    'delete attributes, modify record values, or run when MCP_READ_ONLY_MODE is enabled.',
  constraints:
    'Requires object_configuration:read-write (for objects) or list_configuration:read-write (for lists). Never auto-retried on uncertain failure.',
  recovery:
    'Inspect existing attributes with records_discover_attributes or lists_get_attributes before retrying.',
  alternatives: [
    'records_discover_attributes',
    'lists_get_attributes',
    'attributes_update',
  ],
  input: z.strictObject({
    target: schemaTargetSchema,
    identifier: z.string().trim().min(1).max(128),
    title: z.string().trim().min(1).max(255),
    api_slug: z.string().trim().min(1).max(128),
    type: z
      .string()
      .trim()
      .min(1)
      .max(64)
      .describe(
        'Attio attribute type (e.g. "text", "number", "checkbox", "currency", "date", "timestamp", "select", "status", "record-reference", "actor-reference").'
      ),
    description: z.string().max(1000).optional(),
    is_required: z.boolean().optional(),
    is_unique: z.boolean().optional(),
    is_multiselect: z.boolean().optional(),
    config: z.record(z.string(), z.unknown()).optional(),
  }),
  example: {
    target: 'objects',
    identifier: 'companies',
    title: 'Annual Contract Value',
    api_slug: 'annual_contract_value',
    type: 'currency',
  },
  contract: resultContract(singular(attributeResultDataSchema)),
  formatResult: (result: unknown) => {
    try {
      const d = (result as { data?: AttributeResultData })?.data;
      if (!d) throw new Error('Invalid created attribute payload');
      return `Created attribute "${d.title}" (${d.api_slug}, type: ${d.type}) on ${d.target}/${d.identifier}.`;
    } catch (error) {
      return formatFallback(
        error,
        'attributes_create#format',
        'Error formatting created attribute'
      );
    }
  },
  execute: async (args) => ({ data: await createSchemaAttribute(args) }),
});

const attributesUpdateTool = defineSchemaWriteTool({
  name: TOOL_NAMES.ATTRIBUTES_UPDATE,
  destructive: true,
  idempotent: true,
  capability:
    'Update an existing attribute on an Attio object or list via PATCH /v2/{objects|lists}/{identifier}/attributes/{attribute}.',
  boundaries:
    'change an attribute type or run when MCP_READ_ONLY_MODE is enabled.',
  constraints:
    'Requires object_configuration:read-write or list_configuration:read-write and at least one field to update.',
  recovery:
    'Inspect current attribute metadata with records_discover_attributes or lists_get_attributes.',
  alternatives: ['records_discover_attributes', 'lists_get_attributes'],
  input: z.strictObject({
    target: schemaTargetSchema,
    identifier: z.string().trim().min(1).max(128),
    attribute: z.string().trim().min(1).max(128),
    title: z.string().trim().min(1).max(255).optional(),
    api_slug: z.string().trim().min(1).max(128).optional(),
    description: z.string().max(1000).optional(),
    is_required: z.boolean().optional(),
    is_unique: z.boolean().optional(),
    is_archived: z.boolean().optional(),
    config: z.record(z.string(), z.unknown()).optional(),
  }),
  example: {
    target: 'objects',
    identifier: 'companies',
    attribute: 'annual_contract_value',
    description: 'Normalized annual contract value in USD',
  },
  contract: resultContract(singular(attributeResultDataSchema)),
  formatResult: (result: unknown) => {
    try {
      const d = (result as { data?: AttributeResultData })?.data;
      if (!d) throw new Error('Invalid updated attribute payload');
      return `Updated attribute "${d.title}" (${d.api_slug}) on ${d.target}/${d.identifier}.`;
    } catch (error) {
      return formatFallback(
        error,
        'attributes_update#format',
        'Error formatting updated attribute'
      );
    }
  },
  execute: async (args) => ({ data: await updateSchemaAttribute(args) }),
});

const attributeOptionsCreateTool = defineSchemaWriteTool({
  name: TOOL_NAMES.ATTRIBUTE_OPTIONS_CREATE,
  destructive: false,
  idempotent: false,
  capability:
    'Create a select option on an Attio select attribute via POST /v2/{objects|lists}/{identifier}/attributes/{attribute}/options.',
  boundaries:
    'add statuses (use attribute_statuses_create for status attributes) or run in MCP_READ_ONLY_MODE.',
  constraints:
    'Requires object_configuration:read-write or list_configuration:read-write.',
  recovery: 'Check existing options with records_get_attribute_options first.',
  alternatives: ['records_get_attribute_options', 'attribute_options_update'],
  input: z.strictObject({
    target: schemaTargetSchema,
    identifier: z.string().trim().min(1).max(128),
    attribute: z.string().trim().min(1).max(128),
    title: z.string().trim().min(1).max(255),
  }),
  example: {
    target: 'objects',
    identifier: 'companies',
    attribute: 'tier',
    title: 'Enterprise',
  },
  contract: resultContract(singular(selectOptionResultDataSchema)),
  formatResult: (result: unknown) => {
    try {
      const d = (result as { data?: SelectOptionResultData })?.data;
      if (!d) throw new Error('Invalid created option payload');
      return `Created select option "${d.title}" (id: ${d.option_id}) on ${d.target}/${d.identifier}/${d.attribute}.`;
    } catch (error) {
      return formatFallback(
        error,
        'attribute_options_create#format',
        'Error formatting created select option'
      );
    }
  },
  execute: async (args) => ({ data: await createAttributeSelectOption(args) }),
});

const attributeOptionsUpdateTool = defineSchemaWriteTool({
  name: TOOL_NAMES.ATTRIBUTE_OPTIONS_UPDATE,
  destructive: true,
  idempotent: true,
  capability:
    'Update or archive a select option on an Attio select attribute via PATCH /v2/{objects|lists}/{identifier}/attributes/{attribute}/options/{option}.',
  boundaries: 'permanently delete options or run in MCP_READ_ONLY_MODE.',
  constraints:
    'Requires at least one of title or is_archived and write configuration scope.',
  recovery:
    'Check current option IDs/titles with records_get_attribute_options.',
  alternatives: ['records_get_attribute_options', 'attribute_options_create'],
  input: z.strictObject({
    target: schemaTargetSchema,
    identifier: z.string().trim().min(1).max(128),
    attribute: z.string().trim().min(1).max(128),
    option: z.string().trim().min(1).max(128),
    title: z.string().trim().min(1).max(255).optional(),
    is_archived: z.boolean().optional(),
  }),
  example: {
    target: 'objects',
    identifier: 'companies',
    attribute: 'tier',
    option: 'Enterprise',
    title: 'Strategic Enterprise',
  },
  contract: resultContract(singular(selectOptionResultDataSchema)),
  formatResult: (result: unknown) => {
    try {
      const d = (result as { data?: SelectOptionResultData })?.data;
      if (!d) throw new Error('Invalid updated option payload');
      return `Updated select option "${d.title}" (archived: ${d.is_archived}) on ${d.target}/${d.identifier}/${d.attribute}.`;
    } catch (error) {
      return formatFallback(
        error,
        'attribute_options_update#format',
        'Error formatting updated select option'
      );
    }
  },
  execute: async (args) => ({ data: await updateAttributeSelectOption(args) }),
});

const attributeStatusesCreateTool = defineSchemaWriteTool({
  name: TOOL_NAMES.ATTRIBUTE_STATUSES_CREATE,
  destructive: false,
  idempotent: false,
  capability:
    'Create a pipeline status on an Attio status attribute via POST /v2/{objects|lists}/{identifier}/attributes/{attribute}/statuses.',
  boundaries:
    'add select options (use attribute_options_create) or run in MCP_READ_ONLY_MODE.',
  constraints:
    'Requires object_configuration:read-write or list_configuration:read-write.',
  recovery: 'Check existing statuses with records_get_attribute_options first.',
  alternatives: ['records_get_attribute_options', 'attribute_statuses_update'],
  input: z.strictObject({
    target: schemaTargetSchema,
    identifier: z.string().trim().min(1).max(128),
    attribute: z.string().trim().min(1).max(128),
    title: z.string().trim().min(1).max(255),
    celebration_enabled: z.boolean().optional(),
    target_time_in_status: z.string().nullable().optional(),
  }),
  example: {
    target: 'objects',
    identifier: 'deals',
    attribute: 'stage',
    title: 'Security Review',
    celebration_enabled: false,
  },
  contract: resultContract(singular(statusResultDataSchema)),
  formatResult: (result: unknown) => {
    try {
      const d = (result as { data?: StatusResultData })?.data;
      if (!d) throw new Error('Invalid created status payload');
      return `Created status "${d.title}" (id: ${d.status_id}) on ${d.target}/${d.identifier}/${d.attribute}.`;
    } catch (error) {
      return formatFallback(
        error,
        'attribute_statuses_create#format',
        'Error formatting created status'
      );
    }
  },
  execute: async (args) => ({ data: await createAttributeStatus(args) }),
});

const attributeStatusesUpdateTool = defineSchemaWriteTool({
  name: TOOL_NAMES.ATTRIBUTE_STATUSES_UPDATE,
  destructive: true,
  idempotent: true,
  capability:
    'Update or archive a pipeline status on an Attio status attribute via PATCH /v2/{objects|lists}/{identifier}/attributes/{attribute}/statuses/{status}.',
  boundaries: 'permanently delete statuses or run in MCP_READ_ONLY_MODE.',
  constraints:
    'Requires at least one field to update and object/list configuration write scope.',
  recovery:
    'Check current status IDs/titles with records_get_attribute_options.',
  alternatives: ['records_get_attribute_options', 'attribute_statuses_create'],
  input: z.strictObject({
    target: schemaTargetSchema,
    identifier: z.string().trim().min(1).max(128),
    attribute: z.string().trim().min(1).max(128),
    status: z.string().trim().min(1).max(128),
    title: z.string().trim().min(1).max(255).optional(),
    is_archived: z.boolean().optional(),
    celebration_enabled: z.boolean().optional(),
    target_time_in_status: z.string().nullable().optional(),
  }),
  example: {
    target: 'objects',
    identifier: 'deals',
    attribute: 'stage',
    status: 'Security Review',
    celebration_enabled: true,
  },
  contract: resultContract(singular(statusResultDataSchema)),
  formatResult: (result: unknown) => {
    try {
      const d = (result as { data?: StatusResultData })?.data;
      if (!d) throw new Error('Invalid updated status payload');
      return `Updated status "${d.title}" (archived: ${d.is_archived}) on ${d.target}/${d.identifier}/${d.attribute}.`;
    } catch (error) {
      return formatFallback(
        error,
        'attribute_statuses_update#format',
        'Error formatting updated status'
      );
    }
  },
  execute: async (args) => ({ data: await updateAttributeStatus(args) }),
});

export const schemaWriteTools = [
  attributesCreateTool,
  attributesUpdateTool,
  attributeOptionsCreateTool,
  attributeOptionsUpdateTool,
  attributeStatusesCreateTool,
  attributeStatusesUpdateTool,
];
