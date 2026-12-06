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

export const FUZZY_SEARCH_DEFAULT_OBJECTS = [
  'companies',
  'people',
  'deals',
] as const;
export const FUZZY_SEARCH_MAX_LIMIT = 25;

const rawFuzzySearchMatch = z.object({
  id: z.object({
    workspace_id: z.string().optional(),
    object_id: z.string(),
    record_id: z.string(),
  }),
  record_text: z.string().nullable().optional(),
  record_image: z.string().nullable().optional(),
  object_slug: z.string().nullable().optional(),
  domains: z.array(z.string()).optional(),
  email_addresses: z.array(z.string()).optional(),
  phone_numbers: z.array(z.string()).optional(),
});

const rawFuzzySearchResponse = z.object({
  data: z.array(rawFuzzySearchMatch),
});

export const fuzzySearchRecordData = z.strictObject({
  record_id: z.string(),
  object_id: z.string(),
  workspace_id: z.string().nullable(),
  object_slug: z.string().nullable(),
  record_text: z.string().nullable(),
  record_image: z.string().nullable(),
  domains: z.array(z.string()),
  email_addresses: z.array(z.string()),
  phone_numbers: z.array(z.string()),
});

export type FuzzySearchRecordData = z.infer<typeof fuzzySearchRecordData>;

export interface SearchRecordsFuzzyParams {
  query: string;
  objects?: string[];
  limit?: number;
}

const fuzzySearchErrors: Record<number, string | undefined> = {
  400: 'Attio rejected the fuzzy search request. Check query, objects, and limit (1-25) before retrying.',
  422: 'Attio rejected the fuzzy search request. Check query, objects, and limit (1-25) before retrying.',
  401: 'Attio rejected this credential. Reconnect with a valid credential.',
  403: 'Attio denied this search. Check record_permission:read and object_configuration:read scopes.',
  404: 'One or more requested objects could not be found. Use objects_list to discover valid object slugs.',
  429: 'Attio rate-limited this search. Retry shortly.',
};

/**
 * Cross-object fuzzy search via POST /v2/objects/records/search.
 */
export async function searchRecordsFuzzy(
  params: SearchRecordsFuzzyParams
): Promise<{ data: FuzzySearchRecordData[] }> {
  const query = params.query.trim();
  if (!query) {
    throw new ObjectReadError(400, 'Search query cannot be empty.');
  }

  const objects = (
    params.objects && params.objects.length > 0
      ? params.objects
      : [...FUZZY_SEARCH_DEFAULT_OBJECTS]
  ).map(assertValidObjectIdentifier);

  const limit = Math.min(
    Math.max(params.limit ?? 10, 1),
    FUZZY_SEARCH_MAX_LIMIT
  );

  const client = createAttioClient({
    bypassCache: true,
    interceptors: { enableDiagnostics: false },
  });

  let rawResponse: unknown;
  try {
    const response = await callWithRetry(
      () =>
        client.post<unknown>('/objects/records/search', {
          query,
          objects,
          request_as: { type: 'workspace' },
          limit,
        }),
      undefined,
      { uncertainMutation: false }
    );
    rawResponse = response.data;
  } catch (error) {
    const status = resolveHttpStatus(error);
    const message =
      status === undefined ? undefined : fuzzySearchErrors[status];
    throw new ObjectReadError(
      status ?? 502,
      message ?? 'Attio could not complete the fuzzy search. Retry later.'
    );
  }

  const parsed = parseUpstream(rawFuzzySearchResponse, rawResponse);
  return {
    data: parsed.data.map((item) => ({
      record_id: item.id.record_id,
      object_id: item.id.object_id,
      workspace_id: item.id.workspace_id ?? null,
      object_slug: item.object_slug ?? null,
      record_text: item.record_text ?? null,
      record_image: item.record_image ?? null,
      domains: item.domains ?? [],
      email_addresses: item.email_addresses ?? [],
      phone_numbers: item.phone_numbers ?? [],
    })),
  };
}
