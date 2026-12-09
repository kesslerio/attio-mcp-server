import type { CallToolResult } from '@modelcontextprotocol/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
beforeEach(() => {
  vi.stubEnv('MCP_TOOLSETS', 'all');
});
import { createAttioClient } from '@/api/attio-client.js';
import { runWithClientContext } from '@/api/client-context.js';
import { executeToolRequest } from '@/handlers/tools/dispatcher/core.js';
import { getToolsListPayload } from '@/utils/mcp-discovery.js';
import { rotateCursorServerKey } from '@/handlers/tools/result-cursor.js';
import { transcriptPage } from '@/handlers/tool-configs/conversations/transcript.js';
import { readCallRecording } from '@/api/operations/conversations.js';

vi.mock('@/api/attio-client.js', () => ({ createAttioClient: vi.fn() }));

const meetingId = 'cb59ab17-ad15-460c-a126-0715617c0853';
const recordingId = 'e8f2a3b7-9b4d-4c5e-8a1f-3d7b2c5e8f9a';
const callUrl = `https://app.attio.com/example/calls/${meetingId}/${recordingId}`;

describe('Attio conversation reads', () => {
  beforeEach(() => {
    vi.stubEnv('MCP_TOOLSETS', 'all');
  });
  afterEach(() => {
    vi.unstubAllEnvs();
  });
  it('uses the nested read endpoint without attaching payload diagnostics', async () => {
    const get = vi.fn().mockResolvedValue({
      data: {
        data: {
          id: { meeting_id: meetingId, call_recording_id: recordingId },
          status: 'completed',
          web_url: callUrl,
          created_at: '2026-12-01T10:00:00Z',
          transcript: null,
          video_url: 'https://media.invalid/temporary',
        },
      },
    });
    vi.mocked(createAttioClient).mockReturnValue({
      get,
    } as unknown as ReturnType<typeof createAttioClient>);

    const result = await readCallRecording(meetingId, recordingId);

    expect(get).toHaveBeenCalledWith(
      `/meetings/${meetingId}/call_recordings/${recordingId}`,
      { params: undefined }
    );
    expect(createAttioClient).toHaveBeenCalledWith(
      expect.objectContaining({
        interceptors: { enableDiagnostics: false },
      })
    );
    expect(result.recording).toEqual({
      id: { meeting_id: meetingId, call_recording_id: recordingId },
      status: 'completed',
      web_url: callUrl,
      created_at: '2026-12-01T10:00:00Z',
    });
  });
});

const get = vi.fn();
const callIds = { meeting_id: meetingId, call_recording_id: recordingId };
const recording = {
  id: callIds,
  status: 'completed',
  web_url: callUrl,
  created_at: '2026-12-01T10:00:00Z',
};
const meeting = {
  id: { meeting_id: meetingId },
  title: 'Example demo',
  start: { datetime: '2026-12-01T10:00:00Z', timezone: null },
  end: { datetime: '2026-12-01T11:00:00Z', timezone: null },
  is_all_day: false,
  participants: [{ email_address: 'demo@example.test', is_organizer: true }],
  linked_records: [
    { object_slug: 'deals', object_id: meetingId, record_id: recordingId },
  ],
};
const segment = (speech: string, speaker = 'iPhone', start_time = 0) => ({
  speech,
  start_time,
  end_time: start_time + 1,
  speaker: { name: speaker },
});
const segments = [
  segment('One ' + 'recording 🔎 '.repeat(550)),
  segment('Two', 'Sam', 61),
];
const transcriptResponse = () => ({
  data: {
    data: {
      ...recording,
      video_url: 'https://media.invalid/temporary',
      transcript: { segments },
    },
  },
});

function call(name: string, args: Record<string, unknown>) {
  return executeToolRequest({
    method: 'tools/call',
    params: { name, arguments: args },
  }) as Promise<CallToolResult>;
}

function compatibility(result: CallToolResult) {
  const [first] = result.content;
  if (first?.type !== 'text') throw new Error('Expected compatibility text');
  return JSON.parse(first.text);
}

