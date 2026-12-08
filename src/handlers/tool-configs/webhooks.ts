import type { Tool } from '@modelcontextprotocol/server';
import { z } from 'zod';
import {
  createWebhook,
  deleteWebhook,
  getWebhook,
  listWebhooks,
  updateWebhook,
  webhookDeleteDataSchema,
  webhookItemSchema,
  webhookListDataSchema,
  WebhookOperationError,
  webhookSubscriptionSchema,
  type WebhookDeleteData,
  type WebhookItemData,
  type WebhookListData,
} from '@/api/operations/webhooks.js';
import { TOOL_NAMES } from '@/constants/tool-names.js';
import type { ToolConfig } from '@/handlers/tool-types.js';
import { defineOperationTool } from '@/handlers/tools/operation-descriptor.js';
import { resultContract, singular } from '@/handlers/tools/result-schemas.js';
import { createErrorResult } from '@/utils/error-handler.js';

const webhookExampleId = 'c3d4e5f6-1234-4567-89ab-cdef01234567';

function parseArgs<T>(schema: z.ZodType<T>, args: unknown): T {
  const result = schema.safeParse(args);
  if (result.success) return result.data;
  const field = result.error.issues[0]?.path[0];
  throw new WebhookOperationError(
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

function defineWebhookTool<T>({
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
        resourceTypes: ['webhooks'],
        customObjectSlugs: false,
        authRequired: true,
        readOnly,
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

function summarizeWebhook(w: WebhookItemData): string {
  const events = w.subscriptions.map((s) => s.event_type).join(', ') || 'none';
  return `${w.webhook_id} (${w.status}) -> ${w.target_url} [events: ${events}]`;
}

const webhooksListTool = defineWebhookTool({
  name: TOOL_NAMES.WEBHOOKS_LIST,
  action: 'read',
  readOnly: true,
  destructive: false,
  idempotent: true,
  capability: 'List Attio workspace webhooks via GET /v2/webhooks.',
  boundaries: 'create, modify, or delete webhooks, or expose signing secrets.',
  constraints:
    'Requires webhook:read scope. Signing secrets are never returned.',
  recovery: 'Check webhook:read scope if 403 is returned.',
  alternatives: ['webhooks_get', 'webhooks_create'],
  input: z.strictObject({
    limit: z.number().int().min(1).max(100).default(50),
    offset: z.number().int().min(0).default(0),
  }),
  example: { limit: 25, offset: 0 },
  contract: resultContract(singular(webhookListDataSchema)),
  formatResult: (result: unknown) => {
    try {
      const data = (result as { data?: WebhookListData })?.data;
      if (!data) throw new Error('Invalid webhooks list payload');
      if (data.webhooks.length === 0) return 'Found 0 webhooks.';
      const lines = [
        `Found ${data.count} webhook(s) (offset ${data.offset}${data.has_more ? ', more available' : ''}):`,
        ...data.webhooks.map((w, i) => `${i + 1}. ${summarizeWebhook(w)}`),
      ];
      return lines.join('\n');
    } catch (error) {
      return formatFallback(
        error,
        'webhooks_list#format',
        'Error formatting webhooks list'
      );
    }
  },
  execute: async ({ limit, offset }) => ({
    data: await listWebhooks(limit, offset),
  }),
});

const webhooksGetTool = defineWebhookTool({
  name: TOOL_NAMES.WEBHOOKS_GET,
  action: 'read',
  readOnly: true,
  destructive: false,
  idempotent: true,
  capability:
    'Get a single Attio webhook by UUID via GET /v2/webhooks/{webhook_id}.',
  boundaries: 'modify webhooks or expose signing secrets.',
  constraints:
    'Pre-validates webhook_id as a UUID. Requires webhook:read scope.',
  recovery: 'Use webhooks_list to discover valid webhook UUIDs.',
  alternatives: ['webhooks_list', 'webhooks_update'],
  input: z.strictObject({
    webhook_id: z.string().trim().min(1).describe('Webhook UUID.'),
  }),
  example: { webhook_id: webhookExampleId },
  contract: resultContract(singular(webhookItemSchema)),
  formatResult: (result: unknown) => {
    try {
      const data = (result as { data?: WebhookItemData })?.data;
      if (!data) throw new Error('Invalid webhook payload');
      return `Webhook ${summarizeWebhook(data)}`;
    } catch (error) {
      return formatFallback(
        error,
        'webhooks_get#format',
        'Error formatting webhook details'
      );
    }
  },
  execute: async ({ webhook_id }) => ({ data: await getWebhook(webhook_id) }),
});

const webhooksCreateTool = defineWebhookTool({
  name: TOOL_NAMES.WEBHOOKS_CREATE,
  action: 'write',
  readOnly: false,
  destructive: false,
  idempotent: false,
  capability: 'Create an Attio webhook subscription via POST /v2/webhooks.',
  boundaries: 'accept non-HTTPS target URLs or echo raw signing secrets.',
  constraints:
    'Requires webhook:read-write scope and an https:// target_url. Never auto-retried on uncertain failure.',
  recovery:
    'Check webhooks_list before retrying after an uncertain network error.',
  alternatives: ['webhooks_list', 'webhooks_update'],
  input: z.strictObject({
    target_url: z
      .string()
      .trim()
      .min(1)
      .max(2048)
      .describe('HTTPS endpoint URL to receive Attio webhook events.'),
    subscriptions: z
      .array(webhookSubscriptionSchema)
      .min(1)
      .max(50)
      .describe('Event subscriptions for this webhook.'),
  }),
  example: {
    target_url: 'https://example.com/webhooks/attio',
    subscriptions: [{ event_type: 'record.created', filter: null }],
  },
  contract: resultContract(singular(webhookItemSchema)),
  formatResult: (result: unknown) => {
    try {
      const data = (result as { data?: WebhookItemData })?.data;
      if (!data) throw new Error('Invalid created webhook payload');
      const secretNote = data.has_secret ? ' (signing secret redacted)' : '';
      return `Created webhook ${summarizeWebhook(data)}${secretNote}`;
    } catch (error) {
      return formatFallback(
        error,
        'webhooks_create#format',
        'Error formatting created webhook'
      );
    }
  },
  execute: async (args) => ({ data: await createWebhook(args) }),
});

const webhooksUpdateTool = defineWebhookTool({
  name: TOOL_NAMES.WEBHOOKS_UPDATE,
  action: 'write',
  readOnly: false,
  destructive: true,
  idempotent: true,
  capability:
    'Update an Attio webhook target URL or subscriptions via PATCH /v2/webhooks/{webhook_id}.',
  boundaries: 'delete webhooks or accept non-HTTPS target URLs.',
  constraints:
    'Pre-validates webhook_id as UUID. Requires webhook:read-write scope and at least one of target_url or subscriptions.',
  recovery: 'Inspect current webhook configuration with webhooks_get first.',
  alternatives: ['webhooks_get', 'webhooks_delete'],
  input: z.strictObject({
    webhook_id: z.string().trim().min(1).describe('Webhook UUID.'),
    target_url: z
      .string()
      .trim()
      .min(1)
      .max(2048)
      .optional()
      .describe('Updated HTTPS endpoint URL.'),
    subscriptions: z
      .array(webhookSubscriptionSchema)
      .min(1)
      .max(50)
      .optional()
      .describe('Replacement list of event subscriptions.'),
  }),
  example: {
    webhook_id: webhookExampleId,
    target_url: 'https://example.com/webhooks/attio-v2',
  },
  contract: resultContract(singular(webhookItemSchema)),
  formatResult: (result: unknown) => {
    try {
      const data = (result as { data?: WebhookItemData })?.data;
      if (!data) throw new Error('Invalid updated webhook payload');
      return `Updated webhook ${summarizeWebhook(data)}`;
    } catch (error) {
      return formatFallback(
        error,
        'webhooks_update#format',
        'Error formatting updated webhook'
      );
    }
  },
  execute: async (args) => ({ data: await updateWebhook(args) }),
});

const webhooksDeleteTool = defineWebhookTool({
  name: TOOL_NAMES.WEBHOOKS_DELETE,
  action: 'write',
  readOnly: false,
  destructive: true,
  idempotent: true,
  capability:
    'Delete an Attio webhook by UUID via DELETE /v2/webhooks/{webhook_id}.',
  boundaries: 'restore deleted webhooks or bypass MCP_DISABLE_DELETES.',
  constraints:
    'Pre-validates webhook_id as UUID. Blocked when MCP_READ_ONLY_MODE or MCP_DISABLE_DELETES is enabled.',
  recovery: 'Verify webhook_id with webhooks_list before deleting.',
  alternatives: ['webhooks_list', 'webhooks_update'],
  input: z.strictObject({
    webhook_id: z.string().trim().min(1).describe('Webhook UUID to delete.'),
  }),
  example: { webhook_id: webhookExampleId },
  contract: resultContract(singular(webhookDeleteDataSchema)),
  formatResult: (result: unknown) => {
    try {
      const data = (result as { data?: WebhookDeleteData })?.data;
      if (!data) throw new Error('Invalid deleted webhook payload');
      return `Deleted webhook ${data.webhook_id}.`;
    } catch (error) {
      return formatFallback(
        error,
        'webhooks_delete#format',
        'Error formatting deleted webhook'
      );
    }
  },
  execute: async ({ webhook_id }) => ({
    data: await deleteWebhook(webhook_id),
  }),
});

export const webhookTools = [
  webhooksListTool,
  webhooksGetTool,
  webhooksCreateTool,
  webhooksUpdateTool,
  webhooksDeleteTool,
];
