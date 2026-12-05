import { z } from 'zod';
import { createAttioClient } from '@/api/attio-client.js';
import { callWithRetry } from '@/api/operations/retry.js';
import { getErrorStatus } from '@/utils/error-utilities.js';
import { isValidUUID } from '@/utils/validation/uuid-validation.js';

const rawActor = z.object({
  id: z.string().nullable().optional(),
  type: z.string().nullable().optional(),
});

const rawParentRecord = z.object({
  record_id: z.string(),
  object_id: z.string(),
});

const rawParentEntry = z.object({
  entry_id: z.string(),
  list_id: z.string(),
});

const rawComment = z.object({
  id: z.object({
    workspace_id: z.string().optional(),
    comment_id: z.string(),
  }),
  thread_id: z.string(),
  content_plaintext: z.string(),
  entry: rawParentEntry.nullable().optional(),
  record: rawParentRecord.nullable().optional(),
  resolved_at: z.string().nullable().optional(),
  resolved_by: rawActor.nullable().optional(),
  created_at: z.string(),
  author: rawActor.nullable().optional(),
});

const rawThread = z.object({
  id: z.object({
    workspace_id: z.string().optional(),
    thread_id: z.string(),
  }),
  created_at: z.string(),
  comments: z.array(rawComment),
  has_more_comments: z.boolean().optional(),
});

const rawThreadList = z.object({
  data: z.array(rawThread),
});

const rawThreadDetail = z.object({
  data: rawThread,
  pagination: z
    .object({
      next_cursor: z.string().nullable(),
    })
    .optional(),
});

const rawCommentDetail = z.object({
  data: rawComment,
});

export const actorData = z.strictObject({
  id: z.string().nullable(),
  type: z.string().nullable(),
});

export const parentRecordRef = z.strictObject({
  record_id: z.string(),
  object_id: z.string(),
});

export const parentEntryRef = z.strictObject({
  entry_id: z.string(),
  list_id: z.string(),
});

export const commentData = z.strictObject({
  comment_id: z.string(),
  workspace_id: z.string().nullable(),
  thread_id: z.string(),
  content_plaintext: z.string(),
  created_at: z.string(),
  author: actorData,
  is_resolved: z.boolean(),
  resolved_at: z.string().nullable(),
  resolved_by: actorData.nullable(),
  record: parentRecordRef.nullable(),
  entry: parentEntryRef.nullable(),
});

export const threadData = z.strictObject({
  thread_id: z.string(),
  workspace_id: z.string().nullable(),
  created_at: z.string(),
  comment_count: z.number().int().nonnegative(),
  has_more_comments: z.boolean().optional(),
  is_resolved: z.boolean(),
  resolved_at: z.string().nullable(),
  record: parentRecordRef.nullable(),
  entry: parentEntryRef.nullable(),
  comments: z.array(commentData),
});

export type ActorData = z.infer<typeof actorData>;
export type ParentRecordRef = z.infer<typeof parentRecordRef>;
export type ParentEntryRef = z.infer<typeof parentEntryRef>;
export type CommentData = z.infer<typeof commentData>;
export type ThreadData = z.infer<typeof threadData>;

export interface ListThreadsParams {
  record_id?: string;
  object?: string;
  entry_id?: string;
  list?: string;
  limit?: number;
  offset?: number;
}

export interface GetThreadParams {
  limit?: number;
  cursor?: string;
  created_after?: string;
}

// These messages are authored by the tool and never include upstream or caller values.
export class ThreadReadError extends Error {
  constructor(
    readonly status: number,
    message: string
  ) {
    super(message);
    this.name = 'ThreadReadError';
  }
}

function normalizeRequiredActor(
  actor: z.infer<typeof rawActor> | null | undefined
): ActorData {
  return {
    id: actor?.id ?? null,
    type: actor?.type ?? null,
  };
}

function normalizeOptionalActor(
  actor: z.infer<typeof rawActor> | null | undefined
): ActorData | null {
  if (!actor || (actor.id == null && actor.type == null)) {
    return null;
  }
  return {
    id: actor.id ?? null,
    type: actor.type ?? null,
  };
}

export function normalizeComment(raw: z.infer<typeof rawComment>): CommentData {
  const resolvedAt = raw.resolved_at ?? null;
  return {
    comment_id: raw.id.comment_id,
    workspace_id: raw.id.workspace_id ?? null,
    thread_id: raw.thread_id,
    content_plaintext: raw.content_plaintext,
    created_at: raw.created_at,
    author: normalizeRequiredActor(raw.author),
    is_resolved: resolvedAt !== null,
    resolved_at: resolvedAt,
    resolved_by: normalizeOptionalActor(raw.resolved_by),
    record: raw.record
      ? {
          record_id: raw.record.record_id,
          object_id: raw.record.object_id,
        }
      : null,
    entry: raw.entry
      ? {
          entry_id: raw.entry.entry_id,
          list_id: raw.entry.list_id,
        }
      : null,
  };
}

