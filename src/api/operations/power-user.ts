import { z } from 'zod';
import { createAttioClient } from '@/api/attio-client.js';
import { callWithRetry } from '@/api/operations/retry.js';
import { getErrorStatus } from '@/utils/error-utilities.js';
import { isValidUUID } from '@/utils/validation/uuid-validation.js';

export class PowerUserOperationError extends Error {
  constructor(
    readonly status: number,
    message: string
  ) {
    super(message);
    this.name = 'PowerUserOperationError';
  }
}

const MUTATING_SQL_PATTERN =
  /^\s*(?:insert|update|delete|drop|alter|truncate|create|grant|revoke|replace|merge)\b/i;

export const sqlQueryResultData = z.strictObject({
  rows: z.array(z.record(z.string(), z.json())),
  columns: z.array(z.string()),
  row_count: z.number().int().nonnegative(),
});

export const meetingWriteData = z.strictObject({
  meeting_id: z.string(),
  workspace_id: z.string().nullable(),
  title: z.string().nullable(),
  start: z.string().nullable(),
  end: z.string().nullable(),
  is_all_day: z.boolean(),
});

export const meetingDeleteData = z.strictObject({
  meeting_id: z.string(),
  deleted: z.literal(true),
});

export const callRecordingWriteData = z.strictObject({
  meeting_id: z.string(),
  call_recording_id: z.string(),
  status: z.string().nullable(),
  web_url: z.string().nullable(),
  created_at: z.string().nullable(),
});

export const callRecordingDeleteData = z.strictObject({
  meeting_id: z.string(),
  call_recording_id: z.string(),
  deleted: z.literal(true),
});

export type SqlQueryResultData = z.infer<typeof sqlQueryResultData>;
export type MeetingWriteData = z.infer<typeof meetingWriteData>;
export type MeetingDeleteData = z.infer<typeof meetingDeleteData>;
export type CallRecordingWriteData = z.infer<typeof callRecordingWriteData>;
export type CallRecordingDeleteData = z.infer<typeof callRecordingDeleteData>;

function assertValidUuid(value: string, fieldName: string): string {
  const trimmed = value.trim();
  if (!isValidUUID(trimmed)) {
    throw new PowerUserOperationError(
      400,
      `Invalid ${fieldName}. Provide a valid UUID.`
    );
  }
  return trimmed.toLowerCase();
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

/**
 * Executes a read-only Particle SQL query via POST /v2/sql (Attio Ultra workspaces).
 */
export async function executeSqlQuery(
  query: string
): Promise<{ data: SqlQueryResultData }> {
  const trimmed = query.trim();
  if (!trimmed) {
    throw new PowerUserOperationError(400, 'SQL query cannot be empty.');
  }
  if (MUTATING_SQL_PATTERN.test(trimmed)) {
    throw new PowerUserOperationError(
      400,
      'sql_query is strictly read-only. Only SELECT/WITH/EXPLAIN queries are allowed.'
    );
  }

  const client = createAttioClient({
    bypassCache: true,
    interceptors: { enableDiagnostics: false },
  });

  let raw: unknown;
  try {
    const response = await callWithRetry(
      () => client.post<unknown>('/sql', { query: trimmed }),
      undefined,
      { uncertainMutation: false }
    );
    raw = response.data;
  } catch (error) {
    const status = resolveStatus(error);
    if (status === 402 || status === 403) {
      throw new PowerUserOperationError(
        status,
        'Attio Particle SQL (POST /v2/sql) requires an Attio Ultra plan and SQL read permissions. Check your workspace plan and token scopes.'
      );
    }
    if (status === 400 || status === 422) {
      throw new PowerUserOperationError(
        status,
        'Attio rejected the SQL query syntax or referenced tables/columns. Check your SQL query.'
      );
    }
    if (status === 429) {
      throw new PowerUserOperationError(
        429,
        'Attio rate-limited this SQL query. Retry shortly.'
      );
    }
    throw new PowerUserOperationError(
      status ?? 502,
      'Attio could not complete the SQL query. Retry later.'
    );
  }

  const body = (raw && typeof raw === 'object' ? raw : {}) as {
    data?: unknown;
    rows?: unknown;
    columns?: unknown;
  };
  const rawRows = Array.isArray(body.data)
    ? body.data
    : Array.isArray(body.rows)
      ? body.rows
      : [];
  const rows = rawRows.filter(
    (r): r is Record<string, z.infer<ReturnType<typeof z.json>>> =>
      Boolean(r) && typeof r === 'object' && !Array.isArray(r)
  );
  const columns = Array.isArray(body.columns)
    ? body.columns.map((c) =>
        typeof c === 'string'
          ? c
          : String((c as { name?: unknown })?.name ?? 'column')
      )
    : rows.length > 0
      ? Object.keys(rows[0])
      : [];

  return {
    data: {
      rows,
      columns,
      row_count: rows.length,
    },
  };
}

function normalizeMeeting(raw: unknown): MeetingWriteData {
  const outer = (raw && typeof raw === 'object' ? raw : {}) as {
    data?: Record<string, unknown>;
  };
  const m = (outer.data ?? outer) as Record<string, unknown>;
  const idObj = (m.id ?? {}) as {
    meeting_id?: string;
    workspace_id?: string;
  };
  const startObj = m.start as { datetime?: string; date?: string } | undefined;
  const endObj = m.end as { datetime?: string; date?: string } | undefined;

  if (!idObj.meeting_id) {
    throw new PowerUserOperationError(
      502,
      'Attio returned unexpected meeting data.'
    );
  }
  return {
    meeting_id: idObj.meeting_id,
    workspace_id: idObj.workspace_id ?? null,
    title: typeof m.title === 'string' ? m.title : null,
    start:
      typeof m.start === 'string'
        ? m.start
        : (startObj?.datetime ?? startObj?.date ?? null),
    end:
      typeof m.end === 'string'
        ? m.end
        : (endObj?.datetime ?? endObj?.date ?? null),
    is_all_day: Boolean(m.is_all_day),
  };
}

function normalizeCallRecording(
  meetingId: string,
  raw: unknown
): CallRecordingWriteData {
  const outer = (raw && typeof raw === 'object' ? raw : {}) as {
    data?: Record<string, unknown>;
  };
  const rec = (outer.data ?? outer) as Record<string, unknown>;
  const idObj = (rec.id ?? {}) as {
    call_recording_id?: string;
    meeting_id?: string;
  };
  if (!idObj.call_recording_id) {
    throw new PowerUserOperationError(
      502,
      'Attio returned unexpected call recording data.'
    );
  }
  return {
    meeting_id: idObj.meeting_id ?? meetingId,
    call_recording_id: idObj.call_recording_id,
    status: typeof rec.status === 'string' ? rec.status : null,
    web_url: typeof rec.web_url === 'string' ? rec.web_url : null,
    created_at: typeof rec.created_at === 'string' ? rec.created_at : null,
  };
}

async function mutatePowerUserEndpoint(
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
    if (status === 400 || status === 422) {
      throw new PowerUserOperationError(
        status,
        'Attio rejected the meeting or call recording mutation. Check required fields and UUIDs.'
      );
    }
    if (status === 403) {
      throw new PowerUserOperationError(
        403,
        'Attio denied this mutation. Check meeting:read-write and call_recording:read-write scopes.'
      );
    }
    if (status === 404) {
      throw new PowerUserOperationError(
        404,
        'Target meeting or call recording not found.'
      );
    }
    throw new PowerUserOperationError(
      status ?? 502,
      'Attio could not complete the mutation. Verify state before retrying.'
    );
  }
}

