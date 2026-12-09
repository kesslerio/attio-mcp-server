import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import {
  workspaceMembersToolConfigs,
  workspaceMembersToolDefinitions,
} from '@/handlers/tool-configs/workspace-members.js';
import { executeToolRequest } from '@/handlers/tools/dispatcher/core.js';
import { buildStructuredToolResult } from '@/handlers/tools/result-contract.js';
import { AjvJsonSchemaValidator } from '@modelcontextprotocol/sdk/validation/ajv';
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import {
  listWorkspaceMembers,
  searchWorkspaceMembers,
  getWorkspaceMember,
  getWorkspaceIdentity,
} from '@/objects/workspace-members.js';
import { EnhancedApiError } from '@/errors/enhanced-api-errors.js';
import type {
  AttioWorkspaceIdentity,
  AttioWorkspaceMember,
} from '@/types/attio.js';

vi.mock('@/objects/workspace-members.js', () => ({
  listWorkspaceMembers: vi.fn(),
  searchWorkspaceMembers: vi.fn(),
  getWorkspaceMember: vi.fn(),
  getWorkspaceIdentity: vi.fn(),
}));

const mockMember: AttioWorkspaceMember = {
  id: {
    workspace_id: 'workspace-123',
    workspace_member_id: 'd28a35f1-5788-49f9-a320-6c8c353147d8',
  },
  first_name: 'Martin',
  last_name: 'Kessler',
  email_address: 'martin@example.com',
  access_level: 'admin',
  created_at: '2026-04-29T00:00:00.000Z',
  updated_at: '2026-04-29T00:00:00.000Z',
};

