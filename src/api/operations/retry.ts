/**
 * Retry logic for API operations
 * Handles retryable errors with configurable backoff strategies,
 * including 429 Retry-After parsing and jittered backoff.
 */

import { ApiError } from '@/types/api-operations.js';
import { createScopedLogger } from '@/utils/logger.js';
import {
  isToolExecutionRetryable,
  type SecureToolErrorOptions,
} from '@/utils/secure-error-handler.js';

/** Default upper bound (ms) when clamping upstream Retry-After headers */
export const DEFAULT_MAX_RETRY_AFTER_MS = 30_000;

/**
 * Context passed to retryable operation callbacks on each attempt
 */
export interface RetryAttemptContext {
  /** 0-based attempt index (0 = initial call, 1 = first retry, etc.) */
  attempt: number;
  /** Error thrown by the previous attempt, if any */
  previousError?: unknown;
  /** HTTP status code from the previous attempt, if any */
  previousStatus?: number;
  /** Number of HTTP 429 responses encountered so far in this call */
  rateLimitHits: number;
}

/**
 * Diagnostic payload emitted to RetryConfig.onRetry before sleeping
 */
export interface RetryAttemptInfo {
  /** 1-based retry number about to execute */
  attempt: number;
  /** Configured retry ceiling */
  maxRetries: number;
  /** Computed sleep duration in milliseconds */
  delayMs: number;
  /** HTTP status code that triggered the retry, if available */
  statusCode?: number;
  /** Parsed Retry-After duration in milliseconds, if present */
  retryAfterMs?: number;
  /** Cumulative 429 responses observed in this call */
  rateLimitHits: number;
}

/**
 * Configuration options for API call retry
 */
export interface RetryConfig {
  /** Maximum number of retry attempts */
  maxRetries: number;
  /** Initial delay in milliseconds before the first retry */
  initialDelay: number;
  /** Maximum delay in milliseconds between retries */
  maxDelay: number;
  /** Whether to use exponential backoff for retry delays */
  useExponentialBackoff: boolean;
  /** HTTP status codes that should trigger a retry */
  retryableStatusCodes: number[];
  /** Upper bound (ms) for parsed Retry-After delays (defaults to 30000ms) */
  maxRetryAfterDelay?: number;
  /** Minimum base delay (ms) for 429 responses when Retry-After is absent */
  rateLimitMinDelay?: number;
  /** Optional hook called before sleeping on a retry */
  onRetry?: (info: RetryAttemptInfo) => void;
}

/**
 * Default retry configuration
 */
export const DEFAULT_RETRY_CONFIG: RetryConfig = {
  maxRetries: 3,
  initialDelay: 1000, // 1 second
  maxDelay: 10000, // 10 seconds
  maxRetryAfterDelay: DEFAULT_MAX_RETRY_AFTER_MS,
  useExponentialBackoff: true,
  retryableStatusCodes: [408, 429, 500, 502, 503, 504],
};

/**
 * Score-aware retry configuration preset for list-heavy read operations.
 * Uses a wider backoff ceiling and honors Retry-After headers with jitter.
 */
export const LIST_READ_RETRY_CONFIG: RetryConfig = {
  maxRetries: 3,
  initialDelay: 1000,
  maxDelay: 15000,
  maxRetryAfterDelay: DEFAULT_MAX_RETRY_AFTER_MS,
  rateLimitMinDelay: 1500,
  useExponentialBackoff: true,
  retryableStatusCodes: [408, 429, 500, 502, 503, 504],
};

/**
 * Extract an HTTP status code from an Axios-like or structured error
 */
export function getRetryErrorStatus(error: unknown): number | undefined {
  if (!error || typeof error !== 'object') {
    return undefined;
  }
  const candidate = error as {
    response?: { status?: unknown };
    statusCode?: unknown;
    status?: unknown;
  };
  if (typeof candidate.response?.status === 'number') {
    return candidate.response.status;
  }
  if (typeof candidate.statusCode === 'number') {
    return candidate.statusCode;
  }
  if (typeof candidate.status === 'number') {
    return candidate.status;
  }
  return undefined;
}

/**
 * Check whether an error represents an HTTP 429 rate-limit response
 */
export function isRateLimitError(error: unknown): boolean {
  return getRetryErrorStatus(error) === 429;
}

/**
 * Case-insensitive header lookup supporting plain objects and Headers-like maps
 */
