import type { CallToolResult } from '@modelcontextprotocol/server';
import { AjvJsonSchemaValidator } from '@modelcontextprotocol/sdk/validation/ajv';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createAttioClient } from '@/api/attio-client.js';
import { executeToolRequest } from '@/handlers/tools/dispatcher/core.js';
import { getToolsListPayload } from '@/utils/mcp-discovery.js';

vi.mock('@/api/attio-client.js', () => ({
  createAttioClient: vi.fn(),
}));

const workspaceId = '14beef7a-99f7-4534-a87e-70b564330a4c';
const fileId = 'aa1dc1d9-93ac-4c6c-987e-16b6eea9aab2';
const recordId = 'bf071e1f-6035-429d-b874-d83ea64ea13b';

function call(name: string, args: Record<string, unknown>) {
  return executeToolRequest({
    method: 'tools/call',
    params: { name, arguments: args },
  }) as Promise<CallToolResult>;
}

describe('Read-only file lookup tools (#1153)', () => {
  const get = vi.fn();

  beforeEach(() => {
    vi.stubEnv('MCP_TOOLSETS', 'all');
    vi.stubEnv('ATTIO_MCP_TOOL_MODE', 'full');
    vi.mocked(createAttioClient).mockReturnValue({
      get,
    } as unknown as ReturnType<typeof createAttioClient>);
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    get.mockReset();
    vi.mocked(createAttioClient).mockReset();
  });

  it('exposes only read-only file lookup tools with no upload or delete tools in v1', () => {
    const fileTools = getToolsListPayload().tools.filter((t) =>
      t.name.startsWith('files_')
    );
    expect(fileTools.map((t) => t.name).sort()).toEqual([
      'files_get',
      'files_get_download',
      'files_list',
    ]);
    for (const tool of fileTools) {
      expect(tool.annotations).toMatchObject({
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
      });
    }
  });

  it('lists files, fetches file metadata, and retrieves download metadata with schema validation', async () => {
    const validator = new AjvJsonSchemaValidator();
    const tools = getToolsListPayload().tools;

    get.mockResolvedValueOnce({
      data: {
        data: [
          {
            id: { workspace_id: workspaceId, file_id: fileId },
            name: 'Q4-Proposal.pdf',
            mime_type: 'application/pdf',
            size_bytes: 204800,
            storage_provider: 'attio',
            object_slug: 'deals',
            record_id: recordId,
            created_at: '2026-12-06T10:00:00Z',
          },
        ],
      },
    });
    const listRes = await call('files_list', {
      object: 'deals',
      record_id: recordId,
      limit: 10,
    });
    expect(listRes.isError).toBe(false);
    expect(get).toHaveBeenCalledWith('/files', {
      params: { object: 'deals', record_id: recordId, limit: 10 },
    });
    expect(
      validator.getValidator(
        tools.find((t) => t.name === 'files_list')!.outputSchema!
      )(listRes.structuredContent).valid
    ).toBe(true);

    get.mockResolvedValueOnce({
      data: {
        data: {
          id: { workspace_id: workspaceId, file_id: fileId },
          name: 'Q4-Proposal.pdf',
          mime_type: 'application/pdf',
          size_bytes: 204800,
        },
      },
    });
    const getRes = await call('files_get', { file_id: fileId });
    expect(getRes.isError).toBe(false);
    expect(get).toHaveBeenLastCalledWith(`/files/${fileId}`, {
      params: undefined,
    });
    expect(
      validator.getValidator(
        tools.find((t) => t.name === 'files_get')!.outputSchema!
      )(getRes.structuredContent).valid
    ).toBe(true);

    get.mockResolvedValueOnce({
      data: {
        data: {
          download_url: 'https://files.attio.example/signed/abc',
          expires_at: '2026-12-06T11:00:00Z',
        },
      },
    });
    const dlRes = await call('files_get_download', { file_id: fileId });
    expect(dlRes.isError).toBe(false);
    expect(
      validator.getValidator(
        tools.find((t) => t.name === 'files_get_download')!.outputSchema!
      )(dlRes.structuredContent).valid
    ).toBe(true);
  });

  it('validates inputs and returns targeted guidance when Files API is beta-gated or unavailable', async () => {
    const missingObject = await call('files_list', { record_id: recordId });
    expect(missingObject.isError).toBe(true);

    const badUuid = await call('files_get', { file_id: 'not-a-uuid' });
    expect(badUuid.isError).toBe(true);
    expect(get).not.toHaveBeenCalled();

    for (const status of [403, 404, 501]) {
      get.mockRejectedValueOnce({ response: { status } });
      const err = await call('files_get', { file_id: fileId });
      expect(err.isError).toBe(true);
      expect(JSON.stringify(err)).toContain('Files API');
    }
  });
});
