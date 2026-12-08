/**
 * Ranked content search for Attio notes (`notes_search_content`) and call
 * transcripts (`transcripts_search`) (#1423).
 *
 * Uses bounded public REST v2 pagination, score-aware 429 backoff, BM25 +
 * optional RRF semantic reranking, and honest truncation/partial-error reporting.
 */

import { z } from 'zod';
import { getLazyAttioClient } from '@/api/lazy-client.js';
import { executeScoreAwarePaginatedListRead } from '@/api/operations/list-backoff.js';
import {
  readCallRecording,
  readCallRecordings,
  readMeeting,
  readMeetings,
  type SpeechSegment,
} from '@/api/operations/conversations.js';
import { isValidUUID } from '@/utils/validation/uuid-validation.js';
import { emitProgress } from '@/utils/mcp-progress.js';
import {
  rankDocumentsWithOptionalRerank,
  type RankableDocument,
} from '@/services/search/semantic-rerank.js';

export const NOTES_SEARCH_DEFAULT_MAX_NOTES = 200;
export const NOTES_SEARCH_MAX_NOTES_CAP = 500;
export const TRANSCRIPTS_SEARCH_DEFAULT_MAX_MEETINGS = 20;
export const TRANSCRIPTS_SEARCH_MAX_MEETINGS_CAP = 50;
const NOTES_PAGE_SIZE = 50;
const TRANSCRIPT_CONCURRENCY = 4;

export class ContentSearchError extends Error {
  readonly status: number;
  readonly statusCode: number;
  constructor(status: number, message: string) {
    super(message);
    this.name = 'ContentSearchError';
    this.status = status;
    this.statusCode = status;
  }
}

export const notesSearchContentInputSchema = z.strictObject({
  query: z
    .string()
    .trim()
    .min(1)
    .max(500)
    .describe(
      'Keywords or topic query to search across note titles and bodies.'
    ),
  parent_object: z
    .string()
    .trim()
    .min(1)
    .max(128)
    .optional()
    .describe(
      'Optional Attio object slug (e.g. "companies", "deals", "people") to scope notes.'
    ),
  record_id: z
    .string()
    .trim()
    .min(1)
    .max(128)
    .optional()
    .describe('Optional parent record UUID to scope notes to a single record.'),
  date_from: z
    .string()
    .trim()
    .min(1)
    .max(64)
    .optional()
    .describe('Optional ISO-8601 lower bound on note created_at.'),
  date_to: z
    .string()
    .trim()
    .min(1)
    .max(64)
    .optional()
    .describe('Optional ISO-8601 upper bound on note created_at.'),
  limit: z
    .number()
    .int()
    .min(1)
    .max(50)
    .default(10)
    .describe('Maximum ranked results to return (default 10, max 50).'),
  max_notes: z
    .number()
    .int()
    .min(1)
    .max(NOTES_SEARCH_MAX_NOTES_CAP)
    .default(NOTES_SEARCH_DEFAULT_MAX_NOTES)
    .describe(
      `Maximum notes to scan from Attio (default ${NOTES_SEARCH_DEFAULT_MAX_NOTES}, cap ${NOTES_SEARCH_MAX_NOTES_CAP}).`
    ),
});

export type NotesSearchContentInput = z.infer<
  typeof notesSearchContentInputSchema
>;

export const notesSearchHitSchema = z.strictObject({
  note_id: z.string(),
  title: z.string(),
  parent_object: z.string().nullable(),
  parent_record_id: z.string().nullable(),
  created_at: z.string().nullable(),
  score: z.number(),
  snippet: z.string(),
});

export const notesSearchContentResultData = z.strictObject({
  query: z.string(),
  scanned_count: z.number().int().nonnegative(),
  max_notes: z.number().int().positive(),
  truncated: z.boolean(),
  has_more: z.boolean(),
  rerank_mode: z.enum(['hybrid_rrf', 'lexical_bm25']),
  rerank_provider: z.enum(['workers_ai', 'openai_compatible']).optional(),
  rerank_warning: z.string().optional(),
  results: z.array(notesSearchHitSchema),
});

export type NotesSearchContentResultData = z.infer<
  typeof notesSearchContentResultData
>;

