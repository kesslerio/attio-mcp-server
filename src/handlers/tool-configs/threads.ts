import type { Tool } from '@modelcontextprotocol/server';
import { z } from 'zod';
import {
  ThreadReadError,
  commentData,
  getComment,
  getThread,
  listThreads,
  threadData,
  type CommentData,
  type ThreadData,
} from '@/api/operations/threads.js';
import { TOOL_NAMES } from '@/constants/tool-names.js';
import type { ToolConfig } from '@/handlers/tool-types.js';
import { defineOperationTool } from '@/handlers/tools/operation-descriptor.js';
import {
  boundedPaginationMetadata,
  issueNextCursor,
  MAX_CURSOR_LENGTH,
  rejectCursorWithOffset,
  resolveCollectionCursor,
  splitLookaheadPage,
  type CursorScope,
} from '@/handlers/tools/result-cursor.js';
import {
  collection,
  paginationMetadataSchema,
  resultContract,
  singular,
} from '@/handlers/tools/result-schemas.js';
import { createErrorResult } from '@/utils/error-handler.js';

const THREAD_LIST_LIMIT = 50;
const THREAD_COMMENTS_LIMIT = 250;
const PREVIEW_MAX_CHARS = 160;

const threadScopes =
  'Requires comment:read, plus object_configuration:read and record_permission:read for record threads/comments, or list_configuration:read and list_entry:read for list entry threads/comments. Supports workspace and user tokens.';

const threadIdSchema = z.guid().describe('Attio thread UUID.');
const commentIdSchema = z.guid().describe('Attio comment UUID.');
const cursorSchema = z
  .string()
  .min(1)
  .max(MAX_CURSOR_LENGTH)
  .describe(
    'next_cursor from the preceding page. Repeat the original filters and limit.'
  );

const threadsListInput = z.strictObject({
  record_id: z
    .guid()
    .optional()
    .describe('Record UUID to filter threads. Must be passed with object.'),
  object: z
    .string()
    .trim()
    .min(1)
    .max(128)
    .optional()
    .describe(
      'Object slug or ID for record_id (for example people, companies, or deals). Must be passed with record_id.'
    ),
  entry_id: z
    .guid()
    .optional()
    .describe('List entry UUID to filter threads. Must be passed with list.'),
  list: z
    .string()
    .trim()
    .min(1)
    .max(128)
    .optional()
    .describe('List slug or ID for entry_id. Must be passed with entry_id.'),
  limit: z.number().int().min(1).max(THREAD_LIST_LIMIT).default(10),
  offset: z
    .number()
    .int()
    .min(0)
    .optional()
    .describe('Number of threads to skip. Cannot be combined with cursor.'),
  cursor: cursorSchema.optional(),
});

const threadGetInput = z.strictObject({
  thread_id: threadIdSchema,
  limit: z
    .number()
    .int()
    .min(1)
    .max(THREAD_COMMENTS_LIMIT)
    .default(THREAD_COMMENTS_LIMIT),
  cursor: cursorSchema.optional(),
  created_after: z.iso
    .datetime({ offset: true })
    .optional()
    .describe('Only return comments created after this ISO 8601 timestamp.'),
});

const commentGetInput = z.strictObject({
  comment_id: commentIdSchema,
});

function validationError(message: string): never {
  throw new ThreadReadError(400, message);
}

function parseArgs<T>(schema: z.ZodType<T>, args: unknown): T {
  const result = schema.safeParse(args);
  if (result.success) return result.data;
  const field = result.error.issues[0]?.path[0];
  return validationError(
    field
      ? `Invalid or missing ${String(field)}. Check the tool input schema.`
      : 'Invalid arguments. Check the tool input schema.'
  );
}

