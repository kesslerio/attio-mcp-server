import type { Tool } from '@modelcontextprotocol/server';
import { z } from 'zod';
import {
  meetingData,
  readMeeting,
  readMeetings,
  readCallRecording,
  readCallRecordings,
  recordingData,
  speechSegment,
} from '@/api/operations/conversations.js';
import { TOOL_NAMES } from '@/constants/tool-names.js';
import type { ToolConfig } from '@/handlers/tool-types.js';
import { defineOperationTool } from '@/handlers/tools/operation-descriptor.js';
import {
  boundedPaginationMetadata,
  issueNextCursor,
  MAX_CURSOR_LENGTH,
  resolveCollectionCursor,
  type CursorScope,
} from '@/handlers/tools/result-cursor.js';
import {
  paginationMetadataSchema,
  collection,
  resultContract,
  singular,
} from '@/handlers/tools/result-schemas.js';
import {
  DEFAULT_TRANSCRIPT_BYTES,
  MAX_TRANSCRIPT_BYTES,
  MIN_TRANSCRIPT_BYTES,
  transcriptPage,
} from '@/handlers/tool-configs/conversations/transcript.js';

const LIST_LIMIT = 200;
const meetingScopes =
  'Attio beta. Requires meeting:read and record_permission:read.';
const recordingScopes =
  'Attio beta. Requires meeting:read and call_recording:read with a workspace or user token.';
const meetingId = z.guid().describe('Attio meeting ID.');
const recordingId = z.guid().describe('Attio call recording ID.');
const copiedUrl = z
  .string()
  .trim()
  .max(1024)
  .describe(
    'Copied HTTPS app.attio.com call or transcript link. Supply this or the two IDs.'
  );
const cursor = z
  .string()
  .min(1)
  .max(MAX_CURSOR_LENGTH)
  .describe(
    'next_cursor from the preceding page. Repeat the original filters and limit.'
  );
const listPaging = {
  limit: z.number().int().min(1).max(LIST_LIMIT).default(50),
  cursor: cursor.optional(),
};
const callReference = {
  meeting_id: meetingId.optional(),
  call_recording_id: recordingId.optional(),
  url: copiedUrl.optional(),
};
const meetingFilters = z.strictObject({
  ...listPaging,
  linked_object: z.string().trim().min(1).max(128).optional(),
  linked_record_id: z.guid().optional(),
  participants: z
    .array(z.email())
    .min(1)
    .max(100)
    .optional()
    .describe(
      'Participant email addresses. Combines with the linked record filter using OR.'
    ),
  ends_from: z.iso
    .datetime({ offset: true })
    .optional()
    .describe('Inclusive end time bound.'),
  starts_before: z.iso
    .datetime({ offset: true })
    .optional()
    .describe('Exclusive start time bound.'),
  sort: z.enum(['start_asc', 'start_desc']).default('start_asc'),
  timezone: z
    .string()
    .min(1)
    .max(128)
    .optional()
    .describe('Timezone applied to all-day time filters. Defaults to UTC.'),
});
const meetingLookup = z.strictObject({ meeting_id: meetingId });
const recordingsLookup = z.strictObject({
  meeting_id: meetingId,
  ...listPaging,
});
const recordingLookup = z.strictObject(callReference);
const transcriptLookup = z.strictObject({
  ...callReference,
  cursor: cursor.optional(),
  format: z.enum(['turns', 'raw']).default('turns'),
  max_bytes: z
    .number()
    .int()
    .min(MIN_TRANSCRIPT_BYTES)
    .max(MAX_TRANSCRIPT_BYTES)
    .default(DEFAULT_TRANSCRIPT_BYTES)
    .describe('Maximum JSON bytes in the text or segment payload.'),
});