export const transcriptsSearchInputSchema = z.strictObject({
  query: z
    .string()
    .trim()
    .min(1)
    .max(500)
    .describe(
      'Keywords or topic query to search across call transcript segments.'
    ),
  meeting_id: z
    .string()
    .trim()
    .min(1)
    .max(128)
    .optional()
    .describe('Optional single meeting UUID to search.'),
  speaker: z
    .string()
    .trim()
    .min(1)
    .max(128)
    .optional()
    .describe('Optional case-insensitive speaker name filter.'),
  date_from: z
    .string()
    .trim()
    .min(1)
    .max(64)
    .optional()
    .describe('Optional ISO-8601 lower bound on meeting start time.'),
  date_to: z
    .string()
    .trim()
    .min(1)
    .max(64)
    .optional()
    .describe('Optional ISO-8601 upper bound on meeting start time.'),
  limit: z
    .number()
    .int()
    .min(1)
    .max(50)
    .default(10)
    .describe(
      'Maximum ranked transcript excerpts to return (default 10, max 50).'
    ),
  max_meetings: z
    .number()
    .int()
    .min(1)
    .max(TRANSCRIPTS_SEARCH_MAX_MEETINGS_CAP)
    .default(TRANSCRIPTS_SEARCH_DEFAULT_MAX_MEETINGS)
    .describe(
      `Maximum recent meetings to scan when meeting_id is omitted (default ${TRANSCRIPTS_SEARCH_DEFAULT_MAX_MEETINGS}, cap ${TRANSCRIPTS_SEARCH_MAX_MEETINGS_CAP}).`
    ),
});

export type TranscriptsSearchInput = z.infer<
  typeof transcriptsSearchInputSchema
>;

export const transcriptSearchHitSchema = z.strictObject({
  meeting_id: z.string(),
  meeting_title: z.string(),
  call_recording_id: z.string(),
  speaker: z.string().nullable(),
  start_time: z.number().nullable(),
  end_time: z.number().nullable(),
  score: z.number(),
  snippet: z.string(),
});

export const transcriptsSearchResultData = z.strictObject({
  query: z.string(),
  scanned_meetings: z.number().int().nonnegative(),
  scanned_recordings: z.number().int().nonnegative(),
  scanned_segments: z.number().int().nonnegative(),
  max_meetings: z.number().int().positive(),
  truncated: z.boolean(),
  partial: z.boolean(),
  section_errors: z.array(z.string()),
  rerank_mode: z.enum(['hybrid_rrf', 'lexical_bm25']),
  rerank_provider: z.enum(['workers_ai', 'openai_compatible']).optional(),
  rerank_warning: z.string().optional(),
  results: z.array(transcriptSearchHitSchema),
});

export type TranscriptsSearchResultData = z.infer<
  typeof transcriptsSearchResultData
>;

function parseTimestampBound(
  raw: string | undefined,
  fieldName: string
): number | null {
  if (!raw) return null;
  const ms = Date.parse(raw);
  if (Number.isNaN(ms)) {
    throw new ContentSearchError(
      400,
      `Invalid ${fieldName} timestamp "${raw}". Expected an ISO-8601 date string.`
    );
  }
  return ms;
}

function isWithinDateBounds(
  value: string | null | undefined,
  fromMs: number | null,
  toMs: number | null
): boolean {
  if (fromMs === null && toMs === null) return true;
  if (!value) return false;
  const ms = Date.parse(value);
  if (Number.isNaN(ms)) return false;
  if (fromMs !== null && ms < fromMs) return false;
  if (toMs !== null && ms > toMs) return false;
  return true;
}

function readNoteField(
  note: Record<string, unknown>,
  key: string
): string | null {
  const v = note[key];
  return typeof v === 'string' && v.trim() ? v : null;
}

function extractNoteId(
  note: Record<string, unknown>,
  fallbackIdx: number
): string {
  const idObj = note.id as Record<string, unknown> | string | undefined;
  if (typeof idObj === 'string' && idObj) return idObj;
  if (idObj && typeof idObj === 'object' && typeof idObj.note_id === 'string') {
    return idObj.note_id;
  }
  return `note-${fallbackIdx}`;
}

/**
 * Search Attio notes by keywords/topic with optional RRF semantic rerank.
 */