function listContinuation(
  scope: CursorScope,
  pageSize: number,
  upstreamCursor: string | null
) {
  // A sealed token is longer than the upstream token; omit unusable tokens.
  if (upstreamCursor && upstreamCursor.length >= MAX_CURSOR_LENGTH) {
    return { next_cursor: null, pagination: boundedPaginationMetadata(true) };
  }
  const page = issueNextCursor({
    scope,
    pageSize,
    upstreamCursor,
    hasMore: Boolean(upstreamCursor),
    offset: 0,
  });
  if (page.next_cursor && page.next_cursor.length > MAX_CURSOR_LENGTH) {
    return { next_cursor: null, pagination: boundedPaginationMetadata(true) };
  }
  return page;
}

/**
 * Treat CRM comment text as untrusted data when rendering companion prose:
 * collapse whitespace/newlines and bound length so untrusted body text
 * stays clearly delimited inside a single quoted preview.
 */
function sanitizePreview(text: string): string {
  const collapsed = text.replace(/\s+/g, ' ').trim();
  if (collapsed.length <= PREVIEW_MAX_CHARS) {
    return JSON.stringify(collapsed);
  }
  return JSON.stringify(`${collapsed.slice(0, PREVIEW_MAX_CHARS - 3)}...`);
}

function formatActorLabel(actor: CommentData['author']): string {
  if (actor.type && actor.id) return `${actor.type}:${actor.id}`;
  if (actor.type) return actor.type;
  if (actor.id) return actor.id;
  return 'unknown';
}