function validationError(message: string): never {
  throw Object.assign(new Error(message), {
    code: 'VALIDATION_ERROR',
    status: 400,
  });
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

function callIds({
  url,
  meeting_id,
  call_recording_id,
}: z.infer<typeof recordingLookup>) {
  if (!url && meeting_id && call_recording_id) {
    return {
      meeting_id: meeting_id.toLowerCase(),
      call_recording_id: call_recording_id.toLowerCase(),
    };
  }
  if (!url || meeting_id || call_recording_id) {
    return validationError(
      'Supply either an Attio call URL or both meeting_id and call_recording_id.'
    );
  }

  let link: URL;
  try {
    link = new URL(url);
  } catch {
    return validationError('Provide a valid Attio call URL.');
  }
  const match = link.pathname.match(
    /^\/[a-z0-9_][a-z0-9_-]*\/calls\/([^/]+)\/([^/]+)(?:\/transcript)?\/?$/i
  );
  if (
    link.origin !== 'https://app.attio.com' ||
    link.username ||
    link.password ||
    link.search ||
    link.hash ||
    !match ||
    !meetingId.safeParse(match[1]).success ||
    !recordingId.safeParse(match[2]).success
  ) {
    return validationError(
      'Use a copied HTTPS app.attio.com call or transcript link with both IDs.'
    );
  }
  return {
    meeting_id: match[1].toLowerCase(),
    call_recording_id: match[2].toLowerCase(),
  };
}

const continuation = {
  next_cursor: z.string().max(MAX_CURSOR_LENGTH).nullable(),
  pagination: paginationMetadataSchema,
};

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

const transcriptResult = resultContract(
  z.strictObject({
    data: z.strictObject({
      id: recordingData.shape.id,
      status: recordingData.shape.status,
      web_url: recordingData.shape.web_url,
      format: transcriptLookup.shape.format.removeDefault(),
      message: z.string().optional(),
      text: z.string().optional(),
      starts_mid_turn: z.boolean().optional(),
      ends_mid_turn: z.boolean().optional(),
      segments: z
        .array(
          speechSegment.extend({
            segment_index: z.number().int().nonnegative().optional(),
            speech_offset: z.number().int().nonnegative().optional(),
            speech_continues: z.boolean().optional(),
          })
        )
        .optional(),
    }),
    ...continuation,
  })
);

function defineRead<T>({
  name,
  resource,
  capability,
  scopes,
  input,
  example,
  cap,
  contract,
  read,
}: {
  name: string;
  resource: string;
  capability: string;
  scopes: string;
  input: z.ZodType<T>;
  example: unknown;
  cap: number | null;
  contract: ReturnType<typeof resultContract>;
  read: (args: T) => Promise<unknown>;
}) {
  const config = {
    name,
    ...contract,
    handler: (args: unknown) => read(parseArgs(input, args)),
    structuredOutput: (result: Record<string, unknown>) => result,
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
        boundaries:
          'change meetings or recordings or generate media download links.',
        constraints: scopes,
        recovery:
          'Check the documented Attio scopes, credential level, and access if a call is denied.',
      },
    },
  });
  return { config, definition };
}

const meetingExample = 'cb59ab17-ad15-460c-a126-0715617c0853';
const recordingExample = 'e8f2a3b7-9b4d-4c5e-8a1f-3d7b2c5e8f9a';
const idExample = {
  meeting_id: meetingExample,
  call_recording_id: recordingExample,
};

const meetingListTool = defineRead({
  name: TOOL_NAMES.MEETINGS_LIST,
  resource: 'meetings',
  capability:
    'Find Attio meetings by linked record, participant, or time range.',
  scopes: `${meetingScopes} Workspace token only. Supply linked_object and linked_record_id together. Participant and linked-record filters combine with OR.`,
  input: meetingFilters,
  example: { participants: ['alex@example.com'], sort: 'start_desc' },
  cap: LIST_LIMIT,
  contract: resultContract(
    collection(meetingData).required({ pagination: true })
  ),
  read: async ({ limit, cursor: token, participants, ...filters }) => {
    if (
      (filters.linked_object === undefined) !==
      (filters.linked_record_id === undefined)
    ) {
      return validationError(
        'Supply linked_object and linked_record_id together.'
      );
    }
    const query = { ...filters, participants: participants?.join(','), limit };
    const scope = {
      operation: TOOL_NAMES.MEETINGS_LIST,
      resource: 'meetings',
      query,
    };
    const upstream = token
      ? resolveCollectionCursor(token, scope).upstreamCursor
      : undefined;
    const { data, pagination } = await readMeetings({
      ...query,
      cursor: upstream,
    });
    return {
      data,
      count: data.length,
      ...listContinuation(scope, limit, pagination.next_cursor),
    };
  },
});

