import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Miniflare } from 'miniflare';
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import {
  createWorkerHarness,
  postRpc,
  type WorkerHarness,
} from '@test/cloudflare/worker-harness.js';

const meeting_id = 'cb59ab17-ad15-460c-a126-0715617c0853';
const call_recording_id = 'e8f2a3b7-9b4d-4c5e-8a1f-3d7b2c5e8f9a';
const args = { meeting_id, call_recording_id, max_bytes: 2048 };
const url = `https://app.attio.com/example/calls/${meeting_id}/${call_recording_id}`;

describe('Worker conversation reads using the active Attio credential', () => {
  let harness: WorkerHarness;
  let worker: Miniflare;
  let revoked = false;
  const credentials: Array<string | null> = [];

  beforeAll(async () => {
    harness = await createWorkerHarness();
    worker = await harness.start({
      banner: "process.env.MCP_DEBUG_REQUESTS = 'true';",
      sessions: {
        allowed: 'conversation-allowed',
        denied: 'conversation-denied',
      },
      outboundService: (request) => {
        expect(request.method).toBe('GET');
        expect(new URL(request.url).pathname).toBe(
          `/v2/meetings/${meeting_id}/call_recordings/${call_recording_id}`
        );
        const credential = request.headers.get('Authorization');
        credentials.push(credential);
        if (credential !== 'Bearer conversation-allowed' || revoked) {
          return Response.json(
            {
              code: 'insufficient_scopes',
              message: 'opaque transcript marker',
            },
            { status: 403 }
          );
        }
        return Response.json({
          data: {
            id: { meeting_id, call_recording_id },
            status: 'completed',
            created_at: '2026-12-01T10:00:00Z',
            web_url: url,
            video_url: 'https://media.invalid/temporary',
            transcript: {
              segments: [
                {
                  speech: 'Read only content. '.repeat(320),
                  start_time: 0,
                  end_time: 50,
                  speaker: { name: 'Example' },
                },
              ],
            },
          },
        });
      },
    });
  }, 120_000);

  afterAll(async () => {
    await harness?.dispose();
  });

  async function transcript(bearer: string, cursor?: string) {
    const response = await postRpc(worker, bearer, 'tools/call', {
      name: 'call_transcripts_get',
      arguments: { ...args, ...(cursor ? { cursor } : {}) },
    });
    expect(response.status).toBe(200);
    return ((await response.json()) as { result: CallToolResult }).result;
  }

  it('isolates allowed and denied calls and rechecks access on continuation', async () => {
    const [allowed, denied] = await Promise.all([
      transcript('allowed'),
      transcript('denied'),
    ]);
    expect(allowed).toMatchObject({
      isError: false,
      structuredContent: { next_cursor: expect.any(String) },
    });
    expect(denied).toMatchObject({
      isError: true,
      structuredContent: { error: { code: 'PERMISSION_DENIED' } },
    });
    expect(JSON.stringify(denied)).not.toContain('opaque transcript marker');
    const cursor = allowed.structuredContent?.next_cursor as string;
    expect(await transcript('denied', cursor)).toMatchObject({
      isError: true,
      structuredContent: { error: { code: 'INVALID_CURSOR' } },
    });
    expect(credentials).toHaveLength(2);
    revoked = true;
    expect(await transcript('allowed', cursor)).toMatchObject({
      isError: true,
      structuredContent: { error: { code: 'PERMISSION_DENIED' } },
    });
    expect(credentials.toSorted()).toEqual([
      'Bearer conversation-allowed',
      'Bearer conversation-allowed',
      'Bearer conversation-denied',
    ]);
  });
});