describe('conversation tool discovery and dispatch', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    get.mockReset();
  });

  function installMock() {
    vi.mocked(createAttioClient).mockReturnValue({
      get,
    } as unknown as ReturnType<typeof createAttioClient>);
  }

  it('advertises five beta reads and excludes them in search-only mode', async () => {
    const names = [
      'meetings_list',
      'meetings_get',
      'call_recordings_list',
      'call_recordings_get',
      'call_transcripts_get',
    ];
    const advertised = getToolsListPayload().tools.filter(({ name }) =>
      names.includes(name)
    );
    expect(advertised.map(({ name }) => name)).toEqual(names);
    for (const tool of advertised) {
      expect(tool.annotations?.readOnlyHint).toBe(true);
      expect(tool.description?.length).toBeGreaterThan(10);
      expect(tool.outputSchema).toBeDefined();
    }
    vi.stubEnv('ATTIO_MCP_TOOL_MODE', 'search');
    expect(getToolsListPayload().tools.map(({ name }) => name)).toEqual([
      'aaa-health-check',
      'search',
      'fetch',
    ]);
    await expect(call('meetings_list', {})).resolves.toMatchObject({
      isError: true,
      structuredContent: { error: { code: 'PERMISSION_DENIED' } },
    });
  });

  it('preserves filter semantics and wraps native page cursors', async () => {
    installMock();
    get
      .mockResolvedValueOnce({
        data: {
          data: [meeting],
          pagination: { next_cursor: 'native-second-page' },
        },
      })
      .mockResolvedValueOnce({
        data: { data: [meeting], pagination: { next_cursor: null } },
      })
      .mockResolvedValueOnce({ data: { data: meeting } })
      .mockResolvedValueOnce({
        data: { data: [recording], pagination: { next_cursor: null } },
      });
    const args = {
      linked_object: 'deals',
      linked_record_id: recordingId,
      participants: ['demo@example.test'],
      limit: 1,
    };
    const first = await call('meetings_list', args);
    expect(first.isError).toBe(false);
    const page = compatibility(first);
    expect(page).toEqual(first.structuredContent);
    expect(page).toMatchObject({
      count: 1,
      data: [meeting],
      next_cursor: expect.any(String),
    });
    expect(page.next_cursor).not.toEqual('native-second-page');
    expect(get).toHaveBeenNthCalledWith(1, '/meetings', {
      params: { ...args, participants: 'demo@example.test', sort: 'start_asc' },
    });
    const second = await call('meetings_list', {
      ...args,
      cursor: page.next_cursor,
    });
    expect(second.structuredContent?.next_cursor).toBeNull();
    expect(get).toHaveBeenNthCalledWith(2, '/meetings', {
      params: expect.objectContaining({ cursor: 'native-second-page' }),
    });
    expect(
      (await call('meetings_get', { meeting_id: meetingId })).structuredContent
    ).toEqual({ data: meeting });
    expect(
      (await call('call_recordings_list', { meeting_id: meetingId }))
        .structuredContent
    ).toMatchObject({ data: [recording] });
  });

  it('rejects invalid or mixed references without contacting Attio', async () => {
    installMock();
    for (const args of [
      { url: 'not a URL' },
      { url: callUrl.replace('app.attio.com', 'example.test') },
      { url: callUrl, ...callIds },
      { meeting_id: meetingId },
    ]) {
      expect(await call('call_recordings_get', args)).toMatchObject({
        isError: true,
        structuredContent: { error: { code: 'VALIDATION_ERROR' } },
      });
    }
    expect(get).not.toHaveBeenCalled();
    expect(
      await call('meetings_list', { linked_object: 'deals' })
    ).toMatchObject({
      isError: true,
      structuredContent: { error: { code: 'VALIDATION_ERROR' } },
    });
    expect(get).not.toHaveBeenCalled();
  });

  it('keeps safe recovery hints in production without forwarding Attio error text', async () => {
    installMock();
    vi.stubEnv('NODE_ENV', 'production');
    get
      .mockRejectedValueOnce({
        isAxiosError: true,
        response: {
          status: 403,
          data: { message: 'opaque transcript marker' },
        },
      })
      .mockRejectedValueOnce({ isAxiosError: true, response: { status: 400 } });

    const denied = await call('call_recordings_get', callIds);
    expect(denied.structuredContent).toMatchObject({
      error: {
        code: 'PERMISSION_DENIED',
        message: expect.stringContaining('required read scopes'),
      },
    });
    expect(JSON.stringify(denied)).not.toContain('opaque transcript marker');

    expect(
      (await call('meetings_list', { timezone: 'invalid' })).structuredContent
    ).toMatchObject({
      error: {
        code: 'VALIDATION_ERROR',
        message: expect.stringContaining('Check the filters'),
      },
    });
    expect(
      (await call('call_recordings_get', { url: 'https://example.test' }))
        .structuredContent
    ).toMatchObject({
      error: {
        code: 'VALIDATION_ERROR',
        message: expect.stringContaining('copied HTTPS app.attio.com'),
      },
    });
  });

  it('rejects unrelated resource parameters without echoing their values', async () => {
    installMock();
    vi.stubEnv('MCP_DEBUG_REQUESTS', 'true');
    const marker = 'private participant details';
    const logs = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      const result = await call('meetings_list', { resource_type: marker });
      expect(result).toMatchObject({
        isError: true,
        structuredContent: { error: { code: 'VALIDATION_ERROR' } },
      });
      expect(JSON.stringify(result)).not.toContain(marker);
      expect(logs).toHaveBeenCalled();
      expect(JSON.stringify(logs.mock.calls)).not.toContain(marker);
      expect(get).not.toHaveBeenCalled();
    } finally {
      logs.mockRestore();
    }
  });

  it('publishes only projected recording metadata and flags oversized upstream cursors', async () => {
    installMock();
    get.mockResolvedValueOnce(transcriptResponse()).mockResolvedValueOnce({
      data: {
        data: [recording],
        pagination: { next_cursor: 'x'.repeat(320) },
      },
    });
    expect(
      (await call('call_recordings_get', { url: callUrl })).structuredContent
    ).toEqual({ data: recording });
    expect(
      (await call('call_recordings_list', { meeting_id: meetingId }))
        .structuredContent
    ).toMatchObject({
      data: [recording],
      next_cursor: null,
      pagination: { supported: false, truncated: true },
    });
  });

  it('resumes from text, rejects replay, and checks access again for the original caller', async () => {
    installMock();
    get
      .mockResolvedValueOnce(transcriptResponse())
      .mockResolvedValueOnce(transcriptResponse())
      .mockRejectedValueOnce({
        isAxiosError: true,
        response: {
          status: 403,
          data: { transcript: 'private transcript marker' },
        },
      });
    const args = { url: `${callUrl}/transcript`, max_bytes: 2048 };
    const run = (key: string, values: Record<string, unknown>) =>
      runWithClientContext({ ATTIO_API_KEY: key }, () =>
        call('call_transcripts_get', values)
      );

    const first = await run('credential-one', args);
    expect(first.content).toHaveLength(1);
    const page = compatibility(first);
    expect(page).toMatchObject({
      data: {
        status: 'completed',
        text: expect.stringContaining('[00:00] iPhone'),
      },
      next_cursor: expect.any(String),
    });
    const second = { ...callIds, max_bytes: 2048, cursor: page.next_cursor };
    for (const [key, values] of [
      ['credential-two', second],
      ['credential-one', { ...second, format: 'raw' }],
      ['credential-one', { ...second, max_bytes: 3000 }],
    ] as const) {
      expect(await run(key, values)).toMatchObject({
        isError: true,
        structuredContent: { error: { code: 'INVALID_CURSOR' } },
      });
    }
    expect(get).toHaveBeenCalledTimes(1);
    const resume = await run('credential-one', second);
    expect(resume).toMatchObject({
      isError: false,
      structuredContent: { data: { starts_mid_turn: true } },
    });
    const denied = await run('credential-one', {
      ...second,
      cursor: resume.structuredContent?.next_cursor,
    });
    expect(get).toHaveBeenCalledTimes(3);
    expect(denied).toMatchObject({
      isError: true,
      structuredContent: { error: { code: 'PERMISSION_DENIED' } },
    });
    expect(JSON.stringify(denied)).not.toContain('private transcript marker');
    rotateCursorServerKey();
    expect(await run('credential-one', second)).toMatchObject({
      isError: true,
      structuredContent: { error: { code: 'INVALID_CURSOR' } },
    });
    expect(get).toHaveBeenCalledTimes(3);
  });

  it.each([
    ['processing', 'Try again later'],
    ['failed', 'marked this recording as failed'],
    ['completed', 'No transcript is available'],
  ])('explains the %s recording state', async (status, message) => {
    installMock();
    get.mockResolvedValueOnce({
      data: { data: { ...recording, status, transcript: null } },
    });
    expect(
      (await call('call_transcripts_get', callIds)).structuredContent
    ).toMatchObject({
      data: { status, message: expect.stringContaining(message) },
      next_cursor: null,
    });
  });
});