export async function createMeeting(params: {
  title: string;
  description?: string;
  start: string;
  end: string;
  is_all_day?: boolean;
  participants?: Array<{ email_address: string; is_organizer?: boolean }>;
  linked_records?: Array<{ object: string; record_id: string }>;
}): Promise<{ data: MeetingWriteData }> {
  const data: Record<string, unknown> = {
    title: params.title.trim(),
    start: params.is_all_day
      ? { date: params.start }
      : { datetime: params.start },
    end: params.is_all_day ? { date: params.end } : { datetime: params.end },
    is_all_day: params.is_all_day ?? false,
    ...(params.description !== undefined
      ? { description: params.description }
      : {}),
    ...(params.participants ? { participants: params.participants } : {}),
    ...(params.linked_records
      ? {
          linked_records: params.linked_records.map((r) => ({
            object: r.object.trim(),
            record_id: assertValidUuid(r.record_id, 'record_id'),
          })),
        }
      : {}),
  };
  const raw = await mutatePowerUserEndpoint('post', '/meetings', { data });
  return { data: normalizeMeeting(raw) };
}

export async function updateMeeting(
  meetingId: string,
  params: {
    title?: string;
    description?: string;
    linked_records?: Array<{ object: string; record_id: string }>;
  }
): Promise<{ data: MeetingWriteData }> {
  const id = assertValidUuid(meetingId, 'meeting_id');
  const data: Record<string, unknown> = {};
  if (params.title !== undefined) data.title = params.title.trim();
  if (params.description !== undefined) data.description = params.description;
  if (params.linked_records !== undefined) {
    data.linked_records = params.linked_records.map((r) => ({
      object: r.object.trim(),
      record_id: assertValidUuid(r.record_id, 'record_id'),
    }));
  }
  if (Object.keys(data).length === 0) {
    throw new PowerUserOperationError(
      400,
      'Supply at least one field to update: title, description, or linked_records.'
    );
  }
  const raw = await mutatePowerUserEndpoint('patch', `/meetings/${id}`, {
    data,
  });
  return { data: normalizeMeeting(raw) };
}

export async function deleteMeeting(
  meetingId: string
): Promise<{ data: MeetingDeleteData }> {
  const id = assertValidUuid(meetingId, 'meeting_id');
  await mutatePowerUserEndpoint('delete', `/meetings/${id}`);
  return { data: { meeting_id: id, deleted: true } };
}

export async function createCallRecording(
  meetingId: string,
  params: {
    video_url: string;
    transcript?: Array<{
      speaker_name?: string;
      speech: string;
      start_time?: number;
      end_time?: number;
    }>;
  }
): Promise<{ data: CallRecordingWriteData }> {
  const id = assertValidUuid(meetingId, 'meeting_id');
  const data: Record<string, unknown> = {
    video_url: params.video_url.trim(),
    ...(params.transcript ? { transcript: params.transcript } : {}),
  };
  const raw = await mutatePowerUserEndpoint(
    'post',
    `/meetings/${id}/call_recordings`,
    { data }
  );
  return { data: normalizeCallRecording(id, raw) };
}

export async function deleteCallRecording(
  meetingId: string,
  callRecordingId: string
): Promise<{ data: CallRecordingDeleteData }> {
  const mId = assertValidUuid(meetingId, 'meeting_id');
  const rId = assertValidUuid(callRecordingId, 'call_recording_id');
  await mutatePowerUserEndpoint(
    'delete',
    `/meetings/${mId}/call_recordings/${rId}`
  );
  return { data: { meeting_id: mId, call_recording_id: rId, deleted: true } };
}
