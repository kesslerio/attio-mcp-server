# MCP Protocol Communication Guidelines

Guidelines for reliable communication between the Attio MCP Server and MCP clients across stdio and HTTP transports.

## Critical Rule: Never Use `console.log()`

The Model Context Protocol over stdio uses **standard output (stdout)** exclusively for JSON-RPC messages:

1. The server receives requests on `stdin`.
2. The server sends JSON-RPC responses on `stdout`.
3. All diagnostic and operational logging must go to `stderr`.

Writing to `stdout` with `console.log()` corrupts the JSON-RPC stream and causes client JSON parse failures (`SyntaxError: Unexpected token in JSON`).

## Safe Logging Practices

### Structured Logger (Preferred in `src/`)

```typescript
import { debug, info, warn, error } from '@/utils/logger.js';

// All logger.* methods write structured output to stderr
debug('module-name', 'Debug message', { toolName, requestId });
info('module-name', 'Info message', { toolName, requestId });
warn('module-name', 'Warning message', { toolName, requestId });
error('module-name', 'Error message', errorObject, { toolName, requestId });
```

### `safeMcpLog`

```typescript
import { safeMcpLog } from '@/utils/logger.js';

safeMcpLog('Processing tool request', { toolName, arguments });
```

## Sanitizing MCP Responses

Sanitize tool payloads before returning them:

```typescript
import { sanitizeMcpResponse } from '@/utils/json-serializer.js';

const result = await processToolRequest(request);
return sanitizeMcpResponse(result);
```

## Verifying Clean `stdout`

```bash
# Capture stdout separately and verify it parses as JSON
node dist/cli.js > stdout.log 2> stderr.log
cat stdout.log | jq .
```

## Protocol Support (`2026-07-28` & Legacy Compatibility)

Both stdio (`dist/cli.js`) and Cloudflare Worker HTTP (`/mcp`, `/`) share the same `createServer` factory on `@modelcontextprotocol/server@2.4.0` and `@modelcontextprotocol/core@2.3.1`, serving MCP protocol revision `2026-07-28` alongside legacy 2025-era compatibility.

### Native Stdio Serving (`dist/cli.js`)

Stdio uses `@modelcontextprotocol/server/stdio`'s `serveStdio` entry with `legacy: 'serve'`:

- **Modern `2026-07-28` wire contract**:
  - `server/discover` returns `supportedVersions: ["2026-07-28"]` and truthful `capabilities` (`resources`, `tools`, `prompts`; unimplemented capabilities such as `prompts.listChanged`, `resources.subscribe`, `logging`, and `ping` are omitted). Server identity is emitted in `_meta["io.modelcontextprotocol/serverInfo"]`.
  - Clients may send normal requests (`tools/list`, `tools/call`, `resources/list`, etc.) directly without a prior `server/discover`.
  - Every modern request must carry `params._meta["io.modelcontextprotocol/protocolVersion"]` and `params._meta["io.modelcontextprotocol/clientCapabilities"]`. Unsupported versions fail with `-32022` (including `requested` and `supported` versions); missing or malformed metadata fails with `-32602` and never downgrades into legacy handling.
  - Ordinary completed results include `resultType: "complete"`. Reserved protocol fields (`_meta` trace metadata, `inputResponses`, `requestState`) are preserved outside business/CRM tool arguments, including through legacy loose-argument normalization. Noninteractive tools never fabricate `input_required` or auto-retry uncertain mutations.
  - Cacheable completed results (`server/discover`, `tools/list`, `prompts/list`, `resources/templates/list`, `resources/list`, `resources/read`) include `ttlMs` and `cacheScope`. Static discovery surfaces (`server/discover`, `tools/list`, `prompts/list`, `resources/list`, `resources/templates/list`) and static catalog reads (`resources/read` for `attio://catalog/capabilities`) use `cacheScope: "public"` with a 60s TTL. Credential-sensitive CRM resource reads (`attio://companies/{id}`, `attio://people/{id}`, `attio://lists/{id}`) remain `cacheScope: "private"` with `ttlMs: 0`. Requests carrying `inputResponses` or `requestState` are always non-cacheable (`ttlMs: 0`, `cacheScope: "private"`).
  - Missing resources on `resources/read` map to `-32602` without leaking upstream details.
- **Legacy 2025-era compatibility**:
  - Clients opening with `initialize` (including after a `server/discover` probe) remain supported through the same server factory, see the same deterministic tool catalog and typed `structuredContent` results, and do not receive 2026-only wire fields (`resultType`, `ttlMs`, `cacheScope`).

### Cloudflare Worker HTTP Serving (`/mcp`, `/`)

The Cloudflare Worker (`examples/cloudflare-mcp-server`) routes `/mcp` and `/` through `@modelcontextprotocol/server`'s `createMcpHandler` and the shared `createServer` factory:

- **Stateless modern `2026-07-28` POST**: Each POST is independent with no prior `initialize` handshake and no `Mcp-Session-Id` header. Standalone `GET` SSE streams and `Last-Event-ID` resumability are not exposed (`405`).
- **Required modern routing headers**: Modern POST requests must include matching `MCP-Protocol-Version` and `Mcp-Method` headers, plus a matching `Mcp-Name` header for `tools/call`, `resources/read`, and `prompts/get`. Missing or mismatched headers return HTTP `400` with JSON-RPC error `-32020`.
- **Outer-boundary `Origin` validation**: Present `Origin` headers (including `OPTIONS` preflight) are checked against exact configured origins (`ALLOWED_ORIGINS`), returning HTTP `403` before dispatch when disallowed. Originless non-browser clients remain allowed.
- **OAuth 2.1 & shared cursor keyring**: Generic OAuth endpoints are owned by `@cloudflare/workers-oauth-provider`, with Attio upstream sign-in as an adapter. Missing or invalid Bearer tokens return HTTP `401`. Pagination cursors across HTTP replicas are sealed with a deployment-owned `CURSOR_KEYRING` secret (missing or invalid keyring fails `/mcp` with HTTP `503`).
- **Legacy HTTP compatibility**: Stateless 2025-era clients are served through the SDK's legacy fallback on the same `createServer` factory.

See [examples/cloudflare-mcp-server/README.md](../examples/cloudflare-mcp-server/README.md) for deployment and verification commands.
