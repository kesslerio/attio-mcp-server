/**
 * Workspace Members operations for Attio
 */
import { getLazyAttioClient } from '@/api/lazy-client.js';
import { getValidatedAttioClient } from '@/utils/client-resolver.js';
import type { AxiosInstance } from 'axios';
import {
  AttioWorkspaceMember,
  AttioWorkspaceIdentity,
  AttioListResponse,
} from '@/types/attio.js';
import { callWithRetry, RetryConfig } from '@/api/operations/retry.js';
import { debug, OperationType } from '@/utils/logger.js';

/**
 * List workspace members with pagination and search
 * @param search - Optional search query for filtering members by name, email, or role
 * @param page - Page number (default: 1)
 * @param pageSize - Results per page (default: 25, max: 100)
 * @param retryConfig - Optional retry configuration for failed requests
 * @returns Array of workspace members matching the search criteria
 */
export async function listWorkspaceMembers(
  search?: string,
  page: number = 1,
  pageSize: number = 25,
  retryConfig?: Partial<RetryConfig>
): Promise<AttioWorkspaceMember[]> {
  const api = resolveAttioClient();
  const params = new URLSearchParams();
  params.append('page', String(page));
  params.append('pageSize', String(pageSize));
  if (search) params.append('search', search);

  const path = `/workspace_members?${params.toString()}`;

  return callWithRetry(
    async () => {
      debug(
        'workspace-members.listWorkspaceMembers',
        'Fetching workspace members',
        { path, search, page, pageSize },
        'listWorkspaceMembers',
        OperationType.API_CALL
      );

      const res = await api.get<AttioListResponse<AttioWorkspaceMember>>(path);
      const members = res?.data?.data || [];

      debug(
        'workspace-members.listWorkspaceMembers',
        'Workspace members fetched',
        { count: members.length },
        'listWorkspaceMembers',
        OperationType.API_CALL
      );

      return Object.defineProperty([...members], 'truncated', {
        value: false,
      });
    },
    retryConfig,
    { uncertainMutation: false }
  );
}

/**
 * Search workspace members by name, email, or role
 * @param query - Search query string to match against member names, emails, or roles
 * @param retryConfig - Optional retry configuration for failed requests
 * @returns Array of workspace members matching the search query
 */
export async function searchWorkspaceMembers(
  query: string,
  retryConfig?: Partial<RetryConfig>
): Promise<AttioWorkspaceMember[]> {
  const api = resolveAttioClient();
  const params = new URLSearchParams();
  params.append('search', query);

  const path = `/workspace_members?${params.toString()}`;

  return callWithRetry(
    async () => {
      debug(
        'workspace-members.searchWorkspaceMembers',
        'Searching workspace members',
        { query },
        'searchWorkspaceMembers',
        OperationType.API_CALL
      );

      const res = await api.get<AttioListResponse<AttioWorkspaceMember>>(path);
      const members = res?.data?.data || [];

      debug(
        'workspace-members.searchWorkspaceMembers',
        'Workspace members search completed',
        { query, count: members.length },
        'searchWorkspaceMembers',
        OperationType.API_CALL
      );

      return Object.defineProperty([...members], 'truncated', {
        value: false,
      });
    },
    retryConfig,
    { uncertainMutation: false }
  );
}

/**
 * Get a specific workspace member by ID
 * @param memberId - Unique identifier of the workspace member
 * @param retryConfig - Optional retry configuration for failed requests
 * @returns The workspace member data
 * @throws Error if the workspace member is not found
 */
export async function getWorkspaceMember(
  memberId: string,
  retryConfig?: Partial<RetryConfig>
): Promise<AttioWorkspaceMember> {
  const api = resolveAttioClient();
  const path = `/workspace_members/${memberId}`;

  return callWithRetry(
    async () => {
      debug(
        'workspace-members.getWorkspaceMember',
        'Fetching workspace member',
        { memberId },
        'getWorkspaceMember',
        OperationType.API_CALL
      );

      const res = await api.get<{ data: AttioWorkspaceMember }>(path);

      if (!res?.data?.data) {
        throw new Error(
          `Workspace member '${memberId}' not found in current workspace`
        );
      }

      return res.data.data;
    },
    retryConfig,
    { uncertainMutation: false }
  );
}

