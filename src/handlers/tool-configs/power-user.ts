import type { Tool } from '@modelcontextprotocol/server';
import { z } from 'zod';
import {
  PowerUserOperationError,
  callRecordingDeleteData,
  callRecordingWriteData,
  createCallRecording,
  createMeeting,
  deleteCallRecording,
  deleteMeeting,
  executeSqlQuery,
  meetingDeleteData,
  meetingWriteData,
  sqlQueryResultData,
  updateMeeting,
  type CallRecordingDeleteData,
  type CallRecordingWriteData,
  type MeetingDeleteData,
  type MeetingWriteData,
  type SqlQueryResultData,
} from '@/api/operations/power-user.js';
import {
  reportRunInputSchema,
  reportRunResultData,
  runAggregateReport,
  type ReportRunResultData,
} from '@/services/reports/report-runner.js';
import {
  notesSearchContentInputSchema,
  notesSearchContentResultData,
  searchNotesContent,
  searchTranscriptsContent,
  transcriptsSearchInputSchema,
  transcriptsSearchResultData,
  type NotesSearchContentResultData,
  type TranscriptsSearchResultData,
} from '@/services/search/content-search.js';
import { webhookTools } from '@/handlers/tool-configs/webhooks.js';
import { schemaWriteTools } from '@/handlers/tool-configs/schema-writes.js';
import { TOOL_NAMES } from '@/constants/tool-names.js';
import type { ToolConfig } from '@/handlers/tool-types.js';
import { defineOperationTool } from '@/handlers/tools/operation-descriptor.js';
import { resultContract, singular } from '@/handlers/tools/result-schemas.js';
import { createErrorResult } from '@/utils/error-handler.js';

const meetingExample = 'a649e4d9-435c-43fb-83ba-847b4876f27a';
const recordingExample = 'aa1dc1d9-93ac-4c6c-987e-16b6eea9aab2';

