import { describe, it, expect, beforeEach, vi } from 'vitest';
import {
  getWorkspaceIdentity,
  getWorkspaceMember,
} from '@/api/operations/workspace-members.js';
import type { AttioWorkspaceMember } from '@/types/attio.js';

const mockGet = vi.fn();
const mockClient = {
  get: mockGet,
};

let clientResolverImpl: () => unknown = () => mockClient;
let lazyClientImpl: () => unknown = () => mockClient;

vi.mock('@/utils/client-resolver.js', () => ({
  getValidatedAttioClient: () => clientResolverImpl(),
}));

vi.mock('@/api/lazy-client.js', () => ({
  getLazyAttioClient: () => lazyClientImpl(),
}));

vi.mock('@/api/operations/retry.js', () => ({
  callWithRetry: vi.fn((fn) => fn()),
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

describe('workspace member API operations', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    clientResolverImpl = () => mockClient;
    lazyClientImpl = () => mockClient;
  });

  describe('getWorkspaceMember', () => {
    it('calls the documented workspace member path with the UUID string', async () => {
      mockGet.mockResolvedValue({ data: { data: mockMember } });

      await getWorkspaceMember('d28a35f1-5788-49f9-a320-6c8c353147d8');

      expect(mockGet).toHaveBeenCalledWith(
        '/workspace_members/d28a35f1-5788-49f9-a320-6c8c353147d8'
      );
    });

    it('returns the workspace member response data unchanged', async () => {
      mockGet.mockResolvedValue({ data: { data: mockMember } });

      const result = await getWorkspaceMember(
        'd28a35f1-5788-49f9-a320-6c8c353147d8'
      );

      expect(result).toBe(mockMember);
    });

    it('throws when the response does not include a workspace member', async () => {
      mockGet.mockResolvedValue({ data: {} });

      await expect(
        getWorkspaceMember('d28a35f1-5788-49f9-a320-6c8c353147d8')
      ).rejects.toThrow(
        "Workspace member 'd28a35f1-5788-49f9-a320-6c8c353147d8' not found in current workspace"
      );
    });
  });

  describe('getWorkspaceIdentity', () => {
    it('calls GET /self and returns normalized active workspace identity metadata', async () => {
      mockGet.mockResolvedValue({
        data: {
          active: true,
          scope: 'record_permission:read-write user_management:read',
          client_id: '3b9d6c14-72af-4e08-8d5b-0a7f2e91c463',
          token_type: 'Bearer',
          exp: null,
          iat: 1672585200,
          sub: '14beef7a-99f7-4534-a87e-70b564330a4c',
          aud: '3b9d6c14-72af-4e08-8d5b-0a7f2e91c463',
          iss: 'attio.com',
          token_level: 'workspace',
          authorized_by_workspace_member_id:
            '50cf242c-7fa3-4cad-87d0-75b1af71c57b',
          workspace_id: '14beef7a-99f7-4534-a87e-70b564330a4c',
          workspace_name: 'Salarya',
          workspace_slug: 'salarya',
          workspace_logo_url: null,
        },
      });

      const result = await getWorkspaceIdentity();

      expect(mockGet).toHaveBeenCalledWith('/self');
      expect(result).toEqual({
        active: true,
        workspace_id: '14beef7a-99f7-4534-a87e-70b564330a4c',
        workspace_name: 'Salarya',
        workspace_slug: 'salarya',
        workspace_logo_url: null,
        authorized_by_workspace_member_id:
          '50cf242c-7fa3-4cad-87d0-75b1af71c57b',
        token_level: 'workspace',
        token_type: 'Bearer',
        client_id: '3b9d6c14-72af-4e08-8d5b-0a7f2e91c463',
        iss: 'attio.com',
        iat: 1672585200,
        exp: null,
        scopes: ['record_permission:read-write', 'user_management:read'],
      });
    });

    it('handles inactive RFC 7662 responses cleanly', async () => {
      mockGet.mockResolvedValue({ data: { active: false } });

      const result = await getWorkspaceIdentity();

      expect(result).toEqual({
        active: false,
        scopes: [],
      });
    });

    it('strips raw secrets and unallowlisted fields from upstream responses', async () => {
      mockGet.mockResolvedValue({
        data: {
          active: true,
          scope: 'note:read',
          token_level: 'user',
          workspace_id: '14beef7a-99f7-4534-a87e-70b564330a4c',
          workspace_name: 'Salarya',
          workspace_slug: 'salarya',
          access_token: 'attio_fixture_secret_token_do_not_leak',
          refresh_token: 'attio_fixture_refresh_secret_do_not_leak',
          api_key: 'attio_fixture_api_key_do_not_leak',
          authorization: 'Bearer attio_fixture_bearer_do_not_leak',
          sub: 'wsm_opaque_subject',
          aud: 'opaque_aud',
        },
      });

      const result = await getWorkspaceIdentity();
      const serialized = JSON.stringify(result);

      expect(result).toEqual({
        active: true,
        workspace_id: '14beef7a-99f7-4534-a87e-70b564330a4c',
        workspace_name: 'Salarya',
        workspace_slug: 'salarya',
        token_level: 'user',
        scopes: ['note:read'],
      });
      for (const secret of [
        'access_token',
        'refresh_token',
        'api_key',
        'authorization',
        'do_not_leak',
        'wsm_opaque_subject',
      ]) {
        expect(serialized).not.toContain(secret);
      }
    });

    it('unwraps data-enveloped responses defensively', async () => {
      mockGet.mockResolvedValue({
        data: {
          data: {
            active: true,
            workspace_id: 'ws-wrapped',
            workspace_name: 'Wrapped Workspace',
            scope: 'record_permission:read',
          },
        },
      });

      const result = await getWorkspaceIdentity();

      expect(result).toEqual({
        active: true,
        workspace_id: 'ws-wrapped',
        workspace_name: 'Wrapped Workspace',
        scopes: ['record_permission:read'],
      });
    });

    it('throws on malformed responses missing the active boolean', async () => {
      mockGet.mockResolvedValue({ data: { workspace_id: 'ws-1' } });

      await expect(getWorkspaceIdentity()).rejects.toThrow(
        'Invalid workspace identity response from Attio /v2/self'
      );
    });

    it('propagates 401 unauthorized API errors', async () => {
      const authError = Object.assign(new Error('Unauthorized'), {
        status: 401,
      });
      mockGet.mockRejectedValue(authError);

      await expect(getWorkspaceIdentity()).rejects.toThrow('Unauthorized');
    });

    it('throws a clear initialization error when credentials are missing', async () => {
      clientResolverImpl = () => {
        throw new Error('ATTIO_API_KEY is not configured');
      };
      lazyClientImpl = () => {
        throw new Error('ATTIO_API_KEY is not configured');
      };

      await expect(getWorkspaceIdentity()).rejects.toThrow(
        'Could not initialize Attio client: ATTIO_API_KEY is not configured'
      );
    });
  });
});