function parseScopes(raw: Record<string, unknown>): string[] {
  if (typeof raw.scope === 'string') {
    return raw.scope
      .trim()
      .split(/\s+/)
      .filter((scope) => scope.length > 0);
  }
  if (Array.isArray(raw.scopes)) {
    return raw.scopes.filter(
      (scope): scope is string => typeof scope === 'string' && scope.length > 0
    );
  }
  return [];
}

function normalizeWorkspaceIdentityResponse(
  rawResponse: unknown
): AttioWorkspaceIdentity {
  if (!rawResponse || typeof rawResponse !== 'object') {
    throw new Error('Invalid workspace identity response from Attio /v2/self');
  }

  const envelope = rawResponse as Record<string, unknown>;
  const candidate =
    envelope.data &&
    typeof envelope.data === 'object' &&
    'active' in (envelope.data as Record<string, unknown>)
      ? (envelope.data as Record<string, unknown>)
      : envelope;

  if (typeof candidate.active !== 'boolean') {
    throw new Error('Invalid workspace identity response from Attio /v2/self');
  }

  const identity: AttioWorkspaceIdentity = {
    active: candidate.active,
    scopes: parseScopes(candidate),
  };

  if (typeof candidate.workspace_id === 'string' && candidate.workspace_id) {
    identity.workspace_id = candidate.workspace_id;
  }
  if (typeof candidate.workspace_name === 'string') {
    identity.workspace_name = candidate.workspace_name;
  }
  if (typeof candidate.workspace_slug === 'string') {
    identity.workspace_slug = candidate.workspace_slug;
  }
  if (
    candidate.workspace_logo_url === null ||
    typeof candidate.workspace_logo_url === 'string'
  ) {
    identity.workspace_logo_url = candidate.workspace_logo_url;
  }
  if (
    typeof candidate.authorized_by_workspace_member_id === 'string' &&
    candidate.authorized_by_workspace_member_id
  ) {
    identity.authorized_by_workspace_member_id =
      candidate.authorized_by_workspace_member_id;
  }
  if (
    candidate.token_level === 'workspace' ||
    candidate.token_level === 'user'
  ) {
    identity.token_level = candidate.token_level;
  }
  if (typeof candidate.token_type === 'string') {
    identity.token_type = candidate.token_type;
  }
  if (typeof candidate.client_id === 'string') {
    identity.client_id = candidate.client_id;
  }
  if (typeof candidate.iss === 'string') {
    identity.iss = candidate.iss;
  }
  if (typeof candidate.iat === 'number' && Number.isFinite(candidate.iat)) {
    identity.iat = candidate.iat;
  }
  if (
    candidate.exp === null ||
    (typeof candidate.exp === 'number' && Number.isFinite(candidate.exp))
  ) {
    identity.exp = candidate.exp;
  }

  return identity;
}

/**
 * Identify the active Attio token, workspace context, and granted scopes via GET /v2/self.
 * Returns only explicitly allowlisted metadata and never exposes raw credentials.
 */
export async function getWorkspaceIdentity(
  retryConfig?: Partial<RetryConfig>
): Promise<AttioWorkspaceIdentity> {
  const api = resolveAttioClient();
  const path = '/self';

  return callWithRetry(
    async () => {
      debug(
        'workspace-members.getWorkspaceIdentity',
        'Fetching active workspace identity',
        { path },
        'getWorkspaceIdentity',
        OperationType.API_CALL
      );

      const res = await api.get<unknown>(path);
      const identity = normalizeWorkspaceIdentityResponse(res?.data);

      debug(
        'workspace-members.getWorkspaceIdentity',
        'Workspace identity fetched',
        {
          active: identity.active,
          workspaceId: identity.workspace_id,
          tokenLevel: identity.token_level,
          scopeCount: identity.scopes.length,
        },
        'getWorkspaceIdentity',
        OperationType.API_CALL
      );

      return identity;
    },
    retryConfig,
    { uncertainMutation: false }
  );
}

/**
 * Resolve an Attio API client that works in both runtime and test environments.
 * In tests/offline, prefer the mocked getAttioClient if available.
 */
function resolveAttioClient(): AxiosInstance {
  try {
    // Use the unified client resolver which handles all factory methods
    return getValidatedAttioClient();
  } catch (error) {
    // If resolver fails, try lazy client as fallback
    try {
      return getLazyAttioClient();
    } catch {
      throw new Error(
        `Could not initialize Attio client: ${error instanceof Error ? error.message : String(error)}`
      );
    }
  }
}
