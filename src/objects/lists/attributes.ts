/**
 * List attribute utilities.
 */
import { getLazyAttioClient } from '@/api/lazy-client.js';
import {
  callWithRetry,
  LIST_READ_RETRY_CONFIG,
  type RetryConfig,
} from '@/api/operations/retry.js';
import { extract } from '@/objects/lists/shared.js';

const UNSAFE_IDENTIFIER_PATTERN = /[/?#\\]|\.\./;

export interface GetListAttributesOptions {
  limit?: number;
  offset?: number;
  retryConfig?: Partial<RetryConfig>;
}

/**
 * Fetch attributes configured on a specific list via GET /v2/lists/{list}/attributes.
 *
 * Propagates upstream errors rather than falling back to hardcoded schemas so
 * callers can distinguish 403/404/network failures accurately.
 */
export async function getListAttributes(
  listId: string,
  options?: GetListAttributesOptions
): Promise<Record<string, unknown>[]> {
  const trimmedListId = typeof listId === 'string' ? listId.trim() : '';
  if (!trimmedListId || UNSAFE_IDENTIFIER_PATTERN.test(trimmedListId)) {
    throw Object.assign(
      new Error(
        'A valid list identifier (UUID or API slug) is required to fetch list attributes. Use lists_list to discover available lists.'
      ),
      { status: 400, code: 'VALIDATION_ERROR' }
    );
  }

  const api = getLazyAttioClient();
  const path = `/lists/${encodeURIComponent(trimmedListId)}/attributes`;
  const params: Record<string, number> = {};
  if (typeof options?.limit === 'number') {
    params.limit = options.limit;
  }
  if (typeof options?.offset === 'number') {
    params.offset = options.offset;
  }

  const response = await callWithRetry(
    () =>
      api.get(path, Object.keys(params).length > 0 ? { params } : undefined),
    { ...LIST_READ_RETRY_CONFIG, ...options?.retryConfig },
    { uncertainMutation: false }
  );

  const data = extract<Record<string, unknown>[]>(response);
  return Array.isArray(data) ? data : [];
}
