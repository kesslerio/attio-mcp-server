import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  extractSnippet,
  rankDocumentsWithOptionalRerank,
  scoreDocumentsBm25,
} from '@/services/search/semantic-rerank.js';
import {
  notesSearchContentInputSchema,
  notesSearchContentResultData,
  searchNotesContent,
  searchTranscriptsContent,
  transcriptsSearchInputSchema,
  transcriptsSearchResultData,
} from '@/services/search/content-search.js';
import { runWithClientContext } from '@/api/client-context.js';
import * as lazyClientModule from '@/api/lazy-client.js';
import * as conversationsModule from '@/api/operations/conversations.js';
import { executeToolRequest } from '@/handlers/tools/dispatcher/core.js';
import { getToolsListPayload } from '@/utils/mcp-discovery.js';

describe('semantic-rerank and content/transcript search (#1423)', () => {
  const ORIGINAL_URL = process.env.MCP_EMBEDDINGS_API_URL;
  const ORIGINAL_KEY = process.env.MCP_EMBEDDINGS_API_KEY;
  const ORIGINAL_MODEL = process.env.MCP_EMBEDDINGS_MODEL;
  const ORIGINAL_READ_ONLY = process.env.MCP_READ_ONLY_MODE;

  beforeEach(() => {
    vi.stubEnv('MCP_TOOLSETS', 'all');
    delete process.env.MCP_EMBEDDINGS_API_URL;
    delete process.env.MCP_EMBEDDINGS_API_KEY;
    delete process.env.MCP_EMBEDDINGS_MODEL;
    delete process.env.MCP_READ_ONLY_MODE;
  });

  afterEach(() => {
    for (const [k, v] of [
      ['MCP_EMBEDDINGS_API_URL', ORIGINAL_URL],
      ['MCP_EMBEDDINGS_API_KEY', ORIGINAL_KEY],
      ['MCP_EMBEDDINGS_MODEL', ORIGINAL_MODEL],
      ['MCP_READ_ONLY_MODE', ORIGINAL_READ_ONLY],
    ] as const) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
    vi.restoreAllMocks();
  });

  it('ranks notes with BM25 and makes zero external fetch calls when embeddings are unconfigured', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch');
    const docs = [
      {
        id: 'n1',
        title: 'Security questionnaire',
        text: 'Customer asked for SOC 2 Type II report and penetration test summary.',
        meta: { id: 'n1' },
      },
      {
        id: 'n2',
        title: 'Intro call',
        text: 'General overview of product roadmap and onboarding timeline.',
        meta: { id: 'n2' },
      },
    ];

    const bm25 = scoreDocumentsBm25(docs, 'SOC 2 report');
    expect(bm25[0].doc.id).toBe('n1');
    expect(bm25.length).toBe(1);

    const outcome = await rankDocumentsWithOptionalRerank(
      docs,
      'SOC 2 report',
      10
    );
    expect(outcome.rerank_mode).toBe('lexical_bm25');
    expect(outcome.results).toHaveLength(1);
    expect(outcome.results[0].id).toBe('n1');
    expect(outcome.results[0].snippet).toContain('SOC 2');
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('extracts centered snippets around matching terms', () => {
    const longText = `${'intro '.repeat(35)}Customer requested a 20% annual discount on renewal.${' trailing'.repeat(35)}`;
    const snippet = extractSnippet(longText, 'annual discount', 100);
    expect(snippet).toContain('annual discount');
    expect(snippet.length).toBeLessThanOrEqual(105);
  });

  it('fuses BM25 + semantic similarity via RRF using Cloudflare Workers AI binding', async () => {
    const aiBinding = {
      run: vi.fn().mockResolvedValue({
        data: [
          [1, 0], // query vector ("pricing pushback")
          [0.1, 0.99], // doc 1 (unrelated)
          [0.98, 0.05], // doc 2 (paraphrase: "asked for 20% discount")
        ],
      }),
    };

    const docs = [
      {
        id: 'd1',
        title: 'Kickoff',
        text: 'Discussed technical architecture and SSO.',
        meta: { id: 'd1' },
      },
      {
        id: 'd2',
        title: 'Commercials',
        text: 'CFO asked for a 20% discount on the multi-year renewal.',
        meta: { id: 'd2' },
      },
    ];

    const outcome = await runWithClientContext({ aiBinding }, () =>
      rankDocumentsWithOptionalRerank(docs, 'pricing pushback', 5)
    );

    expect(aiBinding.run).toHaveBeenCalledWith(
      '@cf/baai/bge-small-en-v1.5',
      expect.objectContaining({ text: expect.any(Array) })
    );
    expect(outcome.rerank_mode).toBe('hybrid_rrf');
    expect(outcome.rerank_provider).toBe('workers_ai');
    expect(outcome.results[0].id).toBe('d2');
  });

  it('supports OpenAI-compatible /v1/embeddings and falls back cleanly on HTTP failure', async () => {
    process.env.MCP_EMBEDDINGS_API_URL = 'http://localhost:11434/v1/embeddings';
    process.env.MCP_EMBEDDINGS_MODEL = 'nomic-embed-text';

    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            data: [
              { index: 0, embedding: [1, 0] },
              { index: 1, embedding: [0.95, 0.1] },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        )
      )
      .mockResolvedValueOnce(
        new Response('service unavailable', { status: 503 })
      );

    const docs = [
      {
        id: 'n1',
        title: 'Renewal',
        text: 'Customer asked about enterprise pricing tiers.',
        meta: { id: 'n1' },
      },
    ];

    const ok = await rankDocumentsWithOptionalRerank(docs, 'pricing', 5);
    expect(ok.rerank_mode).toBe('hybrid_rrf');
    expect(ok.rerank_provider).toBe('openai_compatible');
    expect(fetchSpy).toHaveBeenCalledTimes(1);

    const fallback = await rankDocumentsWithOptionalRerank(docs, 'pricing', 5);
    expect(fallback.rerank_mode).toBe('lexical_bm25');
    expect(fallback.rerank_warning).toContain('HTTP 503');
    expect(fallback.results[0].id).toBe('n1');
  });

  it('paginates notes_search_content with date bounds and truncation honesty', async () => {
    const get = vi.fn().mockResolvedValue({
      data: {
        data: [
          {
            id: { note_id: 'note-1' },
            title: 'SOC 2 Audit',
            content_plaintext: 'Sent SOC 2 report to Acme security team.',
            parent_object: 'companies',
            parent_record_id: '11111111-1111-4111-8111-111111111111',
            created_at: '2026-12-01T10:00:00Z',
          },
          {
            id: { note_id: 'note-2' },
            title: 'Old SOC 2 note',
            content_plaintext: 'SOC 2 mentioned in 2024.',
            parent_object: 'companies',
            parent_record_id: '11111111-1111-4111-8111-111111111111',
            created_at: '2024-01-01T10:00:00Z',
          },
          {
            id: { note_id: 'note-3' },
            title: 'Extra note beyond cap',
            content_plaintext: 'Unrelated.',
            created_at: '2026-12-02T10:00:00Z',
          },
        ],
      },
    });
    vi.spyOn(lazyClientModule, 'getLazyAttioClient').mockReturnValue({
      get,
    } as never);

    const input = notesSearchContentInputSchema.parse({
      query: 'SOC 2',
      date_from: '2026-01-01T00:00:00Z',
      max_notes: 2,
      limit: 5,
    });
    const result = await searchNotesContent(input);
    expect(notesSearchContentResultData.parse(result)).toEqual(result);
    expect(result.scanned_count).toBe(2);
    expect(result.truncated).toBe(true);
    expect(result.results).toHaveLength(1);
    expect(result.results[0].note_id).toBe('note-1');
  });

  it('searches transcripts with speaker/timestamp attribution and reports partial errors honestly', async () => {
    vi.spyOn(conversationsModule, 'readMeetings').mockResolvedValue({
      data: [
        {
          id: { meeting_id: '22222222-2222-4222-8222-222222222222' },
          title: 'Acme Renewal Call',
          start: { datetime: '2026-12-05T18:00:00Z' },
        },
        {
          id: { meeting_id: '33333333-3333-4333-8333-333333333333' },
          title: 'Failed Recordings Call',
          start: { datetime: '2026-12-06T18:00:00Z' },
        },
      ],
      pagination: { next_cursor: null },
    } as never);

    vi.spyOn(conversationsModule, 'readCallRecordings').mockImplementation(
      async (meetingId: string) => {
        if (meetingId === '33333333-3333-4333-8333-333333333333') {
          throw new Error('403 missing call_recording:read');
        }
        return {
          data: [
            {
              id: { call_recording_id: 'rec-1' },
              status: 'completed',
            },
          ],
          pagination: { next_cursor: null },
        } as never;
      }
    );

    vi.spyOn(conversationsModule, 'readCallRecording').mockResolvedValue({
      recording: { id: { call_recording_id: 'rec-1' }, status: 'completed' },
      segments: [
        {
          speech: 'We need a 15% pricing discount for a 2-year commitment.',
          start_time: 124.5,
          end_time: 131.0,
          speaker: { name: 'Jane Doe' },
        },
        {
          speech: 'Let me check with finance on pricing.',
          start_time: 132.0,
          end_time: 136.0,
          speaker: { name: 'Account Exec' },
        },
      ],
    } as never);

    const input = transcriptsSearchInputSchema.parse({
      query: 'pricing discount',
      speaker: 'jane',
      limit: 5,
    });
    const result = await searchTranscriptsContent(input);
    expect(transcriptsSearchResultData.parse(result)).toEqual(result);
    expect(result.scanned_meetings).toBe(2);
    expect(result.scanned_recordings).toBe(1);
    expect(result.scanned_segments).toBe(2);
    expect(result.partial).toBe(true);
    expect(result.section_errors).toHaveLength(1);
    expect(result.results).toHaveLength(1);
    expect(result.results[0]).toMatchObject({
      meeting_id: '22222222-2222-4222-8222-222222222222',
      meeting_title: 'Acme Renewal Call',
      call_recording_id: 'rec-1',
      speaker: 'Jane Doe',
      start_time: 124.5,
      end_time: 131.0,
    });
  });

  it('dispatches notes_search_content and transcripts_search in MCP_READ_ONLY_MODE', async () => {
    process.env.MCP_READ_ONLY_MODE = 'true';

    const tools = getToolsListPayload().tools;
    expect(tools.some((t) => t.name === 'notes_search_content')).toBe(true);
    expect(tools.some((t) => t.name === 'transcripts_search')).toBe(true);

    vi.spyOn(lazyClientModule, 'getLazyAttioClient').mockReturnValue({
      get: vi.fn().mockResolvedValue({ data: { data: [] } }),
    } as never);

    const res = await executeToolRequest({
      method: 'tools/call',
      params: {
        name: 'notes_search_content',
        arguments: { query: 'onboarding' },
      },
    });
    expect(res.isError).toBe(false);
  });
});
