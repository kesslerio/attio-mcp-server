---
name: verify-attio
description: "Authoritative ordered verification procedure for attio-mcp-server: consolidates quality gates, lint/dead-code/mutation checks, offline/lifecycle/Worker suites, and live Attio API integration/E2E gates."
---

# Verify Attio MCP Server

Run the gates below **in order**. Stop at the first blocking failure, fix the root cause (never bypass with `--no-verify` or weakened assertions), and re-run from the failed gate onward.

Always use `bun`, not `npm`.

## 1. Release-Blocking Offline Gates (No API Key Required)

Run these on every PR and before every release.

| Order | Gate | Exact Command | What It Proves |
| --- | --- | --- | --- |
| 1 | Format check | `bun run check:format` | Prettier compliance across `src/` and `test/` (`bun run format` fixes) |
| 2 | Typecheck | `bun run typecheck` | Strict TypeScript compilation (`tsc --noEmit`) |
| 3 | Source lint + coupling rules | `bun run lint:src && bun run lint:guard` | Zero ESLint errors (`no-restricted-syntax` for `NODE_ENV`, `no-restricted-imports` for test/mock code and `../../` relative paths) and warnings within `.github/lint-baseline.json` |
| 4 | Dead-code & unused exports | `bun run lint:dead-code` | `knip` guard (`scripts/ci/knip-guard.cjs`): 0 unused files, 0 unused deps, no new unused exports beyond `.github/knip-baseline.json` |
| 5 | Tool schema lint | `bun run lint:tools` | Tool schemas obey MCP constraints (no top-level `oneOf`/`allOf`/`anyOf`, valid aliases/discovery) |
| 6 | Build artifacts | `bun run build` | Compiles `dist/` (`dist/index.js`, `dist/cli.js`, `dist/cli/discover.js`) cleanly with no test/mock code bundled |
| 7 | Offline unit & golden suite | `bun run test:offline:run` | Full mock/offline suite (`SKIP_INTEGRATION_TESTS=true`, includes HTTP-boundary golden request snapshots in `test/golden/`) |
| 8 | Process lifecycle regression | `bun run test:lifecycle` | Built `dist/cli.js` exits cleanly with no leaked handles/timers |
| 9 | Incremental mutation ratchet | `bun run test:mutation:ci` | StrykerJS incremental score on changed files in `src/utils/filters/`, `src/utils/AttioFieldMapper.ts`, `src/utils/attribute-mapping/`, `src/services/value-transformer/`, `src/validators/` meets `.github/mutation-baseline.json` |

### Fast Iteration Shortcuts (Local Only — Not a Substitute for Full Gates)

- Staged files pre-commit hook: `bun run verify:staged` (≤10s)
- Targeted single test file: `bun run test:single "path/to.test.ts"`
- Smoke critical paths: `bun run test:smoke` (<30s)
- Git-affected tests: `bun run test:affected`
- Scoped Cloudflare Worker offline parity (when touching `examples/cloudflare-mcp-server/` or HTTP/OAuth/cursor code):
  ```sh
  bun run test:single --no-file-parallelism \
    test/cloudflare/oauth-provider-parity.test.ts \
    test/cloudflare/cursor-replicas.test.ts \
    test/cloudflare/credential-concurrency.test.ts \
    test/cloudflare/structured-results.test.ts \
    test/cloudflare/protocol-2026.test.ts \
    test/cloudflare/write-governance.test.ts
  ```
- Combined static check target: `bun run check` (`wireit`: `syncpack:check`, `check:format`, `lint:check`, `lint:dead-code`, `lint:tools`, `typecheck`)

## 2. Live Attio API Gates (Requires `ATTIO_API_KEY`)

Run whenever a PR modifies `src/api/*`, `src/services/*`, `src/handlers/*`, or before cutting a release. **Never** mix mocks into E2E runs.

| Gate | Exact Command | Blocking Level | When Required |
| --- | --- | --- | --- |
| Integration smoke | `bun run test:integration:smoke` | Release-blocking | Before releasing API/handler changes |
| Integration full | `bun run test:integration` | Release-blocking | PRs labeled `run-integration-tests` or touching `src/api/*`, `src/services/*`, `src/handlers/*` |
| End-to-end workflows | `bun run test:e2e` | Release-blocking (pre-release) | Real-API E2E flows (`test/e2e/`); clean up afterward with `bun run cleanup:test-data` (dry-run) then `bun run cleanup:test-data:live` (requires `WORKSPACE_API_UUID`) |
| MCP E2E client tests | `bun run test:mcp` | Release-blocking (tool changes) | Runs `test/e2e/mcp/**/*.mcp.test.ts` via `vitest.config.mcp.ts` |
| CI JSON quality gates | `bun run test:ci -- --reporter=json > vitest-report.json \|\| true` | Advisory / release audit | Generates JSON report for `bun run e2e:gates` |

## 3. Advisory / Non-Blocking Checks

Run on demand, in nightly/main CI, or when investigating regressions. Failure does not block ordinary PRs unless explicitly promoted.

| Check | Exact Command | Purpose |
| --- | --- | --- |
| Test-file lint | `bun run lint:test` | Non-blocking ESLint check on `test/**/*.ts` |
| Full mutation baseline | `bun run test:mutation` | Full StrykerJS run across all 35 request-building core files (~5 min); update baseline only when shrinking debt via `node scripts/ci/mutation-guard.cjs --update-baseline` |
| Performance regression | `bun run test:performance` | Regression budgets (`:all` / `:tools` for expanded suites) |
| Performance budget check | `bun run perf:budgets -- --tests-only` | Validates CI timing budgets |
| Local CI simulation | `bun run ci:local` | Mirrors GitHub Actions `smart-ci.yml` locally |
| E2E failure diagnostics | `bun run e2e:diagnose` / `bun run e2e:analyze` | Deep-dive debugging **after** E2E failures only (see `docs/testing.md`) |

## 4. Pre-Release Checklist

1. All **Release-Blocking Offline Gates** (steps 1–9) pass on a clean `bun run build`.
2. Relevant **Cloudflare Worker offline suites** pass if Worker/HTTP/OAuth files changed.
3. With `ATTIO_API_KEY` set, **Integration** (`bun run test:integration:smoke` or `:full`) and **MCP E2E** (`bun run test:mcp`) pass, followed by test-data cleanup (`bun run cleanup:test-data`).
4. `CHANGELOG.md` updated under `[Unreleased]` for user-facing changes.
