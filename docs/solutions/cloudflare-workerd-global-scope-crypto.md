---
title: 'Cloudflare Workers (workerd) rejects module-scope crypto.randomBytes in shared src/ modules'
date: 2026-12-07
category: deployment
module: cloudflare-mcp-server
problem_type: runtime_error
component: crypto
symptoms:
  - 'wrangler deploy fails with code 10021: Disallowed operation called within global scope'
  - 'test/cloudflare/ Miniflare suites fail on Worker startup even though all Node/Vitest test:offline suites pass'
root_cause: workerd_global_scope_restriction
resolution_type: code_fix
severity: high
tags:
  - cloudflare-workers
  - workerd
  - crypto
  - randomBytes
  - lazy-init
---

# Cloudflare Workers (`workerd`) rejects module-scope `crypto.randomBytes` in shared `src/` modules

## Problem

Because `examples/cloudflare-mcp-server/worker.ts` bundles the shared `createServer` factory and every registered tool handler from `src/`, any top-level `randomBytes()` (or `setTimeout`, `fetch`, or I/O) executed at module import time in `src/` passes TypeScript, ESLint, and all 4,500+ Node-based `test:offline` unit tests, then crashes Worker startup and `wrangler deploy` with Cloudflare error `10021`.

## Symptoms

- `wrangler deploy` fails during script validation:
  `Uncaught Error: Disallowed operation called within global scope. Asynchronous I/O (ex: fetch() or connect()), setting a timeout, and generating random values are not allowed within global scope.` (`code: 10021`)
- `Release Pipeline` fails in `test/cloudflare/` on a release tag even though PR Smart CI passed.

## Solution

Initialize fallback cryptographic secrets lazily on first handler invocation rather than at module evaluation time (see `src/services/batch/batch-snapshot-store.ts`, PR #1413):

```ts
let ephemeralProcessSecret: Buffer | null = null;

function getMasterKeyMaterial(): Buffer {
  // ... check env.CURSOR_KEYRING first ...
  if (!ephemeralProcessSecret) {
    ephemeralProcessSecret = randomBytes(32);
  }
  return ephemeralProcessSecret;
}
```

## Prevention

- Never call `randomBytes()`, `crypto.getRandomValues()`, `setTimeout()`, or `fetch()` at top-level module scope in any file reachable from `src/server/createServer.ts`.
- Run `bun run test:single --no-file-parallelism test/cloudflare/` before tagging a release or after adding new stateful/crypto services under `src/`.

## Related

- `src/services/batch/batch-snapshot-store.ts` (PR #1413)
- `src/handlers/tools/result-cursor.ts`
- `docs/solutions/cloudflare-oauth-session-topology.md`