function lookupHeaderValue(
  headers: unknown,
  headerName: string
): unknown | undefined {
  if (!headers || typeof headers !== 'object') {
    return undefined;
  }

  const withGet = headers as { get?: (name: string) => unknown };
  if (typeof withGet.get === 'function') {
    const value = withGet.get(headerName);
    if (value !== null && value !== undefined) {
      return value;
    }
  }

  const target = headerName.toLowerCase();
  for (const [key, value] of Object.entries(
    headers as Record<string, unknown>
  )) {
    if (key.toLowerCase() === target && value !== undefined && value !== null) {
      return value;
    }
  }

  return undefined;
}

/**
 * Parse an RFC 9110 Retry-After header value (delta-seconds or HTTP-date)
 * into a clamped delay in milliseconds.
 *
 * @param rawValue - Header value (string, number, or string[])
 * @param nowMs - Reference epoch timestamp in milliseconds
 * @param maxDelayMs - Upper bound in milliseconds
 * @returns Clamped delay in milliseconds, or undefined if missing/unparseable
 */
export function parseRetryAfterHeader(
  rawValue: unknown,
  nowMs: number = Date.now(),
  maxDelayMs: number = DEFAULT_MAX_RETRY_AFTER_MS
): number | undefined {
  const safeMax = Math.max(0, maxDelayMs);

  if (Array.isArray(rawValue)) {
    return parseRetryAfterHeader(rawValue[0], nowMs, safeMax);
  }

  if (typeof rawValue === 'number') {
    if (!Number.isFinite(rawValue) || rawValue < 0) {
      return undefined;
    }
    return Math.min(Math.round(rawValue * 1000), safeMax);
  }

  if (typeof rawValue !== 'string') {
    return undefined;
  }

  const trimmed = rawValue.trim();
  if (!trimmed) {
    return undefined;
  }

  // Delta-seconds format (numeric string; reject negative numbers before Date.parse)
  if (/^[+-]?\d+(?:\.\d+)?$/.test(trimmed)) {
    const seconds = Number(trimmed);
    if (!Number.isFinite(seconds) || seconds < 0) {
      return undefined;
    }
    return Math.min(Math.round(seconds * 1000), safeMax);
  }

  // HTTP-date format (e.g. "Wed, 21 Oct 2015 07:28:00 GMT")
  const parsedDateMs = Date.parse(trimmed);
  if (!Number.isNaN(parsedDateMs)) {
    const deltaMs = Math.max(0, parsedDateMs - nowMs);
    return Math.min(Math.round(deltaMs), safeMax);
  }

  return undefined;
}

/**
 * Extract and parse a Retry-After header from an API error response
 */
export function extractRetryAfterMs(
  error: unknown,
  maxDelayMs: number = DEFAULT_MAX_RETRY_AFTER_MS,
  nowMs: number = Date.now()
): number | undefined {
  if (!error || typeof error !== 'object') {
    return undefined;
  }
  const candidate = error as {
    response?: { headers?: unknown };
    headers?: unknown;
  };
  const headerValue =
    lookupHeaderValue(candidate.response?.headers, 'retry-after') ??
    lookupHeaderValue(candidate.headers, 'retry-after');
  return parseRetryAfterHeader(headerValue, nowMs, maxDelayMs);
}

/**
 * Calculate delay time for retry with optional exponential backoff,
 * Retry-After awareness, and jitter.
 *
 * @param attempt - Current attempt number (0-based)
 * @param config - Retry configuration
 * @param error - Optional error that triggered the retry
 * @param nowMs - Optional reference timestamp for HTTP-date Retry-After parsing
 * @returns Delay time in milliseconds
 */
export function calculateRetryDelay(
  attempt: number,
  config: RetryConfig,
  error?: unknown,
  nowMs: number = Date.now()
): number {
  const jitteredBackoff = (base: number): number => {
    const exponentialDelay = base * Math.pow(2, attempt);
    const jitter = Math.random() * 0.5 + 0.75; // Random value between 0.75 and 1.25
    return Math.min(Math.round(exponentialDelay * jitter), config.maxDelay);
  };

  const baseDelay = config.useExponentialBackoff
    ? jitteredBackoff(config.initialDelay)
    : config.initialDelay;

  if (isRateLimitError(error)) {
    const maxRetryAfter =
      config.maxRetryAfterDelay ??
      Math.max(config.maxDelay, DEFAULT_MAX_RETRY_AFTER_MS);
    const retryAfterMs = extractRetryAfterMs(error, maxRetryAfter, nowMs);

    if (retryAfterMs !== undefined) {
      if (retryAfterMs === 0) {
        return baseDelay;
      }
      // Never retry earlier than Retry-After; add bounded positive jitter to avoid stampedes
      const jitterSpread = Math.min(Math.max(retryAfterMs * 0.25, 100), 1000);
      return Math.min(
        Math.round(retryAfterMs + Math.random() * jitterSpread),
        maxRetryAfter
      );
    }

    if (
      config.useExponentialBackoff &&
      config.rateLimitMinDelay &&
      config.maxDelay > 0
    ) {
      return jitteredBackoff(
        Math.max(config.initialDelay, config.rateLimitMinDelay)
      );
    }
  }

  return baseDelay;
}