export async function searchNotesContent(
  input: NotesSearchContentInput
): Promise<NotesSearchContentResultData> {
  if (input.record_id && !isValidUUID(input.record_id)) {
    throw new ContentSearchError(
      400,
      `Invalid record_id "${input.record_id}". Expected a valid UUID.`
    );
  }
  const fromMs = parseTimestampBound(input.date_from, 'date_from');
  const toMs = parseTimestampBound(input.date_to, 'date_to');

  const client = getLazyAttioClient();
  const collected: Record<string, unknown>[] = [];
  let offset = 0;
  let hasMore = false;

  while (collected.length < input.max_notes) {
    const remaining = input.max_notes - collected.length;
    const probeExtra = remaining < NOTES_PAGE_SIZE ? 1 : 0;
    const requestLimit = Math.min(NOTES_PAGE_SIZE, remaining + probeExtra);

    const page = await executeScoreAwarePaginatedListRead<
      Record<string, unknown>
    >(
      async (limit: number, pageOffset: number) => {
        const params: Record<string, unknown> = { limit, offset: pageOffset };
        if (input.parent_object) params.parent_object = input.parent_object;
        if (input.record_id) params.parent_record_id = input.record_id;
        const response = await client.get('/notes', { params });
        const data = response?.data?.data;
        return Array.isArray(data) ? (data as Record<string, unknown>[]) : [];
      },
      {
        limit: requestLimit,
        offset,
        operationName: 'notes_search_content',
      }
    );

    if (page.length === 0) {
      hasMore = false;
      break;
    }

    if (collected.length + page.length > input.max_notes) {
      collected.push(...page.slice(0, input.max_notes - collected.length));
      hasMore = true;
      break;
    }

    collected.push(...page);
    offset += page.length;
    await emitProgress({
      progress: collected.length,
      total: input.max_notes,
      message: `Scanned ${collected.length} note(s)`,
    });

    if (page.length < requestLimit) {
      hasMore = false;
      break;
    }
    if (collected.length >= input.max_notes) {
      hasMore = true;
      break;
    }
  }

  const docs: RankableDocument<{
    note_id: string;
    title: string;
    parent_object: string | null;
    parent_record_id: string | null;
    created_at: string | null;
  }>[] = [];

  collected.forEach((note, idx) => {
    const createdAt = readNoteField(note, 'created_at');
    if (!isWithinDateBounds(createdAt, fromMs, toMs)) return;

    const noteId = extractNoteId(note, idx);
    const title = readNoteField(note, 'title') ?? '(untitled note)';
    const body =
      readNoteField(note, 'content_plaintext') ??
      readNoteField(note, 'content_markdown') ??
      readNoteField(note, 'content') ??
      '';
    if (!body && !title) return;

    docs.push({
      id: noteId,
      title,
      text: body || title,
      meta: {
        note_id: noteId,
        title,
        parent_object: readNoteField(note, 'parent_object'),
        parent_record_id: readNoteField(note, 'parent_record_id'),
        created_at: createdAt,
      },
    });
  });

  const ranked = await rankDocumentsWithOptionalRerank(
    docs,
    input.query,
    input.limit
  );

  return {
    query: input.query,
    scanned_count: collected.length,
    max_notes: input.max_notes,
    truncated: hasMore,
    has_more: hasMore,
    rerank_mode: ranked.rerank_mode,
    ...(ranked.rerank_provider
      ? { rerank_provider: ranked.rerank_provider }
      : {}),
    ...(ranked.rerank_warning ? { rerank_warning: ranked.rerank_warning } : {}),
    results: ranked.results.map((r) => ({
      ...r.meta,
      score: r.score,
      snippet: r.snippet,
    })),
  };
}

async function runBoundedPool<T, R>(
  items: readonly T[],
  concurrency: number,
  worker: (item: T) => Promise<R>
): Promise<R[]> {
  const results = new Array<R>(items.length);
  let nextIdx = 0;

  async function runWorker(): Promise<void> {
    while (nextIdx < items.length) {
      const idx = nextIdx++;
      results[idx] = await worker(items[idx]);
    }
  }

  const workers = Array.from(
    { length: Math.min(concurrency, items.length) },
    () => runWorker()
  );
  await Promise.all(workers);
  return results;
}

function getMeetingStartIso(meeting: {
  start?: { datetime?: string | null; date?: string | null } | null;
}): string | null {
  return meeting.start?.datetime ?? meeting.start?.date ?? null;
}

/**
 * Search Attio call recording transcripts with speaker + timestamp attribution.
 */
