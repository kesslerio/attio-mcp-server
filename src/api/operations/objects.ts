import { z } from 'zod';
import { createAttioClient } from '@/api/attio-client.js';
import { callWithRetry } from '@/api/operations/retry.js';
import { getErrorStatus } from '@/utils/error-utilities.js';

const rawObject = z.object({
  id: z.object({
    workspace_id: z.string().optional(),
    object_id: z.string(),
  }),
  api_slug: z.string().nullable().optional(),
  singular_noun: z.string().nullable().optional(),
  plural_noun: z.string().nullable().optional(),
  created_at: z.string().nullable().optional(),
});

const rawObjectList = z.object({
  data: z.array(rawObject),
});

const rawObjectDetail = z.object({
  data: rawObject,
});

export const objectData = z.strictObject({
  object_id: z.string(),
  workspace_id: z.string().nullable(),
  api_slug: z.string().nullable(),
  singular_noun: z.string().nullable(),
  plural_noun: z.string().nullable(),
  created_at: z.string().nullable(),
});

export type ObjectData = z.infer<typeof objectData>;

/**
 * Authored wire-safe error for object discovery lookups.
 * Never echoes raw upstream bodies, tokens, or caller values.
 */
export class ObjectReadError extends Error {
  constructor(
    readonly status: number,
    message: string
  ) {
    super(message);
    this.name = 'ObjectReadError';
  }
}

export function normalizeObject(raw: z.infer<typeof rawObject>): ObjectData {
  return {
    object_id: raw.id.object_id,
    workspace_id: raw.id.workspace_id ?? null,
    api_slug: raw.api_slug ?? null,
    singular_noun: raw.singular_noun ?? null,
    plural_noun: raw.plural_noun ?? null,
    created_at: raw.created_at ?? null,
  };
}

function parseUpstream<T>(schema: z.ZodType<T>, value: unknown): T {
  const result = schema.safeParse(value);
  if (!result.success) {
    throw new ObjectReadError(
      502,
      'Attio returned unexpected object metadata. Retry later.'
    );
  }
  return result.data;
}

const invalidLookup =
  'Attio rejected the object lookup. Check the object slug or ID before retrying.';
const lookupErrors: Record<number, string | undefined> = {
  400: invalidLookup,
  422: invalidLookup,
  401: 'Attio rejected this credential. Reconnect with a valid credential.',
  403: 'Attio denied this lookup. Check the required read scope (object_configuration:read) and workspace access.',
  404: 'Attio could not find the requested object. Check the object slug or ID and try objects_list.',
  429: 'Attio rate-limited this lookup. Retry shortly.',
};

function resolveHttpStatus(error: unknown): number | undefined {
  const fromUtil = getErrorStatus(error);
  if (fromUtil !== undefined) return fromUtil;
  if (error && typeof error === 'object' && 'response' in error) {
    const resp = (error as { response?: { status?: unknown } }).response;
    if (typeof resp?.status === 'number' && Number.isFinite(resp.status)) {
      return resp.status;
    }
  }
  return undefined;
}

async function getObjectEndpoint(path: string): Promise<unknown> {
  const client = createAttioClient({
    bypassCache: true,
    interceptors: { enableDiagnostics: false },
  });
  try {
    const response = await callWithRetry(
      () => client.get<unknown>(path),
      undefined,
      { uncertainMutation: false }
    );
    return response.data;
  } catch (error) {
    const status = resolveHttpStatus(error);
    const message = status === undefined ? undefined : lookupErrors[status];
    throw new ObjectReadError(
      status ?? 502,
      message ?? 'Attio could not complete the object lookup. Retry later.'
    );
  }
}

const UNSAFE_IDENTIFIER_PATTERN = /[/?#\\]|\.\./;

export function assertValidObjectIdentifier(value: string): string {
  const trimmed = value.trim();
  if (!trimmed || UNSAFE_IDENTIFIER_PATTERN.test(trimmed)) {
    throw new ObjectReadError(
      400,
      'Invalid object identifier. Provide an object API slug or UUID.'
    );
  }
  return trimmed;
}

/**
 * List all standard and custom objects in the workspace via GET /v2/objects.
 */
export async function listObjects(): Promise<{ data: ObjectData[] }> {
  const parsed = parseUpstream(
    rawObjectList,
    await getObjectEndpoint('/objects')
  );
  return {
    data: parsed.data.map(normalizeObject),
  };
}

/**
 * Get metadata for a single object by API slug or UUID via GET /v2/objects/{object}.
 */
export async function getObject(
  objectIdentifier: string
): Promise<{ data: ObjectData }> {
  const normalized = assertValidObjectIdentifier(objectIdentifier);
  const parsed = parseUpstream(
    rawObjectDetail,
    await getObjectEndpoint(`/objects/${encodeURIComponent(normalized)}`)
  );
  return {
    data: normalizeObject(parsed.data),
  };
}
