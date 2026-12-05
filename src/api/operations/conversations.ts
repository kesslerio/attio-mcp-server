import { z } from 'zod';
import { createAttioClient } from '@/api/attio-client.js';
import { callWithRetry } from '@/api/operations/retry.js';
import { getErrorStatus } from '@/utils/error-utilities.js';

const id = z.string();
const meetingTime = z.union([
  z.object({ datetime: z.string(), timezone: z.string().nullish() }),
  z.object({ date: z.string() }),
]);

export const meetingData = z.object({
  id: z.object({ workspace_id: id.optional(), meeting_id: id }),
  title: z.string(),
  start: meetingTime,
  end: meetingTime,
  is_all_day: z.boolean(),
  participants: z.array(
    z.object({
      email_address: z.string().nullable(),
      is_organizer: z.boolean(),
      name: z.string().nullish(),
      status: z.string().optional(),
    })
  ),
  linked_records: z.array(
    z.object({
      object_id: id,
      object_slug: z.string(),
      record_id: id,
    })
  ),
});

export const recordingData = z.object({
  id: z.object({
    workspace_id: id.optional(),
    meeting_id: id,
    call_recording_id: id,
  }),
  status: z.enum(['processing', 'completed', 'failed']),
  created_at: z.string(),
  web_url: z.string(),
});

export const speechSegment = z.object({
  speech: z.string(),
  start_time: z.number().nonnegative(),
  end_time: z.number().nonnegative(),
  speaker: z.object({ name: z.string() }),
});

export type SpeechSegment = z.infer<typeof speechSegment>;

// These messages are authored by the tool and never include upstream or caller values.
export class ConversationReadError extends Error {
  constructor(
    readonly status: number,
    message: string
  ) {
    super(message);
  }
}

function readResponse<T>(schema: z.ZodType<T>, value: unknown): T {
  const result = schema.safeParse(value);
  if (!result.success) {
    throw new ConversationReadError(
      502,
      'Attio returned unexpected beta conversation data. Retry later.'
    );
  }
  return result.data;
}

const invalidLookup =
  'Attio rejected the lookup. Check the filters, dates, timezone, or identifiers before retrying.';
const lookupErrors: Record<number, string | undefined> = {
  400: invalidLookup,
  422: invalidLookup,
  401: 'Attio rejected this credential. Reconnect with a valid credential.',
  403: 'Attio denied this lookup. Check the required read scopes, token level, record access, and beta availability.',
  404: 'Attio could not find or expose the requested meeting or recording. Check the IDs and your access.',
  429: 'Attio rate-limited this lookup. Retry shortly.',
};

async function getConversation(
  path: string,
  params?: Record<string, unknown>
): Promise<unknown> {
  // The client resolves the active principal. Diagnostics could log raw Attio errors.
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
    // Drop the error, URL and response before they reach shared logging.
    throw new ConversationReadError(
      status ?? 502,
      message ??
        'Attio could not complete the conversation lookup. Retry later.'
    );
  }
}

function nativeCollection<T>(data: z.ZodType<T>) {
  return z.object({
    data: z.array(data),
    pagination: z.object({ next_cursor: z.string().nullable() }),
  });
}

const meetingList = nativeCollection(meetingData);
const recordingList = nativeCollection(recordingData);
const meetingDetail = z.object({ data: meetingData });
const recordingDetail = z.object({ data: recordingData });
const transcriptDetail = z.object({
  data: z.object({
    transcript: z.object({ segments: z.array(speechSegment) }).nullish(),
  }),
});

export async function readMeetings(params: Record<string, unknown>) {
  return readResponse(meetingList, await getConversation('/meetings', params));
}

export async function readMeeting(meetingId: string) {
  return readResponse(
    meetingDetail,
    await getConversation(`/meetings/${meetingId}`)
  );
}

export async function readCallRecordings(
  meetingId: string,
  params: Record<string, unknown>
) {
  return readResponse(
    recordingList,
    await getConversation(`/meetings/${meetingId}/call_recordings`, params)
  );
}

export async function readCallRecording(
  meetingId: string,
  recordingId: string,
  includeTranscript = false
) {
  const response = await getConversation(
    `/meetings/${meetingId}/call_recordings/${recordingId}`
  );
  const recording = readResponse(recordingDetail, response).data;
  const transcript =
    includeTranscript && recording.status === 'completed'
      ? readResponse(transcriptDetail, response).data.transcript
      : undefined;
  return { recording, segments: transcript?.segments ?? null };
}
