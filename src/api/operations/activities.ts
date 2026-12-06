import { z } from 'zod';
import { createAttioClient } from '@/api/attio-client.js';
import { callWithRetry } from '@/api/operations/retry.js';
import { getErrorStatus } from '@/utils/error-utilities.js';
import { isValidUUID } from '@/utils/validation/uuid-validation.js';

const UNSAFE_IDENTIFIER_PATTERN = /[/?#\\]|\.\./;

const rawActivity = z.object({
  id: z.object({
    workspace_id: z.string().optional(),
    activity_id: z.string().optional(),
    object_id: z.string().optional(),
  }),
  api_slug: z.string().nullable().optional(),
  singular_noun: z.string().nullable().optional(),
  plural_noun: z.string().nullable().optional(),
  created_at: z.string().nullable().optional(),
});

const rawActivityList = z.object({
  data: z.array(rawActivity),
});

const rawActivityAttribute = z.object({
  id: z
    .object({
      attribute_id: z.string().optional(),
    })
    .optional(),
  api_slug: z.string().optional(),
  title: z.string().nullable().optional(),
  type: z.string().nullable().optional(),
  is_required: z.boolean().optional(),
  is_multiselect: z.boolean().optional(),
  is_writable: z.boolean().optional(),
  is_archived: z.boolean().optional(),
});

const rawActivityAttributeList = z.object({
  data: z.array(rawActivityAttribute),
});

const rawActivityRecord = z.object({
  id: z.object({
    workspace_id: z.string().optional(),
    activity_id: z.string().optional(),
    object_id: z.string().optional(),
    record_id: z.string(),
  }),
  created_at: z.string().nullable().optional(),
  values: z.record(z.string(), z.json()).optional(),
});

const rawActivityRecordList = z.object({
  data: z.array(rawActivityRecord),
});

const rawActivityRecordDetail = z.object({
  data: rawActivityRecord,
});

export const activityData = z.strictObject({
  activity_id: z.string(),
  workspace_id: z.string().nullable(),
  api_slug: z.string().nullable(),
  singular_noun: z.string().nullable(),
  plural_noun: z.string().nullable(),
  created_at: z.string().nullable(),
});

export const activityAttributeData = z.strictObject({
  attribute_id: z.string().nullable(),
  api_slug: z.string(),
  title: z.string().nullable(),
  type: z.string().nullable(),
  is_required: z.boolean(),
  is_multiselect: z.boolean(),
  is_writable: z.boolean(),
  is_archived: z.boolean(),
});

export const activityRecordData = z.strictObject({
  record_id: z.string(),
  activity_id: z.string().nullable(),
  workspace_id: z.string().nullable(),
  created_at: z.string().nullable(),
  values: z.record(z.string(), z.json()),
});

export type ActivityData = z.infer<typeof activityData>;
export type ActivityAttributeData = z.infer<typeof activityAttributeData>;
export type ActivityRecordData = z.infer<typeof activityRecordData>;

export interface QueryActivityRecordsParams {
  filter?: Record<string, unknown>;
  sorts?: Array<Record<string, unknown>>;
  limit?: number;
  offset?: number;
}

/**
 * Authored wire-safe error for Attio Activities API operations.
 * Never echoes raw upstream bodies, tokens, or caller values.
 */
export class ActivityOperationError extends Error {
  constructor(
    readonly status: number,
    message: string
  ) {
    super(message);
    this.name = 'ActivityOperationError';
  }
}

function assertValidActivityIdentifier(value: string): string {
  const trimmed = value.trim();
  if (!trimmed || UNSAFE_IDENTIFIER_PATTERN.test(trimmed)) {
    throw new ActivityOperationError(
      400,
      'Invalid activity identifier. Provide an activity API slug or UUID.'
    );
  }
  return trimmed;
}

function assertValidUuid(value: string, fieldName: string): string {
  const trimmed = value.trim();
  if (!isValidUUID(trimmed)) {
    throw new ActivityOperationError(
      400,
      `Invalid ${fieldName}. Provide a valid UUID.`
    );
  }
  return trimmed.toLowerCase();
}

function parseUpstream<T>(schema: z.ZodType<T>, value: unknown): T {
  const result = schema.safeParse(value);
  if (!result.success) {
    throw new ActivityOperationError(
      502,
      'Attio returned unexpected activity data. Retry later.'
    );
  }
  return result.data;
}

function normalizeActivity(raw: z.infer<typeof rawActivity>): ActivityData {
  return {
    activity_id: raw.id.activity_id ?? raw.id.object_id ?? raw.api_slug ?? '',
    workspace_id: raw.id.workspace_id ?? null,
    api_slug: raw.api_slug ?? null,
    singular_noun: raw.singular_noun ?? null,
    plural_noun: raw.plural_noun ?? null,
    created_at: raw.created_at ?? null,
  };
}

function normalizeAttribute(
  raw: z.infer<typeof rawActivityAttribute>
): ActivityAttributeData {
  return {
    attribute_id: raw.id?.attribute_id ?? null,
    api_slug: raw.api_slug ?? raw.id?.attribute_id ?? 'unknown',
    title: raw.title ?? null,
    type: raw.type ?? null,
    is_required: raw.is_required ?? false,
    is_multiselect: raw.is_multiselect ?? false,
    is_writable: raw.is_writable ?? true,
    is_archived: raw.is_archived ?? false,
  };
}

function normalizeRecord(
  raw: z.infer<typeof rawActivityRecord>
): ActivityRecordData {
  return {
    record_id: raw.id.record_id,
    activity_id: raw.id.activity_id ?? raw.id.object_id ?? null,
    workspace_id: raw.id.workspace_id ?? null,
    created_at: raw.created_at ?? null,
    values: raw.values ?? {},
  };
}

function resolveStatus(error: unknown): number | undefined {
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

const readErrors: Record<number, string | undefined> = {
  400: 'Attio rejected the activity lookup. Check the activity slug, record_id, or query parameters.',
  422: 'Attio rejected the activity lookup. Check the activity slug, record_id, or query parameters.',
  401: 'Attio rejected this credential. Reconnect with a valid credential.',
  403: 'Attio denied this activity lookup. Check object_configuration:read and record_permission:read scopes.',
  404: 'Attio could not find the requested activity or activity record. Use activities_list to discover valid slugs.',
  429: 'Attio rate-limited this activity lookup. Retry shortly.',
};

const writeErrors: Record<number, string | undefined> = {
  400: 'Attio rejected the activity write. Check attribute slugs and value formats via activities_get_attributes.',
  422: 'Attio rejected the activity write. Check attribute slugs and value formats via activities_get_attributes.',
  401: 'Attio rejected this credential. Reconnect with a valid credential.',
  403: 'Attio denied this activity write. Check record_permission:read-write and object_configuration:read scopes.',
  404: 'Attio could not find the target activity or activity record. Check the activity slug and record_id.',
  429: 'Attio rate-limited this activity write. Retry shortly.',
};

async function readActivityEndpoint(
  method: 'get' | 'post',
  path: string,
  body?: Record<string, unknown>
): Promise<unknown> {
  const client = createAttioClient({
    bypassCache: true,
    interceptors: { enableDiagnostics: false },
  });
  try {
    const response = await callWithRetry(
      () =>
        method === 'get'
          ? client.get<unknown>(path)
          : client.post<unknown>(path, body),
      undefined,
      { uncertainMutation: false }
    );
    return response.data;
  } catch (error) {
    const status = resolveStatus(error);
    const message = status === undefined ? undefined : readErrors[status];
    throw new ActivityOperationError(
      status ?? 502,
      message ?? 'Attio could not complete the activity lookup. Retry later.'
    );
  }
}

async function mutateActivityEndpoint(
  method: 'post' | 'patch' | 'put',
  path: string,
  body: Record<string, unknown>,
  params?: Record<string, unknown>
): Promise<unknown> {
  // Never auto-retry uncertain mutations (P1).
  const client = createAttioClient({
    bypassCache: true,
    interceptors: { enableDiagnostics: false },
  });
  try {
    const response =
      method === 'post'
        ? await client.post<unknown>(path, body)
        : method === 'patch'
          ? await client.patch<unknown>(path, body)
          : await client.put<unknown>(path, body, { params });
    return response.data;
  } catch (error) {
    const status = resolveStatus(error);
    const message = status === undefined ? undefined : writeErrors[status];
    throw new ActivityOperationError(
      status ?? 502,
      message ??
        'Attio could not complete the activity write. Verify state before retrying.'
    );
  }
}

export async function listActivities(): Promise<{ data: ActivityData[] }> {
  const parsed = parseUpstream(
    rawActivityList,
    await readActivityEndpoint('get', '/activities')
  );
  return { data: parsed.data.map(normalizeActivity) };
}

export async function getActivityAttributes(
  activity: string
): Promise<{ data: ActivityAttributeData[] }> {
  const normalized = assertValidActivityIdentifier(activity);
  const parsed = parseUpstream(
    rawActivityAttributeList,
    await readActivityEndpoint(
      'get',
      `/activities/${encodeURIComponent(normalized)}/attributes`
    )
  );
  return { data: parsed.data.map(normalizeAttribute) };
}

export async function queryActivityRecords(
  activity: string,
  params: QueryActivityRecordsParams = {}
): Promise<{ data: ActivityRecordData[] }> {
  const normalized = assertValidActivityIdentifier(activity);
  const body: Record<string, unknown> = {};
  if (params.filter !== undefined) body.filter = params.filter;
  if (params.sorts !== undefined) body.sorts = params.sorts;
  if (params.limit !== undefined) body.limit = params.limit;
  if (params.offset !== undefined) body.offset = params.offset;

  const parsed = parseUpstream(
    rawActivityRecordList,
    await readActivityEndpoint(
      'post',
      `/activities/${encodeURIComponent(normalized)}/records/query`,
      body
    )
  );
  return { data: parsed.data.map(normalizeRecord) };
}

export async function getActivityRecord(
  activity: string,
  recordId: string
): Promise<{ data: ActivityRecordData }> {
  const normalized = assertValidActivityIdentifier(activity);
  const id = assertValidUuid(recordId, 'record_id');
  const parsed = parseUpstream(
    rawActivityRecordDetail,
    await readActivityEndpoint(
      'get',
      `/activities/${encodeURIComponent(normalized)}/records/${id}`
    )
  );
  return { data: normalizeRecord(parsed.data) };
}

export async function createActivityRecord(
  activity: string,
  values: Record<string, unknown>
): Promise<{ data: ActivityRecordData }> {
  const normalized = assertValidActivityIdentifier(activity);
  const parsed = parseUpstream(
    rawActivityRecordDetail,
    await mutateActivityEndpoint(
      'post',
      `/activities/${encodeURIComponent(normalized)}/records`,
      { data: { values } }
    )
  );
  return { data: normalizeRecord(parsed.data) };
}

export async function updateActivityRecord(
  activity: string,
  recordId: string,
  values: Record<string, unknown>
): Promise<{ data: ActivityRecordData }> {
  const normalized = assertValidActivityIdentifier(activity);
  const id = assertValidUuid(recordId, 'record_id');
  const parsed = parseUpstream(
    rawActivityRecordDetail,
    await mutateActivityEndpoint(
      'patch',
      `/activities/${encodeURIComponent(normalized)}/records/${id}`,
      { data: { values } }
    )
  );
  return { data: normalizeRecord(parsed.data) };
}

export async function upsertActivityRecord(
  activity: string,
  matchingAttribute: string,
  values: Record<string, unknown>
): Promise<{ data: ActivityRecordData }> {
  const normalized = assertValidActivityIdentifier(activity);
  const attr = matchingAttribute.trim();
  if (!attr || UNSAFE_IDENTIFIER_PATTERN.test(attr)) {
    throw new ActivityOperationError(
      400,
      'Invalid matching_attribute. Provide a valid attribute API slug or UUID.'
    );
  }
  const parsed = parseUpstream(
    rawActivityRecordDetail,
    await mutateActivityEndpoint(
      'put',
      `/activities/${encodeURIComponent(normalized)}/records`,
      { data: { values } },
      { matching_attribute: attr }
    )
  );
  return { data: normalizeRecord(parsed.data) };
}