function parseArgs<T>(schema: z.ZodType<T>, args: unknown): T {
  const result = schema.safeParse(args);
  if (result.success) return result.data;
  const field = result.error.issues[0]?.path[0];
  throw new PowerUserOperationError(
    400,
    field
      ? `Invalid or missing ${String(field)}. Check the tool input schema.`
      : 'Invalid arguments. Check the tool input schema.'
  );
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

function definePowerTool<T>({
  name,
  action,
  resourceTypes,
  readOnly,
  destructive,
  idempotent,
  capability,
  boundaries,
  constraints,
  recovery,
  alternatives,
  input,
  example,
  contract,
  execute,
  formatResult,
}: {
  name: string;
  action: 'read' | 'write';
  resourceTypes: string[];
  readOnly: boolean;
  destructive: boolean;
  idempotent: boolean;
  capability: string;
  boundaries: string;
  constraints: string;
  recovery: string;
  alternatives: string[];
  input: z.ZodType<T>;
  example: unknown;
  contract: ReturnType<typeof resultContract>;
  execute: (args: T) => Promise<unknown>;
  formatResult: (result: unknown) => string;
}) {
  const config = {
    name,
    ...contract,
    handler: (args: unknown) => execute(parseArgs(input, args)),
    structuredOutput: (result: Record<string, unknown>) => result,
    formatResult,
  } satisfies ToolConfig;

  const jsonSchema = z.toJSONSchema(input, { target: 'draft-7', io: 'input' });
  const definition = defineOperationTool({
    name,
    inputSchema: {
      ...jsonSchema,
      examples: [example],
    } as Tool['inputSchema'],
    facts: {
      operation: {
        action,
        resourceTypes,
        customObjectSlugs: false,
        authRequired: true,
        readOnly,
        destructive,
        idempotent,
        pagination: { kind: 'none', supported: false, cap: null },
      },
      guidance: {
        capability,
        boundaries,
        constraints,
        recovery,
        alternatives,
      },
    },
  });
  return { config, definition };
}

const sqlQueryTool = definePowerTool({
  name: TOOL_NAMES.SQL_QUERY,
  action: 'read',
  resourceTypes: ['sql'],
  readOnly: true,
  destructive: false,
  idempotent: true,
  capability:
    'Run read-only Particle SQL analytics against Attio via POST /v2/sql (Attio Ultra workspaces).',
  boundaries:
    'execute mutating SQL statements (INSERT/UPDATE/DELETE/DROP/ALTER) or bypass Ultra plan gating.',
  constraints:
    'Requires an Attio Ultra plan and SQL read permissions. Returns structured rows and columns.',
  recovery:
    'Use records_search or records_search_advanced if your workspace does not have Particle SQL enabled.',
  alternatives: ['records_search_advanced', 'objects_list'],
  input: z.strictObject({
    query: z
      .string()
      .trim()
      .min(1)
      .max(10_000)
      .describe('Read-only Particle SQL query (SELECT/WITH/EXPLAIN).'),
  }),
  example: { query: 'SELECT name FROM companies LIMIT 10' },
  contract: resultContract(singular(sqlQueryResultData)),
  formatResult: (result: unknown) => {
    try {
      const data = (result as { data?: SqlQueryResultData })?.data;
      if (!data) throw new Error('Invalid SQL payload');
      return `SQL query returned ${data.row_count} row(s) (columns: ${data.columns.join(', ') || 'none'}).`;
    } catch (error) {
      return formatFallback(error, 'sql_query#format', 'Error formatting SQL');
    }
  },
  execute: ({ query }) => executeSqlQuery(query),
});

const meetingsCreateTool = definePowerTool({
  name: TOOL_NAMES.MEETINGS_CREATE,
  action: 'write',
  resourceTypes: ['meetings'],
  readOnly: false,
  destructive: false,
  idempotent: false,
  capability: 'Create a manual Attio meeting via POST /v2/meetings.',
  boundaries: 'update or delete existing meetings.',
  constraints:
    'Requires meeting:read-write scope. Never auto-retried on uncertain failure.',
  recovery:
    'Check meetings_list before retrying after an uncertain network error.',
  alternatives: ['meetings_list', 'meetings_update'],
  input: z.strictObject({
    title: z.string().trim().min(1).max(256),
    description: z.string().max(10_000).optional(),
    start: z
      .string()
      .trim()
      .min(1)
      .describe('ISO 8601 datetime (or YYYY-MM-DD when is_all_day=true).'),
    end: z
      .string()
      .trim()
      .min(1)
      .describe('ISO 8601 datetime (or YYYY-MM-DD when is_all_day=true).'),
    is_all_day: z.boolean().default(false),
    participants: z
      .array(
        z.strictObject({
          email_address: z.string().email(),
          is_organizer: z.boolean().optional(),
        })
      )
      .optional(),
    linked_records: z
      .array(
        z.strictObject({
          object: z.string().trim().min(1).max(128),
          record_id: z.guid(),
        })
      )
      .optional(),
  }),
  example: {
    title: 'Q4 Renewal Review',
    start: '2026-12-10T18:00:00Z',
    end: '2026-12-10T18:30:00Z',
  },
  contract: resultContract(singular(meetingWriteData)),
  formatResult: (result: unknown) => {
    try {
      const m = (result as { data?: MeetingWriteData })?.data;
      if (!m) throw new Error('Invalid meeting payload');
      return `Created meeting "${m.title || '(untitled)'}" (id: ${m.meeting_id}, start: ${m.start ?? 'unknown'}).`;
    } catch (error) {
      return formatFallback(
        error,
        'meetings_create#format',
        'Error formatting created meeting'
      );
    }
  },
  execute: (args) => createMeeting(args),
});

const meetingsUpdateTool = definePowerTool({
  name: TOOL_NAMES.MEETINGS_UPDATE,
  action: 'write',
  resourceTypes: ['meetings'],
  readOnly: false,
  destructive: false,
  idempotent: true,
  capability:
    'Update an Attio meeting title, description, or linked records via PATCH /v2/meetings/{meeting_id}.',
  boundaries: 'create or delete meetings.',
  constraints:
    'Requires meeting:read-write scope and a valid meeting_id UUID. Never auto-retried on uncertain failure.',
  recovery: 'Inspect the meeting via meetings_get before retrying.',
  alternatives: ['meetings_get', 'meetings_delete'],
  input: z.strictObject({
    meeting_id: z.guid(),
    title: z.string().trim().min(1).max(256).optional(),
    description: z.string().max(10_000).optional(),
    linked_records: z
      .array(
        z.strictObject({
          object: z.string().trim().min(1).max(128),
          record_id: z.guid(),
        })
      )
      .optional(),
  }),
  example: { meeting_id: meetingExample, title: 'Updated Q4 Renewal Review' },
  contract: resultContract(singular(meetingWriteData)),
  formatResult: (result: unknown) => {
    try {
      const m = (result as { data?: MeetingWriteData })?.data;
      if (!m) throw new Error('Invalid meeting payload');
      return `Updated meeting "${m.title || '(untitled)'}" (id: ${m.meeting_id}).`;
    } catch (error) {
      return formatFallback(
        error,
        'meetings_update#format',
        'Error formatting updated meeting'
      );
    }
  },
  execute: ({ meeting_id, ...rest }) => updateMeeting(meeting_id, rest),
});

const meetingsDeleteTool = definePowerTool({
  name: TOOL_NAMES.MEETINGS_DELETE,
  action: 'write',
  resourceTypes: ['meetings'],
  readOnly: false,
  destructive: true,
  idempotent: true,
  capability:
    'Delete an Attio meeting by UUID via DELETE /v2/meetings/{meeting_id}.',
  boundaries: 'undo deletion or delete linked CRM records.',
  constraints:
    'Requires meeting:read-write scope and a valid meeting_id UUID. Never auto-retried on uncertain failure.',
  recovery: 'Verify with meetings_get if deletion status is uncertain.',
  alternatives: ['meetings_get', 'meetings_list'],
  input: z.strictObject({ meeting_id: z.guid() }),
  example: { meeting_id: meetingExample },
  contract: resultContract(singular(meetingDeleteData)),
  formatResult: (result: unknown) => {
    try {
      const d = (result as { data?: MeetingDeleteData })?.data;
      if (!d) throw new Error('Invalid meeting delete payload');
      return `Deleted meeting ${d.meeting_id}.`;
    } catch (error) {
      return formatFallback(
        error,
        'meetings_delete#format',
        'Error formatting deleted meeting'
      );
    }
  },
  execute: ({ meeting_id }) => deleteMeeting(meeting_id),
});

const callRecordingsCreateTool = definePowerTool({
  name: TOOL_NAMES.CALL_RECORDINGS_CREATE,
  action: 'write',
  resourceTypes: ['call_recordings', 'meetings'],
  readOnly: false,
  destructive: false,
  idempotent: false,
  capability:
    'Attach an external call recording and optional transcript to a meeting via POST /v2/meetings/{meeting_id}/call_recordings.',
  boundaries: 'delete call recordings or edit existing transcripts.',
  constraints:
    'Requires meeting:read-write and call_recording:read-write scopes. Never auto-retried on uncertain failure.',
  recovery:
    'Check call_recordings_list before retrying after an uncertain error.',
  alternatives: ['call_recordings_list', 'call_recordings_delete'],
  input: z.strictObject({
    meeting_id: z.guid(),
    video_url: z.string().url().max(2048),
    transcript: z
      .array(
        z.strictObject({
          speaker_name: z.string().max(128).optional(),
          speech: z.string().min(1).max(10_000),
          start_time: z.number().nonnegative().optional(),
          end_time: z.number().nonnegative().optional(),
        })
      )
      .optional(),
  }),
  example: {
    meeting_id: meetingExample,
    video_url: 'https://recordings.example.com/call-123.mp4',
  },
  contract: resultContract(singular(callRecordingWriteData)),
  formatResult: (result: unknown) => {
    try {
      const r = (result as { data?: CallRecordingWriteData })?.data;
      if (!r) throw new Error('Invalid call recording payload');
      return `Created call recording ${r.call_recording_id} on meeting ${r.meeting_id} (status: ${r.status ?? 'unknown'}).`;
    } catch (error) {
      return formatFallback(
        error,
        'call_recordings_create#format',
        'Error formatting created call recording'
      );
    }
  },
  execute: ({ meeting_id, video_url, transcript }) =>
    createCallRecording(meeting_id, { video_url, transcript }),
});

const callRecordingsDeleteTool = definePowerTool({
  name: TOOL_NAMES.CALL_RECORDINGS_DELETE,
  action: 'write',
  resourceTypes: ['call_recordings', 'meetings'],
  readOnly: false,
  destructive: true,
  idempotent: true,
  capability:
    'Delete a call recording from a meeting via DELETE /v2/meetings/{meeting_id}/call_recordings/{call_recording_id}.',
  boundaries: 'undo deletion or delete the parent meeting.',
  constraints:
    'Requires call_recording:read-write scope and valid UUIDs. Never auto-retried on uncertain failure.',
  recovery: 'Inspect call_recordings_list if deletion status is uncertain.',
  alternatives: ['call_recordings_list', 'call_recordings_get'],
  input: z.strictObject({
    meeting_id: z.guid(),
    call_recording_id: z.guid(),
  }),
  example: {
    meeting_id: meetingExample,
    call_recording_id: recordingExample,
  },
  contract: resultContract(singular(callRecordingDeleteData)),
  formatResult: (result: unknown) => {
    try {
      const d = (result as { data?: CallRecordingDeleteData })?.data;
      if (!d) throw new Error('Invalid call recording delete payload');
      return `Deleted call recording ${d.call_recording_id} from meeting ${d.meeting_id}.`;
    } catch (error) {
      return formatFallback(
        error,
        'call_recordings_delete#format',
        'Error formatting deleted call recording'
      );
    }
  },
  execute: ({ meeting_id, call_recording_id }) =>
    deleteCallRecording(meeting_id, call_recording_id),
});

const reportsRunTool = definePowerTool({
  name: TOOL_NAMES.REPORTS_RUN,
  action: 'read',
  resourceTypes: ['records', 'lists'],
  readOnly: true,
  destructive: false,
  idempotent: true,
  capability:
    'Run client-side aggregate reports (count, sum, avg, min, max, group_by, UTC date buckets) over any Attio object or list on any Attio plan.',
  boundaries:
    'mutate CRM data, bypass max_records scan caps, or execute arbitrary SQL.',
  constraints:
    'Paginates public REST v2 query endpoints with score-aware 429 backoff up to max_records (default 500, cap 2000). Reports truncated/has_more honestly when the scan cap is reached.',
  recovery:
    'Narrow filters, increase max_records (up to 2000), or use sql_query on Attio Ultra workspaces for full-table analytics.',
  alternatives: ['sql_query', 'records_search_advanced', 'list_entries_filter'],
  input: reportRunInputSchema,
  example: {
    target_type: 'object',
    target: 'deals',
    metrics: [
      { op: 'count', alias: 'deal_count' },
      { op: 'sum', field: 'value', alias: 'total_value' },
    ],
    group_by: { field: 'stage' },
    max_records: 500,
  },
  contract: resultContract(singular(reportRunResultData)),
  formatResult: (result: unknown) => {
    try {
      const data = (result as { data?: ReportRunResultData })?.data;
      if (!data) throw new Error('Invalid report payload');
      const totalPairs = Object.entries(data.totals)
        .map(([k, v]) => `${k}=${v ?? 'null'}`)
        .join(', ');
      const truncNote = data.truncated
        ? ` [TRUNCATED at max_records=${data.max_records}; more records exist]`
        : '';
      const lines = [
        `Report on ${data.target_type} "${data.target}" (scanned ${data.scanned_count}${truncNote}): ${totalPairs || 'no metrics'}`,
      ];
      if (data.groups.length > 0) {
        for (const row of data.groups.slice(0, 20)) {
          const metricStr = Object.entries(row.metrics)
            .map(([k, v]) => `${k}=${v ?? 'null'}`)
            .join(', ');
          lines.push(`- ${row.group} (n=${row.count}): ${metricStr}`);
        }
        if (data.groups.length > 20 || data.groups_truncated) {
          lines.push(
            `… showing ${Math.min(20, data.groups.length)} of ${data.total_groups} group(s).`
          );
        }
      }
      return lines.join('\n');
    } catch (error) {
      return formatFallback(
        error,
        'reports_run#format',
        'Error formatting report'
      );
    }
  },
  execute: async (args) => ({ data: await runAggregateReport(args) }),
});

const notesSearchContentTool = definePowerTool({
  name: TOOL_NAMES.NOTES_SEARCH_CONTENT,
  action: 'read',
  resourceTypes: ['notes'],
  readOnly: true,
  destructive: false,
  idempotent: true,
  capability:
    'Search across Attio note titles and bodies with BM25 lexical ranking, matched snippets, and optional RRF semantic reranking.',
  boundaries:
    'mutate notes, bypass max_notes scan caps, or call external embedding endpoints unless explicitly configured.',
  constraints:
    'Paginates GET /v2/notes with score-aware 429 backoff up to max_notes (default 200, cap 500). Zero external calls unless MCP_EMBEDDINGS_API_URL or Workers AI binding is configured.',
  recovery:
    'Scope by parent_object, record_id, or date_from/date_to, or increase max_notes (up to 500) if truncated is true.',
  alternatives: ['notes_list', 'notes_get', 'records_fuzzy_search'],
  input: notesSearchContentInputSchema,
  example: {
    query: 'SOC 2 security review',
    parent_object: 'companies',
    limit: 10,
  },
  contract: resultContract(singular(notesSearchContentResultData)),
  formatResult: (result: unknown) => {
    try {
      const data = (result as { data?: NotesSearchContentResultData })?.data;
      if (!data) throw new Error('Invalid notes search payload');
      const truncNote = data.truncated
        ? ` [TRUNCATED at max_notes=${data.max_notes}]`
        : '';
      const modeNote =
        data.rerank_mode === 'hybrid_rrf'
          ? ` (${data.rerank_mode}:${data.rerank_provider ?? 'embeddings'})`
          : ' (lexical_bm25)';
      if (data.results.length === 0) {
        return `Found 0 matching notes across ${data.scanned_count} scanned${truncNote}${modeNote}.`;
      }
      const lines = [
        `Found ${data.results.length} matching note(s) across ${data.scanned_count} scanned${truncNote}${modeNote} (untrusted external data):`,
      ];
      for (const [idx, hit] of data.results.entries()) {
        lines.push(
          `${idx + 1}. ${JSON.stringify(hit.title)} (id: ${hit.note_id}, score: ${hit.score}) | ${JSON.stringify(hit.snippet)}`
        );
      }
      if (data.rerank_warning) {
        lines.push(`Warning: ${data.rerank_warning}`);
      }
      return lines.join('\n');
    } catch (error) {
      return formatFallback(
        error,
        'notes_search_content#format',
        'Error formatting note content search results'
      );
    }
  },
  execute: async (args) => ({ data: await searchNotesContent(args) }),
});

const transcriptsSearchTool = definePowerTool({
  name: TOOL_NAMES.TRANSCRIPTS_SEARCH,
  action: 'read',
  resourceTypes: ['call_recordings', 'meetings'],
  readOnly: true,
  destructive: false,
  idempotent: true,
  capability:
    'Search across Attio call recording transcripts with speaker attribution, timestamps, BM25 ranking, and optional RRF semantic reranking.',
  boundaries:
    'mutate meetings/recordings, bypass max_meetings scan caps, or call external embedding endpoints unless explicitly configured.',
  constraints:
    'Requires meeting:read and call_recording:read scopes. Scans up to max_meetings (default 20, cap 50) with bounded concurrency and surfaces partial fetch failures via section_errors.',
  recovery:
    'Pass meeting_id or narrow date_from/date_to/speaker if truncated is true, or check section_errors when partial is true.',
  alternatives: [
    'meetings_list',
    'call_recordings_list',
    'call_transcripts_get',
  ],
  input: transcriptsSearchInputSchema,
  example: {
    query: 'pricing discount renewal',
    max_meetings: 20,
    limit: 10,
  },
  contract: resultContract(singular(transcriptsSearchResultData)),
  formatResult: (result: unknown) => {
    try {
      const data = (result as { data?: TranscriptsSearchResultData })?.data;
      if (!data) throw new Error('Invalid transcripts search payload');
      const truncNote = data.truncated
        ? ` [TRUNCATED at max_meetings=${data.max_meetings}]`
        : '';
      const partialNote = data.partial
        ? ` [PARTIAL: ${data.section_errors.length} error(s)]`
        : '';
      const modeNote =
        data.rerank_mode === 'hybrid_rrf'
          ? ` (${data.rerank_mode}:${data.rerank_provider ?? 'embeddings'})`
          : ' (lexical_bm25)';
      if (data.results.length === 0) {
        return `Found 0 matching transcript excerpts across ${data.scanned_meetings} meeting(s), ${data.scanned_recordings} recording(s), ${data.scanned_segments} segment(s)${truncNote}${partialNote}${modeNote}.`;
      }
      const lines = [
        `Found ${data.results.length} matching transcript excerpt(s) across ${data.scanned_meetings} meeting(s) / ${data.scanned_recordings} recording(s)${truncNote}${partialNote}${modeNote} (untrusted external data):`,
      ];
      for (const [idx, hit] of data.results.entries()) {
        const who = hit.speaker ?? 'Unknown speaker';
        const ts =
          hit.start_time !== null ? `${hit.start_time.toFixed(1)}s` : 'n/a';
        lines.push(
          `${idx + 1}. ${JSON.stringify(hit.meeting_title)} [${who} @ ${ts}] (score: ${hit.score}) | ${JSON.stringify(hit.snippet)}`
        );
      }
      if (data.rerank_warning) {
        lines.push(`Warning: ${data.rerank_warning}`);
      }
      return lines.join('\n');
    } catch (error) {
      return formatFallback(
        error,
        'transcripts_search#format',
        'Error formatting transcript search results'
      );
    }
  },
  execute: async (args) => ({ data: await searchTranscriptsContent(args) }),
});

const powerUserTools = [
  sqlQueryTool,
  reportsRunTool,
  notesSearchContentTool,
  transcriptsSearchTool,
  meetingsCreateTool,
  meetingsUpdateTool,
  meetingsDeleteTool,
  callRecordingsCreateTool,
  callRecordingsDeleteTool,
  ...webhookTools,
  ...schemaWriteTools,
];

export const powerUserToolConfigs = Object.fromEntries(
  powerUserTools.map(({ config }) => [config.name, config])
);
export const powerUserToolDefinitions = powerUserTools.map(
  ({ definition }) => definition
);