describe('workspaceMembersToolConfigs', () => {
  beforeEach(() => {
    vi.stubEnv('MCP_TOOLSETS', 'all');
    vi.clearAllMocks();
  });

  it('passes memberId as a string to getWorkspaceMember', async () => {
    vi.mocked(getWorkspaceMember).mockResolvedValue(mockMember);

    await workspaceMembersToolConfigs.getWorkspaceMember.handler({
      memberId: 'd28a35f1-5788-49f9-a320-6c8c353147d8',
    });

    expect(getWorkspaceMember).toHaveBeenCalledWith(
      'd28a35f1-5788-49f9-a320-6c8c353147d8'
    );
  });

  it('trims memberId before calling getWorkspaceMember', async () => {
    vi.mocked(getWorkspaceMember).mockResolvedValue(mockMember);

    await workspaceMembersToolConfigs.getWorkspaceMember.handler({
      memberId: ' d28a35f1-5788-49f9-a320-6c8c353147d8 ',
    });

    expect(getWorkspaceMember).toHaveBeenCalledWith(
      'd28a35f1-5788-49f9-a320-6c8c353147d8'
    );
  });

  it('rejects missing memberId before calling getWorkspaceMember', async () => {
    await expect(
      workspaceMembersToolConfigs.getWorkspaceMember.handler({})
    ).rejects.toThrow('memberId is required');

    expect(getWorkspaceMember).not.toHaveBeenCalled();
  });

  it('rejects non-string memberId before calling getWorkspaceMember', async () => {
    await expect(
      workspaceMembersToolConfigs.getWorkspaceMember.handler({ memberId: 123 })
    ).rejects.toThrow('memberId is required');

    expect(getWorkspaceMember).not.toHaveBeenCalled();
  });

  it('rejects undefined args before calling getWorkspaceMember', async () => {
    await expect(
      workspaceMembersToolConfigs.getWorkspaceMember.handler()
    ).rejects.toThrow('memberId is required');

    expect(getWorkspaceMember).not.toHaveBeenCalled();
  });

  it('passes query as a string to searchWorkspaceMembers', async () => {
    vi.mocked(searchWorkspaceMembers).mockResolvedValue([mockMember]);

    await workspaceMembersToolConfigs.searchWorkspaceMembers.handler({
      query: 'martin',
    });

    expect(searchWorkspaceMembers).toHaveBeenCalledWith('martin');
  });

  it('passes list arguments positionally to listWorkspaceMembers', async () => {
    vi.mocked(listWorkspaceMembers).mockResolvedValue([mockMember]);

    await workspaceMembersToolConfigs.listWorkspaceMembers.handler({
      search: 'martin',
      page: 2,
      pageSize: 50,
    });

    expect(listWorkspaceMembers).toHaveBeenCalledWith('martin', 2, 50);
  });

  it('preserves list defaults when no list arguments are provided', async () => {
    vi.mocked(listWorkspaceMembers).mockResolvedValue([mockMember]);

    await workspaceMembersToolConfigs.listWorkspaceMembers.handler({});

    expect(listWorkspaceMembers).toHaveBeenCalledWith(undefined, 1, 25);
  });

  it('formats get workspace member details', () => {
    const formatted =
      workspaceMembersToolConfigs.getWorkspaceMember.formatResult?.(mockMember);

    expect(formatted).toContain('Workspace Member Details:');
    expect(formatted).toContain('- Name: Martin Kessler');
    expect(formatted).toContain('- ID: d28a35f1-5788-49f9-a320-6c8c353147d8');
  });

  describe('structured envelopes (U4)', () => {
    const call = async (
      key: keyof typeof workspaceMembersToolConfigs,
      args: Record<string, unknown>
    ) => {
      const config = workspaceMembersToolConfigs[key];
      const raw = await (config.handler as (a: unknown) => Promise<unknown>)(
        args
      );
      const result = buildStructuredToolResult(
        config,
        raw,
        args
      ) as CallToolResult & { structuredContent: Record<string, unknown> };
      expect(
        new AjvJsonSchemaValidator().getValidator(config.outputSchema!)(
          result.structuredContent
        ).valid
      ).toBe(true);
      return result;
    };

    it('publishes the roster as a collection with the native member id', async () => {
      vi.mocked(listWorkspaceMembers).mockResolvedValue([mockMember]);

      const result = await call('listWorkspaceMembers', {});

      expect(result.structuredContent).toEqual({
        data: [mockMember],
        count: 1,
        next_cursor: null,
        pagination: { supported: false, truncated: true },
      });
      expect(JSON.parse(result.content[0].text as string)).toEqual(
        result.structuredContent
      );
      // Prose follows the machine channel rather than replacing it.
      expect(result.content[1]?.text).toContain('Found 1 workspace members');
    });

    it('keeps an empty search a collection rather than an error', async () => {
      vi.mocked(searchWorkspaceMembers).mockResolvedValue([]);

      const result = await call('searchWorkspaceMembers', { query: 'nobody' });

      expect(result.structuredContent).toEqual({
        data: [],
        count: 0,
        next_cursor: null,
        pagination: { supported: false, truncated: true },
      });
    });

    it('publishes a single member with workspace_member_id retained', async () => {
      vi.mocked(getWorkspaceMember).mockResolvedValue(mockMember);

      const result = await call('getWorkspaceMember', {
        memberId: mockMember.id.workspace_member_id,
      });

      expect(result.structuredContent).toEqual({ data: mockMember });
      expect(
        (
          result.structuredContent as {
            data: { id: { workspace_member_id: string } };
          }
        ).data.id.workspace_member_id
      ).toBe('d28a35f1-5788-49f9-a320-6c8c353147d8');
    });

    it('reports an unknown member as a structured failure, never empty success', () => {
      expect(() =>
        workspaceMembersToolConfigs.getWorkspaceMember.structuredOutput?.(
          undefined
        )
      ).toThrow('Workspace member not found');
      try {
        workspaceMembersToolConfigs.getWorkspaceMember.structuredOutput?.(null);
        expect.unreachable('expected a not-found failure');
      } catch (error) {
        expect((error as { status?: number }).status).toBe(404);
      }
    });
  });

  describe('workspace_identity_get', () => {
    const mockIdentity: AttioWorkspaceIdentity = {
      active: true,
      workspace_id: '14beef7a-99f7-4534-a87e-70b564330a4c',
      workspace_name: 'Salarya',
      workspace_slug: 'salarya',
      workspace_logo_url: null,
      authorized_by_workspace_member_id: '50cf242c-7fa3-4cad-87d0-75b1af71c57b',
      token_level: 'user',
      token_type: 'Bearer',
      client_id: '1e4a3f7c-8d29-4b51-9e0f-6c3a5d8b21e7',
      iss: 'attio.com',
      iat: 1672585200,
      exp: null,
      scopes: ['note:read-write', 'record_permission:read-write'],
    };

    afterEach(() => {
      vi.unstubAllEnvs();
    });

    it('declares read-only, idempotent, non-destructive annotations and documents teams limitation', () => {
      const def = workspaceMembersToolDefinitions.find(
        (tool) => tool.name === 'workspace_identity_get'
      );
      expect(def).toBeDefined();
      expect(def!.annotations).toMatchObject({
        readOnlyHint: true,
        idempotentHint: true,
        destructiveHint: false,
      });
      expect(def!.facts.operation).toMatchObject({
        authRequired: true,
        action: 'read',
        readOnly: true,
        idempotent: true,
        destructive: false,
      });
      expect(def!.description).toContain('teams');
      expect(def!.inputSchema).toEqual({
        type: 'object',
        properties: {},
        additionalProperties: false,
      });
    });

    it('returns AJV-valid structuredContent and concise prose via dispatcher on success', async () => {
      vi.stubEnv('ATTIO_API_KEY', 'attio_fixture_key_never_expose');
      vi.stubEnv('ATTIO_ACCESS_TOKEN', 'attio_fixture_oauth_never_expose');
      vi.mocked(getWorkspaceIdentity).mockResolvedValue(mockIdentity);

      const result = (await executeToolRequest({
        method: 'tools/call',
        params: {
          name: 'workspace_identity_get',
          arguments: {},
        },
      })) as CallToolResult & {
        structuredContent: Record<string, unknown>;
      };

      expect(result.isError).toBe(false);
      expect(result.structuredContent).toEqual({ data: mockIdentity });
      expect(
        new AjvJsonSchemaValidator().getValidator(
          workspaceMembersToolConfigs.getWorkspaceIdentity.outputSchema!
        )(result.structuredContent).valid
      ).toBe(true);
      expect(JSON.parse(result.content[0].text as string)).toEqual(
        result.structuredContent
      );
      expect(result.content[1]?.text).toContain(
        'Active Attio Workspace Identity:'
      );
      expect(result.content[1]?.text).toContain('Salarya (salarya)');
      expect(result.content[1]?.text).toContain(
        '50cf242c-7fa3-4cad-87d0-75b1af71c57b'
      );
      expect(result.content[1]?.text).toContain('note:read-write');

      const serialized = JSON.stringify(result);
      expect(serialized).not.toContain('attio_fixture_key_never_expose');
      expect(serialized).not.toContain('attio_fixture_oauth_never_expose');
      expect(serialized).not.toContain('Bearer ');
    });

    it('formats inactive token responses cleanly', () => {
      const formatted =
        workspaceMembersToolConfigs.getWorkspaceIdentity.formatResult?.({
          active: false,
          scopes: [],
        });

      expect(formatted).toContain('inactive');
    });

    it('catches formatResult errors and returns a fallback string', () => {
      const formatted =
        workspaceMembersToolConfigs.getWorkspaceIdentity.formatResult?.(
          null as unknown as AttioWorkspaceIdentity
        );

      expect(typeof formatted).toBe('string');
      expect(formatted!.length).toBeGreaterThan(0);
    });

    it('rejects unallowlisted secret keys in structuredOutput via strict schema', () => {
      expect(() =>
        workspaceMembersToolConfigs.getWorkspaceIdentity.structuredOutput?.({
          ...mockIdentity,
          access_token: 'raw-secret',
        })
      ).toThrow();
    });

    it('returns structured UNAUTHENTICATED error on 401 without leaking credentials', async () => {
      vi.stubEnv('ATTIO_ACCESS_TOKEN', 'attio_fixture_secret_401');
      vi.mocked(getWorkspaceIdentity).mockRejectedValue(
        new EnhancedApiError('Unauthorized', 401, '/v2/self', 'GET')
      );

      const result = (await executeToolRequest({
        method: 'tools/call',
        params: {
          name: 'workspace_identity_get',
          arguments: {},
        },
      })) as CallToolResult & {
        structuredContent?: { error?: Record<string, unknown> };
      };

      expect(result.isError).toBe(true);
      expect(result.structuredContent?.error).toMatchObject({
        code: 'UNAUTHENTICATED',
        retryable: false,
      });
      expect(JSON.stringify(result)).not.toContain('attio_fixture_secret_401');
    });

    it('returns structured error when credentials are missing', async () => {
      vi.mocked(getWorkspaceIdentity).mockRejectedValue(
        new Error('Could not initialize Attio client: ATTIO_API_KEY missing')
      );

      const result = (await executeToolRequest({
        method: 'tools/call',
        params: {
          name: 'workspace_identity_get',
          arguments: {},
        },
      })) as CallToolResult & {
        structuredContent?: { error?: Record<string, unknown> };
      };

      expect(result.isError).toBe(true);
      expect(result.structuredContent?.error).toBeDefined();
      expect(result.structuredContent?.error?.retryable).toBe(false);
    });
  });
});