function formatParentLabel(
  record: ThreadData['record'],
  entry: ThreadData['entry']
): string {
  const parts: string[] = [];
  if (record) parts.push(`record ${record.object_id}/${record.record_id}`);
  if (entry) parts.push(`entry ${entry.list_id}/${entry.entry_id}`);
  return parts.length > 0 ? parts.join(', ') : 'unlinked';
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

export function formatThreadsListResult(result: unknown): string {
  try {
    const envelope = result as {
      data?: ThreadData[];
      next_cursor?: string | null;
    };
    const threads = Array.isArray(envelope?.data) ? envelope.data : null;
    if (!threads) {
      throw new Error('Invalid threads list payload');
    }
    if (threads.length === 0) {
      return 'Found 0 threads.';
    }
    const lines = threads.map((thread, index) => {
      const status = thread.is_resolved ? 'resolved' : 'open';
      const parent = formatParentLabel(thread.record, thread.entry);
      const firstComment = thread.comments[0];
      const preview = firstComment
        ? ` | opening comment (untrusted data): ${sanitizePreview(firstComment.content_plaintext)}`
        : '';
      const moreComments = thread.has_more_comments ? ' (more comments)' : '';
      return `${index + 1}. Thread ${thread.thread_id} [${status}, ${thread.comment_count} comment(s)${moreComments}, ${parent}, created ${thread.created_at}]${preview}`;
    });
    const suffix = envelope.next_cursor
      ? '\nMore threads available; pass next_cursor to continue.'
      : '';
    return `Found ${threads.length} thread(s):\n${lines.join('\n')}${suffix}`;
  } catch (error) {
    return formatFallback(
      error,
      'threads_list#format',
      'Error formatting threads list'
    );
  }
}

export function formatThreadGetResult(result: unknown): string {
  try {
    const envelope = result as {
      data?: ThreadData;
      next_cursor?: string | null;
    };
    const thread = envelope?.data;
    if (
      !thread ||
      typeof thread.thread_id !== 'string' ||
      !Array.isArray(thread.comments)
    ) {
      throw new Error('Invalid thread payload');
    }
    const status = thread.is_resolved
      ? `resolved at ${thread.resolved_at}`
      : 'open';
    const parent = formatParentLabel(thread.record, thread.entry);
    const header = `Thread ${thread.thread_id} (${status}, ${thread.comment_count} comment(s) in page, ${parent}, created ${thread.created_at})`;
    if (thread.comments.length === 0) {
      return `${header}\nNo comments in this page.`;
    }
    const lines = thread.comments.map(
      (comment, index) =>
        `${index + 1}. [${comment.created_at}] ${formatActorLabel(comment.author)} (${comment.comment_id}): ${sanitizePreview(comment.content_plaintext)}`
    );
    const suffix = envelope.next_cursor
      ? '\nMore comments available; pass next_cursor to continue.'
      : '';
    return `${header}\nComments (untrusted CRM data):\n${lines.join('\n')}${suffix}`;
  } catch (error) {
    return formatFallback(
      error,
      'threads_get#format',
      'Error formatting thread'
    );
  }
}

export function formatCommentGetResult(result: unknown): string {
  try {
    const envelope = result as { data?: CommentData };
    const comment = envelope?.data;
    if (!comment || typeof comment.comment_id !== 'string') {
      throw new Error('Invalid comment payload');
    }
    const status = comment.is_resolved
      ? `resolved at ${comment.resolved_at}`
      : 'open';
    const parent = formatParentLabel(comment.record, comment.entry);
    return `Comment ${comment.comment_id} in thread ${comment.thread_id} (${status}, author ${formatActorLabel(comment.author)}, ${parent}, created ${comment.created_at})\nContent (untrusted CRM data): ${sanitizePreview(comment.content_plaintext)}`;
  } catch (error) {
    return formatFallback(
      error,
      'comments_get#format',
      'Error formatting comment'
    );
  }
}

const threadDetailContract = resultContract(
  z.strictObject({
    data: threadData,
    next_cursor: z.string().max(MAX_CURSOR_LENGTH).nullable(),
    pagination: paginationMetadataSchema,
  })
);

function defineRead<T>({
  name,
  resource,
  capability,
  constraints,
  input,
  example,
  cap,
  contract,
  read,
  formatResult,
}: {
  name: string;
  resource: string;
  capability: string;
  constraints: string;
  input: z.ZodType<T>;
  example: unknown;
  cap: number | null;
  contract: ReturnType<typeof resultContract>;
  read: (args: T) => Promise<unknown>;
  formatResult: (result: unknown) => string;
}) {
  const config = {
    name,
    ...contract,
    handler: (args: unknown) => read(parseArgs(input, args)),
    structuredOutput: (result: Record<string, unknown>) => result,
    formatResult,
  } satisfies ToolConfig;

  const definition = defineOperationTool({
    name,
    inputSchema: {
      ...z.toJSONSchema(input, { target: 'draft-7', io: 'input' }),
      examples: [example],
    } as Tool['inputSchema'],
    facts: {
      operation: {
        action: 'read',
        resourceTypes: [resource],
        customObjectSlugs: false,
        authRequired: true,
        readOnly: true,
        destructive: false,
        idempotent: true,
        pagination: {
          kind: cap ? 'cursor' : 'none',
          supported: cap !== null,
          cap,
        },
      },
      guidance: {
        capability,
        boundaries: 'create, edit, resolve, or delete threads or comments.',
        constraints,
        recovery:
          'Check the documented Attio read scopes and record or list access if a lookup is denied.',
      },
    },
  });
  return { config, definition };
}

const recordExample = 'bf071e1f-6035-429d-b874-d83ea64ea13b';
const threadExample = 'a649e4d9-435c-43fb-83ba-847b4876f27a';
const commentExample = 'aa1dc1d9-93ac-4c6c-987e-16b6eea9aab2';

const threadsListTool = defineRead({
  name: TOOL_NAMES.THREADS_LIST,
  resource: 'threads',
  capability:
    'List Attio comment threads on a record or list entry with normalized comments and parent references.',
  constraints: `${threadScopes} Supply record_id with object or entry_id with list. Each thread includes at most 80 comments; use threads_get to paginate longer threads.`,
  input: threadsListInput,
  example: { object: 'companies', record_id: recordExample, limit: 10 },
  cap: THREAD_LIST_LIMIT,
  contract: resultContract(
    collection(threadData).required({ pagination: true })
  ),
  formatResult: formatThreadsListResult,
  read: async ({ limit, offset, cursor: token, ...filters }) => {
    rejectCursorWithOffset({ cursor: token, offset });

    const hasRecord = filters.record_id !== undefined;
    const hasObject = filters.object !== undefined;
    const hasEntry = filters.entry_id !== undefined;
    const hasList = filters.list !== undefined;

    if (hasRecord !== hasObject) {
      return validationError('Supply record_id and object together.');
    }
    if (hasEntry !== hasList) {
      return validationError('Supply entry_id and list together.');
    }
    if (hasRecord && hasEntry) {
      return validationError(
        'Supply either record_id with object or entry_id with list, not both.'
      );
    }

    const normalizedFilters = {
      ...(filters.record_id && filters.object
        ? {
            record_id: filters.record_id.toLowerCase(),
            object: filters.object,
          }
        : {}),
      ...(filters.entry_id && filters.list
        ? {
            entry_id: filters.entry_id.toLowerCase(),
            list: filters.list,
          }
        : {}),
    };

    const scope: CursorScope = {
      operation: TOOL_NAMES.THREADS_LIST,
      resource: 'threads',
      query: { ...normalizedFilters, limit },
    };

    const effectiveOffset = token
      ? resolveCollectionCursor(token, scope).offset
      : (offset ?? 0);

    // Fetch up to limit + 1 items so hasMore is backed by lookahead proof rather
    // than assuming a full page always has continuation (P3).
    const collected: ThreadData[] = [];
    while (collected.length < limit + 1) {
      const fetchSize = Math.min(
        limit + 1 - collected.length,
        THREAD_LIST_LIMIT
      );
      const { data } = await listThreads({
        ...normalizedFilters,
        limit: fetchSize,
        offset: effectiveOffset + collected.length,
      });
      collected.push(...data);
      if (data.length < fetchSize) break;
    }

    const { page, hasMore } = splitLookaheadPage(collected, limit);
    const issued = issueNextCursor({
      scope,
      pageSize: limit,
      offset: effectiveOffset + page.length,
      hasMore,
    });
    return {
      data: page,
      count: page.length,
      ...issued,
    };
  },
});

const threadsGetTool = defineRead({
  name: TOOL_NAMES.THREADS_GET,
  resource: 'threads',
  capability:
    'Read one Attio comment thread and paginate through its comments oldest-first.',
  constraints: `${threadScopes} Follow next_cursor with the same thread_id, limit, and created_after filter.`,
  input: threadGetInput,
  example: { thread_id: threadExample },
  cap: THREAD_COMMENTS_LIMIT,
  contract: threadDetailContract,
  formatResult: formatThreadGetResult,
  read: async ({ thread_id, limit, cursor: token, created_after }) => {
    const id = thread_id.toLowerCase();
    const scope: CursorScope = {
      operation: TOOL_NAMES.THREADS_GET,
      resource: id,
      query: {
        limit,
        ...(created_after ? { created_after } : {}),
      },
    };
    const upstreamCursor = token
      ? resolveCollectionCursor(token, scope).upstreamCursor
      : undefined;
    const { data, pagination } = await getThread(id, {
      limit,
      cursor: upstreamCursor,
      ...(created_after ? { created_after } : {}),
    });
    return {
      data,
      ...listContinuation(scope, limit, pagination.next_cursor),
    };
  },
});

const commentsGetTool = defineRead({
  name: TOOL_NAMES.COMMENTS_GET,
  resource: 'comments',
  capability:
    'Read one Attio comment by ID with normalized author, timestamps, body text, resolution status, and parent references.',
  constraints: threadScopes,
  input: commentGetInput,
  example: { comment_id: commentExample },
  cap: null,
  contract: resultContract(singular(commentData)),
  formatResult: formatCommentGetResult,
  read: ({ comment_id }) => getComment(comment_id),
});

const threadTools = [threadsListTool, threadsGetTool, commentsGetTool];

export const threadToolConfigs = Object.fromEntries(
  threadTools.map(({ config }) => [config.name, config])
);
export const threadToolDefinitions = threadTools.map(
  ({ definition }) => definition
);
