---
title: 'Unit tests stubbing HTTP 429 or 5xx with mockRejectedValueOnce break under callWithRetry'
date: 2026-12-05
category: test-failures
module: api-retry
problem_type: test_failure
component: testing_framework
symptoms:
  - 'Unit tests asserting HTTP 429 or 5xx error mapping fail with unexpected undefined or wrong-status errors'
  - 'HTTP error-mapping unit tests sleep for real backoff delays or time out'
root_cause: test_isolation
resolution_type: test_fix
severity: medium
tags:
  - vitest
  - retry
  - rate-limit
  - http-429
  - unit-tests
  - callwithretry
---

# Unit tests stubbing HTTP 429 or 5xx with mockRejectedValueOnce break under callWithRetry

## Problem

Unit tests that stub an Axios client method with `mockRejectedValueOnce` for HTTP `429` (or `408`, `500`, `502`, `503`, `504`) fail or time out when the code under test runs through `callWithRetry` with `{ uncertainMutation: false }`.

## Symptoms

- A test loop checking `[400, 401, 403, 404, 429]` passes for `400` through `404` and then fails on `429` with a malformed-payload error or an unexpected resolution instead of the stubbed `429` error.
- Single-call error-contract tests for `429` or `503` sleep for real exponential backoff delays (`initialDelay: 1000` ms by default) before failing or hitting Vitest's timeout.

## What Didn't Work

- Using `mockRejectedValueOnce({ isAxiosError: true, response: { status: 429 } })` without disabling retries. Because `isRetryableError` returns `true` for `429` and `5xx` when `uncertainMutation` is `false`, `callWithRetry` catches the first rejection, sleeps, and calls the mock again. On the second call, the queued rejection is already consumed, so the mock either returns `undefined` or consumes the next test iteration's queued error.

## Solution

Disable retries for unit tests that are verifying error mapping rather than retry behavior:

1. **Prefer passing `{ maxRetries: 0 }`** when the function under test accepts a `retryConfig` argument (see `test/handlers/tools/result-contract.test.ts`):

```ts
await filterListEntriesByParent(
  'list-1',
  'companies',
  'name',
  'equals',
  'Company',
  20,
  0,
  { maxRetries: 0 }
);
```

2. **When the operation does not accept a `retryConfig` parameter** (such as `getComment` in `src/api/operations/threads.ts`), temporarily zero `DEFAULT_RETRY_CONFIG.maxRetries` in a `try`/`finally` block (see `test/handlers/tools/threads.test.ts`):

```ts
import { DEFAULT_RETRY_CONFIG } from '@/api/operations/retry.js';

const originalMaxRetries = DEFAULT_RETRY_CONFIG.maxRetries;
DEFAULT_RETRY_CONFIG.maxRetries = 0;

try {
  get.mockRejectedValueOnce({
    isAxiosError: true,
    response: { status: 429, data: { message: 'rate limited' } },
  });
  await expect(getComment(commentId)).rejects.toMatchObject({ status: 429 });
} finally {
  DEFAULT_RETRY_CONFIG.maxRetries = originalMaxRetries;
}
```

3. **If you intentionally want to exercise retry exhaustion**, use `mockRejectedValue` (not `mockRejectedValueOnce`) alongside a low-delay retry config (`{ maxRetries: 1, initialDelay: 1, maxDelay: 5 }`) so every retry attempt sees the stubbed error without real multi-second sleeps.

## Why This Works

In `src/api/operations/retry.ts`, `DEFAULT_RETRY_CONFIG` sets `maxRetries: 3`, `initialDelay: 1000`, and `retryableStatusCodes: [408, 429, 500, 502, 503, 504]`. `isRetryableError` treats `400`, `401`, `403`, `404`, and `422` as non-retryable, so `mockRejectedValueOnce` works for those codes. For `429` and `5xx` on explicitly marked read operations (`{ uncertainMutation: false }`), `callWithRetry` retries up to `maxRetries` times with `setTimeout` backoff. Setting `maxRetries: 0` isolates the error-mapping path from retry loops and real timers.

## Prevention

- Whenever a unit test stubs `408`, `429`, `500`, `502`, `503`, or `504` on a read operation that uses `callWithRetry`, pass `{ maxRetries: 0 }` or wrap `DEFAULT_RETRY_CONFIG.maxRetries = 0` in `try`/`finally`.
- Never leave `DEFAULT_RETRY_CONFIG.maxRetries` mutated outside a `finally` block; it is shared module state across tests in the same worker.

## Related Issues

- `src/api/operations/retry.ts`
- `src/api/operations/threads.ts`
- `test/handlers/tools/threads.test.ts`
- `test/handlers/tools/result-contract.test.ts`
- PR #1363 (score-aware 429 backoff for list-heavy reads)
