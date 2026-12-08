import type { CallToolResult } from '@modelcontextprotocol/server';
import { AjvJsonSchemaValidator } from '@modelcontextprotocol/sdk/validation/ajv';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createAttioClient } from '@/api/attio-client.js';
import { listNotes } from '@/objects/notes.js';
import { executeToolRequest } from '@/handlers/tools/dispatcher/core.js';
import { getToolsListPayload } from '@/utils/mcp-discovery.js';

vi.mock('@/api/attio-client.js', () => ({
  createAttioClient: vi.fn(),
}));

vi.mock('@/objects/notes.js', async () => {
  const actual =
    await vi.importActual<typeof import('@/objects/notes.js')>(
      '@/objects/notes.js'
    );
  return {
    ...actual,
    listNotes: vi.fn(),
  };
});

const workspaceId = '14beef7a-99f7-4534-a87e-70b564330a4c';
const objectId = '97052eb9-e65e-443f-a297-f2d9a4a7f795';
const recordId = 'bf071e1f-6035-429d-b874-d83ea64ea13b';
const noteId = 'aa1dc1d9-93ac-4c6c-987e-16b6eea9aab2';

function call(name: string, args: Record<string, unknown>) {
  return executeToolRequest({
    method: 'tools/call',
    params: { name, arguments: args },
  }) as Promise<CallToolResult>;
}

describe('Cross-object fuzzy search and workspace-wide notes (#1378)', () => {
  const post = vi.fn();

  beforeEach(() => {
    vi.stubEnv('ATTIO_MCP_TOOL_MODE', 'full');
    vi.mocked(createAttioClient).mockReturnValue({
      post,
    } as unknown as ReturnType<typeof createAttioClient>);
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    post.mockReset();
    vi.mocked(createAttioClient).mockReset();
    vi.mocked(listNotes).mockReset();
  });

  it('searches across default and custom objects via POST /v2/objects/records/search', async () => {
    const validator = new AjvJsonSchemaValidator();
    const def = getToolsListPayload().tools.find(
      (t) => t.name === 'records_fuzzy_search'
    )!;
    expect(def.annotations).toMatchObject({
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
    });

    post.mockResolvedValueOnce({
      data: {
        data: [
          {
            id: {
              workspace_id: workspaceId,
              object_id: objectId,
              record_id: recordId,
            },
            record_text: 'Acme Corp',
            record_image: null,
            object_slug: 'companies',
            domains: ['acme.com'],
          },
          {
            id: {
              workspace_id: workspaceId,
              object_id: objectId,
              record_id: noteId,
            },
            record_text: 'Acme Partnership',
            object_slug: 'partnerships',
          },
        ],
      },
    });

    const result = await call('records_fuzzy_search', {
      query: 'Acme',
      objects: ['companies', 'partnerships'],
      limit: 5,
    });

    expect(result.isError).toBe(false);
    expect(post).toHaveBeenCalledWith('/objects/records/search', {
      query: 'Acme',
      objects: ['companies', 'partnerships'],
      request_as: { type: 'workspace' },
      limit: 5,
    });
    expect(
      validator.getValidator(def.outputSchema!)(result.structuredContent).valid
    ).toBe(true);
    const companion = result.content[1];
    expect(companion?.type).toBe('text');
    if (companion?.type === 'text') {
      expect(companion.text).toContain('untrusted CRM data');
      expect(companion.text).toContain('Acme Corp');
    }
  });

  it('defaults objects to companies, people, deals and maps upstream errors safely', async () => {
    post.mockResolvedValueOnce({ data: { data: [] } });
    const empty = await call('records_fuzzy_search', { query: 'NoMatch' });
    expect(empty.isError).toBe(false);
    expect(post).toHaveBeenCalledWith('/objects/records/search', {
      query: 'NoMatch',
      objects: ['companies', 'people', 'deals'],
      request_as: { type: 'workspace' },
      limit: 10,
    });

    post.mockRejectedValueOnce({ response: { status: 403 } });
    const denied = await call('records_fuzzy_search', { query: 'Acme' });
    expect(denied.isError).toBe(true);
  });

  it('supports workspace-wide notes_list with no parent filter and custom object slugs', async () => {
    vi.mocked(listNotes).mockResolvedValueOnce({
      data: [
        {
          id: { workspace_id: workspaceId, note_id: noteId },
          parent_object: 'companies',
          parent_record_id: recordId,
          title: 'Workspace Note',
          content_plaintext: 'Body preview',
          created_at: '2026-12-05T10:00:00.000Z',
        },
      ],
      meta: {},
    } as never);

    const workspaceRes = await call('notes_list', { limit: 10 });
    expect(workspaceRes.isError).toBe(false);
    expect(listNotes).toHaveBeenCalledWith({
      limit: 11,
      offset: 0,
    });

    vi.mocked(listNotes).mockResolvedValueOnce({
      data: [],
      meta: {},
    } as never);

    const customObjRes = await call('notes_list', {
      resource_type: 'partnerships',
      record_id: recordId,
      limit: 5,
    });
    expect(customObjRes.isError).toBe(false);
    expect(listNotes).toHaveBeenLastCalledWith({
      parent_object: 'partnerships',
      parent_record_id: recordId,
      limit: 6,
      offset: 0,
    });

    const missingObject = await call('notes_list', { record_id: recordId });
    expect(missingObject.isError).toBe(true);

    const badUuid = await call('notes_list', {
      resource_type: 'companies',
      record_id: 'not-a-uuid',
    });
    expect(badUuid.isError).toBe(true);
  });
});
