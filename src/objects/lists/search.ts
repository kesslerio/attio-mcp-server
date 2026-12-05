/**
 * List search operations.
 */
import type { AttioList } from '@/types/attio.js';
import type { RetryConfig } from '@/api/operations/index.js';
import { getLists } from '@/objects/lists/base.js';

export async function searchLists(
  query: string,
  limit: number = 20,
  offset: number = 0,
  retryConfig?: Partial<RetryConfig>
): Promise<AttioList[]> {
  const allLists = await getLists(undefined, 100, retryConfig);

  const lowerQuery = query.toLowerCase();
  const filtered = allLists.filter((list) => {
    const name = (list.name || '').toLowerCase();
    const description = (list.description || '').toLowerCase();
    return name.includes(lowerQuery) || description.includes(lowerQuery);
  });

  return Object.defineProperty(
    filtered.slice(offset, offset + limit),
    'truncated',
    {
      value:
        (allLists as AttioList[] & { truncated?: boolean }).truncated !==
          false ||
        offset > 0 ||
        filtered.length > offset + limit,
    }
  );
}
