/**
 * Score-aware backoff and adaptive pagination helpers for list-heavy reads.
 *
 * Attio applies score-based rate limiting to expensive list queries. When a
 * list read receives HTTP 429, these helpers honor Retry-After + jittered
 * backoff and step down large page sizes into smaller sequential chunks so
 * the same high-cost query shape is not immediately replayed, without silently
 * dropping entries (preserving P3 honest pagination/truncation semantics).
 */

import { ApiError } from '@/types/api-operations.js';
import { createScopedLogger } from '@/utils/logger.js';
import {
  calculateRetryDelay,
  DEFAULT_MAX_RETRY_AFTER_MS,
  extractRetryAfterMs,
  getRetryErrorStatus,
  isRateLimitError,
  isRetryableError,
  LIST_READ_RETRY_CONFIG,
  type RetryConfig,
} from '@/api/operations/retry.js';

/** Smallest page size used when stepping down rate-limited list queries */
export const SCORE_AWARE_MIN_CHUNK_LIMIT = 10;

/** Upper bound for fallback chunk size after a 429 rate-limit response */
export const SCORE_AWARE_MAX_CHUNK_LIMIT = 25;

/**
 * Compute a cheaper page size after a 429 rate-limit hit.
 * Halves the current limit and clamps into [SCORE_AWARE_MIN_CHUNK_LIMIT, SCORE_AWARE_MAX_CHUNK_LIMIT].
 */
export function computeFallbackPageLimit(currentLimit: number): number {
  if (currentLimit <= SCORE_AWARE_MIN_CHUNK_LIMIT) {
    return currentLimit;
  }
  return Math.max(
    SCORE_AWARE_MIN_CHUNK_LIMIT,
    Math.min(SCORE_AWARE_MAX_CHUNK_LIMIT, Math.floor(currentLimit / 2))
  );
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export interface ScoreAwarePaginatedReadOptions {
  /** Requested total number of items to fetch */
  limit: number;
  /** Starting offset for the query */
  offset: number;
  /** Optional retry configuration overrides (merged onto LIST_READ_RETRY_CONFIG) */
  retryConfig?: Partial<RetryConfig>;
  /** Operation label for structured warning logs */
  operationName: string;
}

/**
 * Execute an offset-paginated list read with score-aware 429 backoff and
 * adaptive chunked fallback.
 *
 * - On normal responses, issues a single request for (limit, offset).
 * - On 429 with limit > SCORE_AWARE_MIN_CHUNK_LIMIT, waits Retry-After + jitter
 *   and steps down the page size, fetching consecutive chunks until either
 *   `limit` items are gathered or upstream returns a short page.
 * - Never silently drops results: if retries are exhausted before completing
 *   the requested slice, rethrows the upstream error.
 */
export async function executeScoreAwarePaginatedListRead<T>(
  fetchPage: (pageLimit: number, pageOffset: number) => Promise<T[]>,
  options: ScoreAwarePaginatedReadOptions
): Promise<T[]> {
  const retryConfig: RetryConfig = {
    ...LIST_READ_RETRY_CONFIG,
    ...options.retryConfig,
  };

  const requestedLimit = Math.max(0, options.limit);
  const requestedOffset = Math.max(0, options.offset);

  if (requestedLimit === 0) {
    return [];
  }

  const collected: T[] = [];
  let currentOffset = requestedOffset;
  let chunkLimit = requestedLimit;
  let retriesUsed = 0;
  let rateLimitHits = 0;

  while (collected.length < requestedLimit) {
    const remaining = requestedLimit - collected.length;
    const pageLimit = Math.min(chunkLimit, remaining);

    try {
      const page = await fetchPage(pageLimit, currentOffset);
      collected.push(...page);
      currentOffset += page.length;

      // Upstream reached the end of available entries for this query
      if (page.length < pageLimit) {
        break;
      }
    } catch (error: unknown) {
      if (
        retriesUsed >= retryConfig.maxRetries ||
        !isRetryableError(error as ApiError, retryConfig, {
          uncertainMutation: false,
        })
      ) {
        throw error;
      }

      const statusCode = getRetryErrorStatus(error);
      const is429 = isRateLimitError(error);
      if (is429) {
        rateLimitHits++;
      }

      const maxRetryAfter =
        retryConfig.maxRetryAfterDelay ??
        Math.max(retryConfig.maxDelay, DEFAULT_MAX_RETRY_AFTER_MS);
      const retryAfterMs = is429
        ? extractRetryAfterMs(error, maxRetryAfter)
        : undefined;
      const delayMs = calculateRetryDelay(retriesUsed, retryConfig, error);

      retriesUsed++;

      const previousLimit = chunkLimit;
      if (is429 && chunkLimit > SCORE_AWARE_MIN_CHUNK_LIMIT) {
        chunkLimit = computeFallbackPageLimit(chunkLimit);
      }

      retryConfig.onRetry?.({
        attempt: retriesUsed,
        maxRetries: retryConfig.maxRetries,
        delayMs,
        statusCode,
        retryAfterMs,
        rateLimitHits,
      });

      if (is429 || process.env.NODE_ENV === 'development') {
        const log = createScopedLogger('lists.backoff', options.operationName);
        log.warn('Backing off list read after retryable error', {
          attempt: retriesUsed,
          maxRetries: retryConfig.maxRetries,
          delayMs,
          statusCode,
          retryAfterMs,
          rateLimitHits,
          previousPageLimit: previousLimit,
          nextPageLimit: chunkLimit,
          offset: currentOffset,
          collectedSoFar: collected.length,
        });
      }

      await sleep(delayMs);
    }
  }

  return collected.slice(0, requestedLimit);
}