/**
 * Sleep for a specified duration
 *
 * @param ms - Duration in milliseconds
 * @returns Promise that resolves after the specified duration
 */
function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Determines if an error should trigger a retry
 *
 * @param error - Error to check
 * @param config - Retry configuration
 * @param options - Defaults to uncertain-mutation handling; only known reads may opt out
 * @returns Whether the error should trigger a retry
 */
export function isRetryableError(
  error: ApiError,
  config: RetryConfig,
  options: Pick<SecureToolErrorOptions, 'uncertainMutation'> = {}
): boolean {
  if (
    !isToolExecutionRetryable(error, {
      uncertainMutation: options.uncertainMutation !== false,
    })
  ) {
    return false;
  }

  // Only eligible, explicitly identified reads reach this transport retry path.
  if (!error.response) {
    return true;
  }

  const statusCode = error.response.status;

  // Never retry non-rate-limit / non-timeout 4xx client errors (400, 401, 403, 404, 422, etc.)
  if (
    statusCode >= 400 &&
    statusCode < 500 &&
    statusCode !== 429 &&
    statusCode !== 408
  ) {
    return false;
  }

  return config.retryableStatusCodes.includes(statusCode);
}

/**
 * Execute an API call with retry logic
 *
 * @param fn - Function that returns a promise for the API call
 * @param config - Retry configuration
 * @param options - Defaults to uncertain-mutation handling; only known reads may opt out
 * @returns Promise that resolves with the API response
 */
export async function callWithRetry<T>(
  fn: (context: RetryAttemptContext) => Promise<T>,
  config: Partial<RetryConfig> = {},
  options: Pick<SecureToolErrorOptions, 'uncertainMutation'> = {}
): Promise<T> {
  // Merge with default config
  const retryConfig: RetryConfig = {
    ...DEFAULT_RETRY_CONFIG,
    ...config,
  };

  let attempt = 0;
  let lastError: unknown;
  let previousStatus: number | undefined;
  let rateLimitHits = 0;

  while (attempt <= retryConfig.maxRetries) {
    try {
      return await fn({
        attempt,
        previousError: lastError,
        previousStatus,
        rateLimitHits,
      });
    } catch (error: unknown) {
      lastError = error;

      // Check if we should retry
      if (
        attempt >= retryConfig.maxRetries ||
        !isRetryableError(error as ApiError, retryConfig, options)
      ) {
        throw error;
      }

      previousStatus = getRetryErrorStatus(error);
      if (previousStatus === 429) {
        rateLimitHits++;
      }

      const maxRetryAfter =
        retryConfig.maxRetryAfterDelay ??
        Math.max(retryConfig.maxDelay, DEFAULT_MAX_RETRY_AFTER_MS);
      const retryAfterMs =
        previousStatus === 429
          ? extractRetryAfterMs(error, maxRetryAfter)
          : undefined;

      // Calculate delay and wait before retrying
      const delay = calculateRetryDelay(attempt, retryConfig, error);
      attempt++;

      retryConfig.onRetry?.({
        attempt,
        maxRetries: retryConfig.maxRetries,
        delayMs: delay,
        statusCode: previousStatus,
        retryAfterMs,
        rateLimitHits,
      });

      if (previousStatus === 429 || process.env.NODE_ENV === 'development') {
        const log = createScopedLogger('api.retry', 'callWithRetry');
        log.warn('Retrying API call', {
          attempt,
          maxRetries: retryConfig.maxRetries,
          delayMs: delay,
          statusCode: previousStatus,
          retryAfterMs,
          rateLimitHits,
        });
      }

      await sleep(delay);
    }
  }

  // This should never be reached due to the throw in the catch block,
  // but TypeScript needs it for type safety
  throw lastError;
}