export function normalizeThread(raw: z.infer<typeof rawThread>): ThreadData {
  const comments = raw.comments.map(normalizeComment);
  const resolvedComment = comments.find((comment) => comment.is_resolved);
  const record =
    comments.find((comment) => comment.record !== null)?.record ?? null;
  const entry =
    comments.find((comment) => comment.entry !== null)?.entry ?? null;

  return {
    thread_id: raw.id.thread_id,
    workspace_id: raw.id.workspace_id ?? null,
    created_at: raw.created_at,
    comment_count: comments.length,
    ...(raw.has_more_comments !== undefined
      ? { has_more_comments: raw.has_more_comments }
      : {}),
    is_resolved: resolvedComment !== undefined,
    resolved_at: resolvedComment?.resolved_at ?? null,
    record,
    entry,
    comments,
  };
}

function parseUpstream<T>(schema: z.ZodType<T>, value: unknown): T {
  const result = schema.safeParse(value);
  if (!result.success) {
    throw new ThreadReadError(
      502,
      'Attio returned unexpected thread or comment data. Retry later.'
    );
  }
  return result.data;
}

const invalidLookup =
  'Attio rejected the lookup. Check the filters, pagination parameters, or identifiers before retrying.';
const lookupErrors: Record<number, string | undefined> = {
  400: invalidLookup,
  422: invalidLookup,
  401: 'Attio rejected this credential. Reconnect with a valid credential.',
  403: 'Attio denied this lookup. Check the required read scopes (comment:read and record or list read scopes) and access.',
  404: 'Attio could not find or expose the requested thread or comment. Check the ID and your access.',
  429: 'Attio rate-limited this lookup. Retry shortly.',
};

async function getThreadEndpoint(
  path: string,
  params?: Record<string, unknown>
): Promise<unknown> {
  // The client resolves the active principal. Diagnostics could log raw Attio payloads or comment text.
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
    const status = getErrorStatus(error);
    const message = status === undefined ? undefined : lookupErrors[status];
    // Drop the error, URL, and response body before they reach shared logging.
    throw new ThreadReadError(
      status ?? 502,
      message ??
        'Attio could not complete the thread or comment lookup. Retry later.'
    );
  }
}

function assertValidUuid(value: string, fieldName: string): string {
  const trimmed = value.trim();
  if (!isValidUUID(trimmed)) {
    throw new ThreadReadError(
      400,
      `Invalid ${fieldName}. Provide a valid UUID.`
    );
  }
  return trimmed.toLowerCase();
}

export async function listThreads(
  params: ListThreadsParams = {}
): Promise<{ data: ThreadData[] }> {
  const hasRecord = params.record_id !== undefined;
  const hasObject = params.object !== undefined;
  const hasEntry = params.entry_id !== undefined;
  const hasList = params.list !== undefined;

  if (hasRecord !== hasObject) {
    throw new ThreadReadError(400, 'Supply record_id and object together.');
  }
  if (hasEntry !== hasList) {
    throw new ThreadReadError(400, 'Supply entry_id and list together.');
  }
  if (hasRecord && hasEntry) {
    throw new ThreadReadError(
      400,
      'Supply either record_id with object or entry_id with list, not both.'
    );
  }

  const query: Record<string, unknown> = {};
  if (params.record_id !== undefined && params.object !== undefined) {
    query.record_id = assertValidUuid(params.record_id, 'record_id');
    query.object = params.object.trim();
  }
  if (params.entry_id !== undefined && params.list !== undefined) {
    query.entry_id = assertValidUuid(params.entry_id, 'entry_id');
    query.list = params.list.trim();
  }
  if (params.limit !== undefined) {
    query.limit = params.limit;
  }
  if (params.offset !== undefined) {
    query.offset = params.offset;
  }

  const parsed = parseUpstream(
    rawThreadList,
    await getThreadEndpoint(
      '/threads',
      Object.keys(query).length > 0 ? query : undefined
    )
  );
  return {
    data: parsed.data.map(normalizeThread),
  };
}

export async function getThread(
  threadId: string,
  params: GetThreadParams = {}
): Promise<{ data: ThreadData; pagination: { next_cursor: string | null } }> {
  const normalizedId = assertValidUuid(threadId, 'thread_id');
  const query: Record<string, unknown> = {};
  if (params.limit !== undefined) {
    query.limit = params.limit;
  }
  if (params.cursor !== undefined) {
    query.cursor = params.cursor;
  }
  if (params.created_after !== undefined) {
    query.created_after = params.created_after;
  }

  const parsed = parseUpstream(
    rawThreadDetail,
    await getThreadEndpoint(
      `/threads/${normalizedId}`,
      Object.keys(query).length > 0 ? query : undefined
    )
  );
  return {
    data: normalizeThread(parsed.data),
    pagination: parsed.pagination ?? { next_cursor: null },
  };
}

export async function getComment(
  commentId: string
): Promise<{ data: CommentData }> {
  const normalizedId = assertValidUuid(commentId, 'comment_id');
  const parsed = parseUpstream(
    rawCommentDetail,
    await getThreadEndpoint(`/comments/${normalizedId}`)
  );
  return {
    data: normalizeComment(parsed.data),
  };
}