describe('transcript paging', () => {
  it('uses the chosen raw page budget when a speaker label is unusually long', () => {
    const entry = segment('Short utterance', 'device'.repeat(400));
    expect(transcriptPage([entry], 'raw', 0, 8192)).toEqual({
      segments: [entry],
      nextOffset: null,
    });
  });

  it('reconstructs timestamped speech and raw fragments across bounded UTF-8 pages', () => {
    const speech = 'a🔎\\"\n'.repeat(1500);
    const longCall = [
      ...Array.from({ length: 4898 }, (_, index) => segment(`word-${index}`)),
      segment(speech),
      segment('Final', 'Sam', 61),
    ];
    for (const format of ['turns', 'raw'] as const) {
      let offset: number | null = 0;
      const text: string[] = [];
      const raw: string[] = [];
      let pages = 0;
      do {
        const page = transcriptPage(longCall, format, offset, 2048);
        expect(page.nextOffset === null || page.nextOffset > offset).toBe(true);
        const payload = 'text' in page ? page.text : page.segments;
        expect(Buffer.byteLength(JSON.stringify(payload))).toBeLessThanOrEqual(
          2048
        );
        if ('text' in page && page.text !== undefined) text.push(page.text);
        if (page.segments)
          raw.push(...page.segments.map((item) => item.speech));
        offset = page.nextOffset;
        pages++;
      } while (offset !== null);
      expect(pages).toBeGreaterThan(10);
      if (format === 'turns') {
        const expected = `[00:00] iPhone: ${longCall
          .slice(0, -1)
          .map((item) => item.speech)
          .join(' ')}
[01:01] Sam: Final`;
        expect(text.join('')).toEqual(expected);
      } else {
        expect(raw.join('')).toEqual(
          longCall.map((item) => item.speech).join('')
        );
      }
    }
  });
});
