import type { CallToolResult } from '@modelcontextprotocol/server';
import { AjvJsonSchemaValidator } from '@modelcontextprotocol/sdk/validation/ajv';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createAttioClient } from '@/api/attio-client.js';
import { getLazyAttioClient } from '@/api/lazy-client.js';
import { executeToolRequest } from '@/handlers/tools/dispatcher/core.js';
import { getToolsListPayload } from '@/utils/mcp-discovery.js';
import * as notesApi from '@/objects/notes.js';
import { handleUniversalUpdateNote } from '@/handlers/tool-configs/universal/shared-handlers.js';

vi.mock('@/api/attio-client.js', () => ({
  createAttioClient: vi.fn(),
}));

vi.mock('@/api/lazy-client.js', () => ({
  getLazyAttioClient: vi.fn(),
}));

const meetingId = 'a649e4d9-435c-43fb-83ba-847b4876f27a';
const recordingId = 'aa1dc1d9-93ac-4c6c-987e-16b6eea9aab2';
const listId = '550e8400-e29b-41d4-a716-446655440000';
const entryId = '770e8400-e29b-41d4-a716-446655440002';
const noteId = 'bb1dc1d9-93ac-4c6c-987e-16b6eea9aab3';

function call(name: string, args: Record<string, unknown>) {
  return executeToolRequest({
    method: 'tools/call',
    params: { name, arguments: args },
  }) as Promise<CallToolResult>;
}

describe('Power-user REST v2 tools (#1379)', () => {
  const get = vi.fn();
  const post = vi.fn();
  const patch = vi.fn();
  const put = vi.fn();
  const del = vi.fn();

  beforeEach(() => {
    vi.stubEnv('MCP_TOOLSETS', 'all');
    vi.stubEnv('ATTIO_MCP_TOOL_MODE', 'full');
    const mockClient = { get, post, patch, put, delete: del };
    vi.mocked(createAttioClient).mockReturnValue(
      mockClient as unknown as ReturnType<typeof createAttioClient>
    );
    vi.mocked(getLazyAttioClient).mockReturnValue(
      mockClient as unknown as ReturnType<typeof getLazyAttioClient>
    );
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
    get.mockReset();
    post.mockReset();
    patch.mockReset();
    put.mockReset();
    del.mockReset();
  });

  it('executes read-only Particle SQL via sql_query, blocks mutating SQL, and surfaces Ultra-plan guidance', async () => {
    const validator = new AjvJsonSchemaValidator();
    const def = getToolsListPayload().tools.find(
      (t) => t.name === 'sql_query'
    )!;
    expect(def.annotations).toMatchObject({
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
    });

    const mutating = await call('sql_query', {
      query: 'DELETE FROM companies',
    });
    expect(mutating.isError).toBe(true);
    expect(post).not.toHaveBeenCalled();

    post.mockResolvedValueOnce({
      data: {
        data: [{ name: 'Acme Corp', arr: 50000 }],
      },
    });
    const ok = await call('sql_query', {
      query: 'SELECT name, arr FROM companies LIMIT 1',
    });
    expect(ok.isError).toBe(false);
    expect(post).toHaveBeenCalledWith('/sql', {
      query: 'SELECT name, arr FROM companies LIMIT 1',
    });
    expect(
      validator.getValidator(def.outputSchema!)(ok.structuredContent).valid
    ).toBe(true);

    post.mockRejectedValueOnce({ response: { status: 403 } });
    const ultraErr = await call('sql_query', { query: 'SELECT 1' });
    expect(ultraErr.isError).toBe(true);
    expect(JSON.stringify(ultraErr)).toContain('Ultra');
  });

  it('supports meeting and call-recording create, update, and delete without retries', async () => {
    post.mockResolvedValueOnce({
      data: {
        data: {
          id: { meeting_id: meetingId },
          title: 'Renewal Call',
          start: { datetime: '2026-12-10T18:00:00Z' },
          end: { datetime: '2026-12-10T18:30:00Z' },
          is_all_day: false,
        },
      },
    });
    const created = await call('meetings_create', {
      title: 'Renewal Call',
      start: '2026-12-10T18:00:00Z',
      end: '2026-12-10T18:30:00Z',
    });
    expect(created.isError).toBe(false);

    patch.mockResolvedValueOnce({
      data: {
        data: {
          id: { meeting_id: meetingId },
          title: 'Updated Call',
          is_all_day: false,
        },
      },
    });
    const updated = await call('meetings_update', {
      meeting_id: meetingId,
      title: 'Updated Call',
    });
    expect(updated.isError).toBe(false);

    post.mockResolvedValueOnce({
      data: {
        data: {
          id: { meeting_id: meetingId, call_recording_id: recordingId },
          status: 'processing',
          web_url: 'https://app.attio.com/rec/1',
        },
      },
    });
    const recCreated = await call('call_recordings_create', {
      meeting_id: meetingId,
      video_url: 'https://recordings.example.com/call.mp4',
    });
    expect(recCreated.isError).toBe(false);

    del.mockResolvedValueOnce({ data: {} });
    const recDeleted = await call('call_recordings_delete', {
      meeting_id: meetingId,
      call_recording_id: recordingId,
    });
    expect(recDeleted.isError).toBe(false);

    del.mockResolvedValueOnce({ data: {} });
    const deleted = await call('meetings_delete', { meeting_id: meetingId });
    expect(deleted.isError).toBe(false);

    // UUID pre-validation before hitting Attio
    const badUuid = await call('meetings_delete', { meeting_id: 'bad-id' });
    expect(badUuid.isError).toBe(true);
    expect(del).toHaveBeenCalledTimes(2);
  });

  it('supports PUT overwrite_multiselect on list_entries_update and append/prepend modes on notes_update', async () => {
    put.mockResolvedValueOnce({
      data: {
        data: {
          id: { list_id: listId, entry_id: entryId },
          entry_values: { tags: ['vip'] },
        },
      },
    });
    const listPut = await call('list_entries_update', {
      listId,
      entryId,
      attributes: { tags: ['vip'] },
      overwrite_multiselect: true,
    });
    expect(listPut.isError).toBe(false);
    expect(put).toHaveBeenCalledWith(`/lists/${listId}/entries/${entryId}`, {
      data: { entry_values: { tags: ['vip'] } },
    });

    vi.spyOn(notesApi, 'getNote').mockResolvedValue({
      data: {
        id: { note_id: noteId },
        title: 'Call Note',
        content_plaintext: 'Initial summary',
      },
    } as never);
    const updateSpy = vi.spyOn(notesApi, 'updateNote').mockResolvedValue({
      data: {
        id: { note_id: noteId },
        title: 'Call Note',
        content_plaintext: 'Initial summary\n\nAppended line',
      },
    } as never);

    await handleUniversalUpdateNote({
      note_id: noteId,
      content: 'Appended line',
      mode: 'append',
    } as never);
    expect(updateSpy).toHaveBeenCalledWith(noteId, {
      content: 'Initial summary\n\nAppended line',
    });

    await handleUniversalUpdateNote({
      note_id: noteId,
      content: 'Prepended header',
      mode: 'prepend',
    } as never);
    expect(updateSpy).toHaveBeenLastCalledWith(noteId, {
      content: 'Prepended header\n\nInitial summary',
    });
  });
});
