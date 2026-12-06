import { z } from 'zod';
import { createAttioClient } from '@/api/attio-client.js';
import { callWithRetry } from '@/api/operations/retry.js';
import { getErrorStatus } from '@/utils/error-utilities.js';
import { isValidUUID } from '@/utils/validation/uuid-validation.js';

const UNSAFE_IDENTIFIER_PATTERN = /[/?#\\]|\.\./;

export type ViewTarget = 'objects' | 'lists';

const rawView = z
  .object({
    id: z.object({
      workspace_id: z.string().optional(),
      view_id: z.string(),
      object_id: z.string().optional(),
      list_id: z.string().optional(),
    }),
    title: z.string().nullable().optional(),
    name: z.string().nullable().optional(),
    view_type: z.string().nullable().optional(),
    type: z.string().nullable().optional(),
    filter: z.record(z.string(), z.json()).nullable().optional(),
    sorts: z.array(z.record(z.string(), z.json())).nullable().optional(),
    created_at: z.string().nullable().optional(),
    updated_at: z.string().nullable().optional(),
  })
  .passthrough();

const rawViewList = z.object({
  data: z.array(rawView),
});

const rawViewDetail = z.object({
  data: rawView,
});

export const viewData = z.strictObject({
  view_id: z.string(),
  workspace_id: z.string().nullable(),
  target: z.enum(['objects', 'lists']),
  parent_id: z.string().nullable(),
  title: z.string().nullable(),
  view_type: z.string().nullable(),
  filter: z.record(z.string(), z.json()).nullable(),
  sorts: z.array(z.record(z.string(), z.json())),
  created_at: z.string().nullable(),
  updated_at: z.string().nullable(),
});

export const viewDeleteData = z.strictObject({
  view_id: z.string(),
  deleted: z.literal(true),
});

export type ViewData = z.infer<typeof viewData>;
export type ViewDeleteData = z.infer<typeof viewDeleteData>;

export interface CreateViewParams {
  title: string;
  view_type?: string;
  filter?: Record<string, unknown>;
  sorts?: Array<Record<string, unknown>>;
}

export interface UpdateViewParams {
  title?: string;
  filter?: Record<string, unknown> | null;
  sorts?: Array<Record<string, unknown>>;
}

/**
 * Authored wire-safe error for Attio Saved Views API operations.
 * Never echoes raw upstream bodies, tokens, or caller values.
 */
export class ViewOperationError extends Error {
  constructor(
    readonly status: number,
    message: string
  ) {
    super(message);
    this.name = 'ViewOperationError';
  }
}

function assertValidTargetIdentifier(value: string): string {
  const trimmed = value.trim();
  if (!trimmed || UNSAFE_IDENTIFIER_PATTERN.test(trimmed)) {
    throw new ViewOperationError(
      400,
      'Invalid identifier. Provide an object or list API slug or UUID.'
    );
  }
  return trimmed;
}

function assertValidViewId(value: string): string {
  const trimmed = value.trim();
  if (!isValidUUID(trimmed)) {
    throw new ViewOperationError(
      400,
      'Invalid view_id. Provide a valid view UUID.'
    );
  }
  return trimmed.toLowerCase();
}

function parseUpstream<T>(schema: z.ZodType<T>, value: unknown): T {
  const result = schema.safeParse(value);
  if (!result.success) {
    throw new ViewOperationError(
      502,
      'Attio returned unexpected saved view data. Retry later.'
    );
  }
  return result.data;
}

function normalizeView(
  raw: z.infer<typeof rawView>,
  target: ViewTarget
): ViewData {
  return {
    view_id: raw.id.view_id,
    workspace_id: raw.id.workspace_id ?? null,
    target,
    parent_id:
      target === 'objects'
        ? (raw.id.object_id ?? null)
        : (raw.id.list_id ?? null),
    title: raw.title ?? raw.name ?? null,
    view_type: raw.view_type ?? raw.type ?? null,
    filter: raw.filter ?? null,
    sorts: raw.sorts ?? [],
    created_at: raw.created_at ?? null,
    updated_at: raw.updated_at ?? null,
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
  400: 'Attio rejected the view lookup. Check target, identifier, and view_id.',
  422: 'Attio rejected the view lookup. Check target, identifier, and view_id.',
  401: 'Attio rejected this credential. Reconnect with a valid credential.',
  403: 'Attio denied this view lookup. Check object_configuration:read or list_configuration:read scopes.',
  404: 'Attio could not find the requested object, list, or view. Check the identifier and view_id.',
  429: 'Attio rate-limited this view lookup. Retry shortly.',
};

const writeErrors: Record<number, string | undefined> = {
  400: 'Attio rejected the view mutation. Check title, filter, sorts, and target identifier.',
  422: 'Attio rejected the view mutation. Check title, filter, sorts, and target identifier.',
  401: 'Attio rejected this credential. Reconnect with a valid credential.',
  403: 'Attio denied this view mutation. Check object_configuration:read-write or list_configuration:read-write scopes.',
  404: 'Attio could not find the target object, list, or view.',
  429: 'Attio rate-limited this view mutation. Retry shortly.',
};

function viewsBasePath(target: ViewTarget, identifier: string): string {
  const normalized = assertValidTargetIdentifier(identifier);
  return `/${target}/${encodeURIComponent(normalized)}/views`;
}

async function readViewEndpoint(
  path: string,
  params?: Record<string, unknown>
): Promise<unknown> {
  const client = createAttioClient({
    bypassCache: true,
    interceptors: { enableDiagnostics: false },
  });
  try {
    const response = await callWithRetry(
      () => client.get<unknown>(path, { params }),
      undefined,
      { uncertainMutation: false }
    );
    return response.data;
  } catch (error) {
    const status = resolveStatus(error);
    const message = status === undefined ? undefined : readErrors[status];
    throw new ViewOperationError(
      status ?? 502,
      message ?? 'Attio could not complete the view lookup. Retry later.'
    );
  }
}

async function mutateViewEndpoint(
  method: 'post' | 'patch' | 'delete',
  path: string,
  body?: Record<string, unknown>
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
          : await client.delete<unknown>(path);
    return response.data;
  } catch (error) {
    const status = resolveStatus(error);
    const message = status === undefined ? undefined : writeErrors[status];
    throw new ViewOperationError(
      status ?? 502,
      message ??
        'Attio could not complete the view mutation. Verify state before retrying.'
    );
  }
}

export async function listViews(
  target: ViewTarget,
  identifier: string,
  params?: { limit?: number; offset?: number }
): Promise<{ data: ViewData[] }> {
  const basePath = viewsBasePath(target, identifier);
  const query: Record<string, unknown> = {};
  if (params?.limit !== undefined) query.limit = params.limit;
  if (params?.offset !== undefined) query.offset = params.offset;
  const parsed = parseUpstream(
    rawViewList,
    await readViewEndpoint(
      basePath,
      Object.keys(query).length > 0 ? query : undefined
    )
  );
  return {
    data: parsed.data.map((item) => normalizeView(item, target)),
  };
}

export async function getView(
  target: ViewTarget,
  identifier: string,
  viewId: string
): Promise<{ data: ViewData }> {
  const basePath = viewsBasePath(target, identifier);
  const id = assertValidViewId(viewId);
  const parsed = parseUpstream(
    rawViewDetail,
    await readViewEndpoint(`${basePath}/${id}`)
  );
  return { data: normalizeView(parsed.data, target) };
}

export async function createView(
  target: ViewTarget,
  identifier: string,
  params: CreateViewParams
): Promise<{ data: ViewData }> {
  const basePath = viewsBasePath(target, identifier);
  const title = params.title.trim();
  if (!title) {
    throw new ViewOperationError(400, 'View title cannot be empty.');
  }
  const data: Record<string, unknown> = { title };
  if (params.view_type !== undefined) data.view_type = params.view_type;
  if (params.filter !== undefined) data.filter = params.filter;
  if (params.sorts !== undefined) data.sorts = params.sorts;

  const parsed = parseUpstream(
    rawViewDetail,
    await mutateViewEndpoint('post', basePath, { data })
  );
  return { data: normalizeView(parsed.data, target) };
}

export async function updateView(
  target: ViewTarget,
  identifier: string,
  viewId: string,
  params: UpdateViewParams
): Promise<{ data: ViewData }> {
  const basePath = viewsBasePath(target, identifier);
  const id = assertValidViewId(viewId);
  const data: Record<string, unknown> = {};
  if (params.title !== undefined) {
    const trimmed = params.title.trim();
    if (!trimmed) {
      throw new ViewOperationError(400, 'View title cannot be empty.');
    }
    data.title = trimmed;
  }
  if (params.filter !== undefined) data.filter = params.filter;
  if (params.sorts !== undefined) data.sorts = params.sorts;
  if (Object.keys(data).length === 0) {
    throw new ViewOperationError(
      400,
      'Supply at least one field to update: title, filter, or sorts.'
    );
  }

  const parsed = parseUpstream(
    rawViewDetail,
    await mutateViewEndpoint('patch', `${basePath}/${id}`, { data })
  );
  return { data: normalizeView(parsed.data, target) };
}

export async function deleteView(
  target: ViewTarget,
  identifier: string,
  viewId: string
): Promise<{ data: ViewDeleteData }> {
  const basePath = viewsBasePath(target, identifier);
  const id = assertValidViewId(viewId);
  await mutateViewEndpoint('delete', `${basePath}/${id}`);
  return {
    data: {
      view_id: id,
      deleted: true,
    },
  };
}