export async function searchTranscriptsContent(
  input: TranscriptsSearchInput
): Promise<TranscriptsSearchResultData> {
  if (input.meeting_id && !isValidUUID(input.meeting_id)) {
    throw new ContentSearchError(
      400,
      `Invalid meeting_id "${input.meeting_id}". Expected a valid UUID.`
    );
  }
  const fromMs = parseTimestampBound(input.date_from, 'date_from');
  const toMs = parseTimestampBound(input.date_to, 'date_to');
  const speakerFilter = input.speaker?.trim().toLowerCase() || null;

  const sectionErrors: string[] = [];
  let truncated = false;

  interface ScannedMeeting {
    meeting_id: string;
    title: string;
    start_iso: string | null;
  }

  const meetings: ScannedMeeting[] = [];

  if (input.meeting_id) {
    const detail = await readMeeting(input.meeting_id);
    const m = detail.data;
    meetings.push({
      meeting_id: m.id.meeting_id,
      title: m.title || '(untitled meeting)',
      start_iso: getMeetingStartIso(m),
    });
  } else {
    let cursor: string | undefined;
    while (meetings.length < input.max_meetings) {
      const remaining = input.max_meetings - meetings.length;
      const params: Record<string, unknown> = {
        limit: Math.min(50, remaining),
        ...(cursor ? { cursor } : {}),
        ...(input.date_from ? { starts_from: input.date_from } : {}),
        ...(input.date_to ? { ends_before: input.date_to } : {}),
      };
      const page = await readMeetings(params);
      const items = page.data ?? [];
      if (items.length === 0) break;

      for (const m of items) {
        const startIso = getMeetingStartIso(m);
        if (!isWithinDateBounds(startIso, fromMs, toMs)) continue;
        meetings.push({
          meeting_id: m.id.meeting_id,
          title: m.title || '(untitled meeting)',
          start_iso: startIso,
        });
        if (meetings.length >= input.max_meetings) break;
      }

      cursor = page.pagination?.next_cursor ?? undefined;
      if (!cursor) break;
      if (meetings.length >= input.max_meetings) {
        truncated = true;
        break;
      }
    }
  }

  let scannedRecordings = 0;
  let scannedSegments = 0;
  let completedMeetings = 0;

  const docs: RankableDocument<{
    meeting_id: string;
    meeting_title: string;
    call_recording_id: string;
    speaker: string | null;
    start_time: number | null;
    end_time: number | null;
  }>[] = [];

  await runBoundedPool(meetings, TRANSCRIPT_CONCURRENCY, async (meeting) => {
    try {
      const recList = await readCallRecordings(meeting.meeting_id, {
        limit: 20,
      });
      const completed = (recList.data ?? []).filter(
        (r) => r.status === 'completed'
      );

      for (const rec of completed) {
        scannedRecordings += 1;
        const recId = rec.id.call_recording_id;
        try {
          const { segments } = await readCallRecording(
            meeting.meeting_id,
            recId,
            true
          );
          if (!Array.isArray(segments)) continue;

          segments.forEach((seg: SpeechSegment, idx: number) => {
            scannedSegments += 1;
            const speakerName = seg.speaker?.name?.trim() || null;
            if (
              speakerFilter &&
              (!speakerName ||
                !speakerName.toLowerCase().includes(speakerFilter))
            ) {
              return;
            }
            const speech = seg.speech?.trim() || '';
            if (!speech) return;

            docs.push({
              id: `${recId}:${idx}`,
              title: meeting.title,
              text: speech,
              meta: {
                meeting_id: meeting.meeting_id,
                meeting_title: meeting.title,
                call_recording_id: recId,
                speaker: speakerName,
                start_time:
                  typeof seg.start_time === 'number' ? seg.start_time : null,
                end_time:
                  typeof seg.end_time === 'number' ? seg.end_time : null,
              },
            });
          });
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err);
          sectionErrors.push(
            `meeting ${meeting.meeting_id} recording ${recId}: ${msg}`
          );
        }
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      sectionErrors.push(`meeting ${meeting.meeting_id}: ${msg}`);
    } finally {
      completedMeetings += 1;
      await emitProgress({
        progress: completedMeetings,
        total: meetings.length,
        message: `Scanned ${completedMeetings}/${meetings.length} meeting(s) for transcripts`,
      });
    }
  });

  const ranked = await rankDocumentsWithOptionalRerank(
    docs,
    input.query,
    input.limit
  );

  return {
    query: input.query,
    scanned_meetings: meetings.length,
    scanned_recordings: scannedRecordings,
    scanned_segments: scannedSegments,
    max_meetings: input.max_meetings,
    truncated,
    partial: sectionErrors.length > 0,
    section_errors: sectionErrors,
    rerank_mode: ranked.rerank_mode,
    ...(ranked.rerank_provider
      ? { rerank_provider: ranked.rerank_provider }
      : {}),
    ...(ranked.rerank_warning ? { rerank_warning: ranked.rerank_warning } : {}),
    results: ranked.results.map((r) => ({
      ...r.meta,
      score: r.score,
      snippet: r.snippet,
    })),
  };
}