const meetingDetailTool = defineRead({
  name: TOOL_NAMES.MEETINGS_GET,
  resource: 'meetings',
  capability: 'Read one Attio meeting, its participants, and linked records.',
  scopes: `${meetingScopes} Supports workspace and user tokens.`,
  input: meetingLookup,
  example: { meeting_id: meetingExample },
  cap: null,
  contract: resultContract(singular(meetingData)),
  read: ({ meeting_id }) => readMeeting(meeting_id),
});

const recordingListTool = defineRead({
  name: TOOL_NAMES.CALL_RECORDINGS_LIST,
  resource: 'call_recordings',
  capability: 'List the call recordings on an Attio meeting.',
  scopes: recordingScopes,
  input: recordingsLookup,
  example: { meeting_id: meetingExample },
  cap: LIST_LIMIT,
  contract: resultContract(
    collection(recordingData).required({ pagination: true })
  ),
  read: async ({ meeting_id, cursor: token, limit }) => {
    const id = meeting_id.toLowerCase();
    const scope = {
      operation: TOOL_NAMES.CALL_RECORDINGS_LIST,
      resource: id,
      query: { limit },
    };
    const upstream = token
      ? resolveCollectionCursor(token, scope).upstreamCursor
      : undefined;
    const { data, pagination } = await readCallRecordings(id, {
      limit,
      cursor: upstream,
    });
    return {
      data,
      count: data.length,
      ...listContinuation(scope, limit, pagination.next_cursor),
    };
  },
});

const recordingDetailTool = defineRead({
  name: TOOL_NAMES.CALL_RECORDINGS_GET,
  resource: 'call_recordings',
  capability: 'Read recording status, creation time, and the Attio call link.',
  scopes: `${recordingScopes} Supply the two IDs or a copied Attio link.`,
  input: recordingLookup,
  example: idExample,
  cap: null,
  contract: resultContract(singular(recordingData)),
  read: async (args) => {
    const ids = callIds(args);
    const { recording } = await readCallRecording(
      ids.meeting_id,
      ids.call_recording_id
    );
    return { data: recording };
  },
});

const transcriptTool = defineRead({
  name: TOOL_NAMES.CALL_TRANSCRIPTS_GET,
  resource: 'call_recordings',
  capability:
    'Read one Attio call transcript as timestamped speaker turns or raw speech segments.',
  scopes: `${recordingScopes} Supply the two IDs or a copied Attio link. Follow next_cursor with the same format and byte budget.`,
  input: transcriptLookup,
  example: { ...idExample, format: 'turns' },
  cap: MAX_TRANSCRIPT_BYTES,
  contract: transcriptResult,
  read: async ({ cursor: token, format, max_bytes, ...reference }) => {
    const ids = callIds(reference);
    const scope = {
      operation: TOOL_NAMES.CALL_TRANSCRIPTS_GET,
      resource: 'call_recordings',
      query: { ...ids, format, max_bytes },
    };
    const offset = token ? resolveCollectionCursor(token, scope).offset : 0;
    const {
      recording: { id, status, web_url },
      segments,
    } = await readCallRecording(ids.meeting_id, ids.call_recording_id, true);
    const metadata = { id, status, web_url, format };

    if (!segments?.length) {
      const message =
        status === 'processing'
          ? 'This recording is processing. Try again later.'
          : status === 'failed'
            ? 'Attio marked this recording as failed. Open the recording in Attio for details.'
            : 'No transcript is available for this completed recording. Open the recording in Attio to inspect it.';
      return {
        data: { ...metadata, message },
        ...issueNextCursor({
          scope,
          pageSize: max_bytes,
          offset,
          hasMore: false,
        }),
      };
    }

    const { nextOffset, ...page } = transcriptPage(
      segments,
      format,
      offset,
      max_bytes
    );
    return {
      data: { ...metadata, ...page },
      ...issueNextCursor({
        scope,
        pageSize: max_bytes,
        offset: nextOffset ?? offset,
        hasMore: nextOffset !== null,
      }),
    };
  },
});

const conversationTools = [
  meetingListTool,
  meetingDetailTool,
  recordingListTool,
  recordingDetailTool,
  transcriptTool,
];

export const conversationToolConfigs = Object.fromEntries(
  conversationTools.map(({ config }) => [config.name, config])
);
export const conversationToolDefinitions = conversationTools.map(
  ({ definition }) => definition
);
