import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  calculateRetryDelay,
  callWithRetry,
  DEFAULT_MAX_RETRY_AFTER_MS,
  DEFAULT_RETRY_CONFIG,
  extractRetryAfterMs,
  isRetryableError,
  LIST_READ_RETRY_CONFIG,
  parseRetryAfterHeader,
  type RetryAttemptInfo,
} from '@/api/operations/retry.js';
import type { ApiError } from '@/types/api-operations.js';

function makeRateLimitError(
  headers?: Record<string, unknown> | Headers
): ApiError {
  return {
    message: 'Too Many Requests',
    response: {
      status: 429,
      statusText: 'Too Many Requests',
      headers: headers as Record<string, unknown> | undefined,
    },
  };
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('Retry-After header parsing', () => {
  const fixedNow = Date.UTC(2026, 11, 4, 22, 30, 0);

  it('parses numeric delta-seconds strings, decimals, numbers, and arrays', () => {
    expect(parseRetryAfterHeader('5', fixedNow)).toBe(5000);
    expect(parseRetryAfterHeader(' 1.5 ', fixedNow)).toBe(1500);
    expect(parseRetryAfterHeader(3, fixedNow)).toBe(3000);
    expect(parseRetryAfterHeader('0', fixedNow)).toBe(0);
    expect(parseRetryAfterHeader(['4', '10'], fixedNow)).toBe(4000);
  });

  it('parses HTTP-date values relative to now and clamps past dates to 0', () => {
    const futureDate = new Date(fixedNow + 7000).toUTCString();
    const pastDate = new Date(fixedNow - 5000).toUTCString();

    expect(parseRetryAfterHeader(futureDate, fixedNow)).toBe(7000);
    expect(parseRetryAfterHeader(pastDate, fixedNow)).toBe(0);
  });

  it('clamps delta-seconds and HTTP-date values to maxDelayMs', () => {
    expect(parseRetryAfterHeader('120', fixedNow)).toBe(
      DEFAULT_MAX_RETRY_AFTER_MS
    );
    expect(parseRetryAfterHeader('120', fixedNow, 5000)).toBe(5000);

    const farFuture = new Date(fixedNow + 180_000).toUTCString();
    expect(parseRetryAfterHeader(farFuture, fixedNow, 8000)).toBe(8000);
  });

  it('returns undefined for missing, negative, or unparseable values', () => {
    expect(parseRetryAfterHeader(undefined, fixedNow)).toBeUndefined();
    expect(parseRetryAfterHeader(null, fixedNow)).toBeUndefined();
    expect(parseRetryAfterHeader('', fixedNow)).toBeUndefined();
    expect(parseRetryAfterHeader('-5', fixedNow)).toBeUndefined();
    expect(parseRetryAfterHeader(-2, fixedNow)).toBeUndefined();
    expect(parseRetryAfterHeader(Number.NaN, fixedNow)).toBeUndefined();
    expect(parseRetryAfterHeader('not-a-date', fixedNow)).toBeUndefined();
  });

  it('extracts Retry-After case-insensitively from plain objects and Headers', () => {
    expect(
      extractRetryAfterMs(makeRateLimitError({ 'Retry-After': '2' }))
    ).toBe(2000);
    expect(
      extractRetryAfterMs(makeRateLimitError({ 'retry-after': '3' }))
    ).toBe(3000);
    expect(
      extractRetryAfterMs(makeRateLimitError({ 'RETRY-AFTER': '4' }))
    ).toBe(4000);

    const headers = new Headers({ 'Retry-After': '6' });
    expect(extractRetryAfterMs(makeRateLimitError(headers))).toBe(6000);
  });
});

describe('calculateRetryDelay', () => {
  const fixedNow = Date.UTC(2026, 11, 4, 22, 30, 0);

  it('applies jittered exponential backoff within [0.75x, 1.25x] capped at maxDelay', () => {
    vi.spyOn(Math, 'random').mockReturnValue(0);
    expect(calculateRetryDelay(0, DEFAULT_RETRY_CONFIG)).toBe(750);
    expect(calculateRetryDelay(1, DEFAULT_RETRY_CONFIG)).toBe(1500);
    expect(calculateRetryDelay(4, DEFAULT_RETRY_CONFIG)).toBe(10000);

    vi.spyOn(Math, 'random').mockReturnValue(1);
    expect(calculateRetryDelay(0, DEFAULT_RETRY_CONFIG)).toBe(1250);
    expect(calculateRetryDelay(1, DEFAULT_RETRY_CONFIG)).toBe(2500);
    expect(calculateRetryDelay(4, DEFAULT_RETRY_CONFIG)).toBe(10000);
  });

  it('honors numeric Retry-After with positive jitter and never fires early', () => {
    const error = makeRateLimitError({ 'Retry-After': '2' });

    vi.spyOn(Math, 'random').mockReturnValue(0);
    expect(calculateRetryDelay(0, LIST_READ_RETRY_CONFIG, error)).toBe(2000);

    vi.spyOn(Math, 'random').mockReturnValue(1);
    expect(calculateRetryDelay(0, LIST_READ_RETRY_CONFIG, error)).toBe(2500);
  });

  it('honors HTTP-date Retry-After and clamps to maxRetryAfterDelay', () => {
    const futureDate = new Date(fixedNow + 4000).toUTCString();
    const error = makeRateLimitError({ 'Retry-After': futureDate });

    vi.spyOn(Math, 'random').mockReturnValue(0.5);
    expect(
      calculateRetryDelay(
        0,
        { ...LIST_READ_RETRY_CONFIG, maxRetryAfterDelay: 5000 },
        error,
        fixedNow
      )
    ).toBe(4500);

    const farFuture = new Date(fixedNow + 90_000).toUTCString();
    const clampedError = makeRateLimitError({ 'Retry-After': farFuture });
    expect(
      calculateRetryDelay(
        0,
        { ...LIST_READ_RETRY_CONFIG, maxRetryAfterDelay: 5000 },
        clampedError,
        fixedNow
      )
    ).toBe(5000);
  });

  it('avoids immediate 0ms replay when Retry-After is 0', () => {
    const error = makeRateLimitError({ 'Retry-After': '0' });
    vi.spyOn(Math, 'random').mockReturnValue(0.5);

    const delay = calculateRetryDelay(0, LIST_READ_RETRY_CONFIG, error);
    expect(delay).toBeGreaterThanOrEqual(750);
    expect(delay).toBeLessThanOrEqual(1250);
  });

  it('uses rateLimitMinDelay floor on 429 when Retry-After header is absent', () => {
    const error = makeRateLimitError();
    vi.spyOn(Math, 'random').mockReturnValue(0);

    expect(calculateRetryDelay(0, LIST_READ_RETRY_CONFIG, error)).toBe(1125);
  });
});

describe('isRetryableError and callWithRetry', () => {
  it('retries 429 for explicitly identified reads and reports Retry-After metadata', async () => {
    const rateLimitError = makeRateLimitError({ 'Retry-After': '0.01' });
    const events: RetryAttemptInfo[] = [];
    const seenContexts: Array<{ attempt: number; rateLimitHits: number }> = [];

    const operation = vi.fn(async (ctx) => {
      seenContexts.push({
        attempt: ctx.attempt,
        rateLimitHits: ctx.rateLimitHits,
      });
      if (ctx.attempt === 0) {
        throw rateLimitError;
      }
      return 'ok';
    });

    const result = await callWithRetry(
      operation,
      {
        maxRetries: 2,
        initialDelay: 1,
        maxDelay: 50,
        maxRetryAfterDelay: 25,
        onRetry: (info) => events.push(info),
      },
      { uncertainMutation: false }
    );

    expect(result).toBe('ok');
    expect(operation).toHaveBeenCalledTimes(2);
    expect(seenContexts).toEqual([
      { attempt: 0, rateLimitHits: 0 },
      { attempt: 1, rateLimitHits: 1 },
    ]);
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({
      attempt: 1,
      statusCode: 429,
      retryAfterMs: 10,
      rateLimitHits: 1,
    });
    expect(events[0].delayMs).toBeGreaterThanOrEqual(10);
    expect(events[0].delayMs).toBeLessThanOrEqual(25);
  });

  it('never retries 429 when uncertainMutation is omitted or true (P1)', async () => {
    const rateLimitError = makeRateLimitError({ 'Retry-After': '0.01' });

    expect(isRetryableError(rateLimitError, DEFAULT_RETRY_CONFIG)).toBe(false);
    expect(
      isRetryableError(rateLimitError, DEFAULT_RETRY_CONFIG, {
        uncertainMutation: true,
      })
    ).toBe(false);
    expect(
      isRetryableError(rateLimitError, DEFAULT_RETRY_CONFIG, {
        uncertainMutation: false,
      })
    ).toBe(true);

    const mutation = vi
      .fn()
      .mockRejectedValueOnce(rateLimitError)
      .mockResolvedValue('should-not-run');

    await expect(
      callWithRetry(mutation, {
        maxRetries: 3,
        initialDelay: 0,
        maxDelay: 0,
        maxRetryAfterDelay: 0,
      })
    ).rejects.toBe(rateLimitError);
    expect(mutation).toHaveBeenCalledOnce();
  });

  it.each([400, 401, 403, 404, 422])(
    'never retries non-rate-limit 4xx status %d even on known reads',
    (status) => {
      const clientError: ApiError = {
        message: `HTTP ${status}`,
        response: { status, statusText: 'Client Error' },
      };

      expect(
        isRetryableError(clientError, DEFAULT_RETRY_CONFIG, {
          uncertainMutation: false,
        })
      ).toBe(false);
    }
  );
});
