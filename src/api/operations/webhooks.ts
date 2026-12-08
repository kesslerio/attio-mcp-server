/**
 * Attio REST v2 Webhooks CRUD operations (`/v2/webhooks`, #1427).
 *
 * Wraps list, get, create, update, and delete with UUID pre-validation,
 * HTTPS target URL validation, and secret redaction in summaries/logs.
 */

import { z } from 'zod';
import { getLazyAttioClient } from '@/api/lazy-client.js';
import { isValidUUID } from '@/utils/validation/uuid-validation.js';

export class WebhookOperationError extends Error {
  readonly status: number;
  readonly statusCode: number;
  constructor(status: number, message: string) {
    super(message);
    this.name = 'WebhookOperationError';
    this.status = status;
    this.statusCode = status;
  }
}

export const webhookSubscriptionSchema = z.strictObject({
  event_type: z
    .string()
    .trim()
    .min(1)
    .max(128)
    .describe(
      'Attio webhook event type (e.g. "record.created", "record.updated", "note.created", "task.created").'
    ),
  filter: z
    .record(z.string(), z.unknown())
    .nullable()
    .optional()
    .describe(
      'Optional Attio subscription filter object (or null for all events of this type).'
    ),
});

export const webhookItemSchema = z.strictObject({
  webhook_id: z.string(),
  target_url: z.string(),
  status: z.string(),
  subscriptions: z.array(
    z.strictObject({
      event_type: z.string(),
      filter: z.record(z.string(), z.unknown()).nullable(),
    })
  ),
  created_at: z.string().nullable(),
  has_secret: z.boolean(),
});

export const webhookListDataSchema = z.strictObject({
  webhooks: z.array(webhookItemSchema),
  count: z.number().int().nonnegative(),
  offset: z.number().int().nonnegative(),
  limit: z.number().int().positive(),
  has_more: z.boolean(),
});

export const webhookDeleteDataSchema = z.strictObject({
  webhook_id: z.string(),
  deleted: z.literal(true),
});

export type WebhookSubscriptionInput = z.infer<
  typeof webhookSubscriptionSchema
>;
export type WebhookItemData = z.infer<typeof webhookItemSchema>;
export type WebhookListData = z.infer<typeof webhookListDataSchema>;
export type WebhookDeleteData = z.infer<typeof webhookDeleteDataSchema>;

function assertWebhookId(webhookId: string): void {
  if (!isValidUUID(webhookId)) {
    throw new WebhookOperationError(
      400,
      `Invalid webhook_id "${webhookId}". Expected a valid UUID.`
    );
  }
}

function assertHttpsTargetUrl(targetUrl: string): void {
  let parsed: URL;
  try {
    parsed = new URL(targetUrl);
  } catch {
    throw new WebhookOperationError(
      400,
      `Invalid target_url "${targetUrl}". Expected a valid HTTPS URL.`
    );
  }
  if (parsed.protocol !== 'https:') {
    throw new WebhookOperationError(
      400,
      `Webhook target_url must use https:// (got "${parsed.protocol}").`
    );
  }
}

function normalizeWebhook(raw: Record<string, unknown>): WebhookItemData {
  const idObj = raw.id as Record<string, unknown> | string | undefined;
  const webhookId =
    typeof idObj === 'string'
      ? idObj
      : typeof idObj?.webhook_id === 'string'
        ? idObj.webhook_id
        : '';

  const rawSubs = Array.isArray(raw.subscriptions) ? raw.subscriptions : [];
  const subscriptions = rawSubs
    .filter(
      (s): s is Record<string, unknown> =>
        Boolean(s) && typeof s === 'object' && !Array.isArray(s)
    )
    .map((s) => ({
      event_type: typeof s.event_type === 'string' ? s.event_type : 'unknown',
      filter:
        s.filter && typeof s.filter === 'object' && !Array.isArray(s.filter)
          ? (s.filter as Record<string, unknown>)
          : null,
    }));

  return {
    webhook_id: webhookId,
    target_url: typeof raw.target_url === 'string' ? raw.target_url : '',
    status: typeof raw.status === 'string' ? raw.status : 'unknown',
    subscriptions,
    created_at: typeof raw.created_at === 'string' ? raw.created_at : null,
    // Never echo raw signing secrets into logs or LLM context; expose presence only.
    has_secret: typeof raw.secret === 'string' && raw.secret.length > 0,
  };
}

export async function listWebhooks(
  limit = 50,
  offset = 0
): Promise<WebhookListData> {
  const client = getLazyAttioClient();
  const response = await client.get('/webhooks', { params: { limit, offset } });
  const rawList = Array.isArray(response?.data?.data)
    ? (response.data.data as Record<string, unknown>[])
    : [];
  const webhooks = rawList.map(normalizeWebhook);
  return {
    webhooks,
    count: webhooks.length,
    offset,
    limit,
    has_more: webhooks.length >= limit,
  };
}

export async function getWebhook(webhookId: string): Promise<WebhookItemData> {
  assertWebhookId(webhookId);
  const client = getLazyAttioClient();
  const response = await client.get(
    `/webhooks/${encodeURIComponent(webhookId)}`
  );
  const raw = (response?.data?.data ?? {}) as Record<string, unknown>;
  return normalizeWebhook(raw);
}

export async function createWebhook(params: {
  target_url: string;
  subscriptions: WebhookSubscriptionInput[];
}): Promise<WebhookItemData> {
  assertHttpsTargetUrl(params.target_url);
  const client = getLazyAttioClient();
  const response = await client.post('/webhooks', {
    data: {
      target_url: params.target_url,
      subscriptions: params.subscriptions.map((s) => ({
        event_type: s.event_type,
        filter: s.filter ?? null,
      })),
    },
  });
  const raw = (response?.data?.data ?? {}) as Record<string, unknown>;
  return normalizeWebhook(raw);
}

export async function updateWebhook(params: {
  webhook_id: string;
  target_url?: string;
  subscriptions?: WebhookSubscriptionInput[];
}): Promise<WebhookItemData> {
  assertWebhookId(params.webhook_id);
  if (params.target_url === undefined && params.subscriptions === undefined) {
    throw new WebhookOperationError(
      400,
      'Provide at least one field to update: target_url or subscriptions.'
    );
  }
  if (params.target_url !== undefined) {
    assertHttpsTargetUrl(params.target_url);
  }
  const data: Record<string, unknown> = {};
  if (params.target_url !== undefined) data.target_url = params.target_url;
  if (params.subscriptions !== undefined) {
    data.subscriptions = params.subscriptions.map((s) => ({
      event_type: s.event_type,
      filter: s.filter ?? null,
    }));
  }

  const client = getLazyAttioClient();
  const response = await client.patch(
    `/webhooks/${encodeURIComponent(params.webhook_id)}`,
    { data }
  );
  const raw = (response?.data?.data ?? {}) as Record<string, unknown>;
  return normalizeWebhook(raw);
}

export async function deleteWebhook(
  webhookId: string
): Promise<WebhookDeleteData> {
  assertWebhookId(webhookId);
  const client = getLazyAttioClient();
  await client.delete(`/webhooks/${encodeURIComponent(webhookId)}`);
  return { webhook_id: webhookId, deleted: true };
}
