# MCP Protocol Communication Guidelines

This document provides important guidelines for ensuring reliable communication between your MCP server and clients like Claude Desktop.

## Critical Rule: NEVER Use console.log()

**The most important rule when working with MCP servers: NEVER use `console.log()` directly.**

### Why This Is Critical

The Model Context Protocol (MCP) uses **standard output (stdout)** for communication between the server and client:

1. Your MCP server receives requests on stdin
2. Your MCP server sends responses on stdout
3. Any debugging/logging information should go to stderr

If you use `console.log()`, it writes to stdout, which:
- Corrupts the JSON-RPC protocol
- Causes "Unexpected token in JSON" errors in the client
- Makes the MCP client (Claude Desktop) unable to parse your responses

## Safe Logging Practices

### 1. Use safeMcpLog (Preferred)

```typescript
import { safeMcpLog } from '../utils/logger.js';

// Safe MCP logging - won't break protocol
safeMcpLog('Processing tool request', { toolName, arguments });
```

### 2. Use console.error

```typescript
// Safe for MCP protocol - writes to stderr
console.error('Processing tool request', toolName, arguments);
```

### 3. Use Structured Logging

```typescript
import { debug, info, warn, error } from '../utils/logger.js';

// All these write to stderr now
debug('module-name', 'Debug message', { context: 'data' });
info('module-name', 'Info message', { context: 'data' });
warn('module-name', 'Warning message', { context: 'data' });
error('module-name', 'Error message', errorObject, { context: 'data' });
```

## Common MCP Protocol Errors

### Client-Side Error Messages

When protocol communication breaks, the client will show errors like:

```
SyntaxError: Unexpected token in JSON at position 12
SyntaxError: Expected property name or '}' in JSON at position 1
SyntaxError: Unexpected non-whitespace character after JSON at position 15
```

These errors usually indicate console.log output has contaminated the JSON response stream.

### Debugging MCP Protocol Issues

1. Search for `console.log` calls in your codebase
2. Check if any middleware or third-party code writes to stdout
3. Validate responses are proper JSON before sending
4. Use `sanitizeMcpResponse` for all tool responses

## Sanitizing MCP Responses

Always sanitize responses before returning them to the client:

```typescript
import { sanitizeMcpResponse } from '../utils/json-serializer.js';

// In your tool handler
const result = await processToolRequest(request);
return sanitizeMcpResponse(result);
```

## Common Pitfalls

1. **Debug statements**: Even temporary `console.log` statements will break MCP
2. **Third-party libraries**: Check if they write to stdout and redirect if needed
3. **Error handling**: Make sure errors are not logged to stdout
4. **Performance monitoring**: Use stderr for all performance logging

## Testing MCP Communication

To verify your MCP server doesn't contaminate stdout:

```bash
# Capture stdout separately and verify it's pure JSON
node dist/cli.js > stdout.log 2> stderr.log
cat stdout.log | jq . # Should parse cleanly as JSON
```

## Protocol Support (2026-07-28 & Legacy Compatibility)

Native stdio serving (`dist/cli.js`) uses `@modelcontextprotocol/server/stdio`'s `serveStdio` entry with the shared `createServer` factory and `legacy: 'serve'` compatibility:

- **Modern 2026-07-28 wire contract**:
  - `server/discover` returns `supportedVersions: ["2026-07-28"]` and truthful `capabilities` (`resources`, `tools`, `prompts` — only implemented capabilities are advertised; no `prompts.listChanged`, `resources.subscribe`, `logging`, or `ping`). Server identity is emitted in `_meta["io.modelcontextprotocol/serverInfo"]`.
  - Clients may send normal requests (`tools/list`, `tools/call`, etc.) directly without prior `server/discover`.
  - Every modern request must carry `params._meta["io.modelcontextprotocol/protocolVersion"]` and `params._meta["io.modelcontextprotocol/clientCapabilities"]`. Unsupported versions fail with `-32022` (including `requested` and `supported` versions); missing or malformed metadata fails with `-32602` and never downgrades into legacy handling.
  - Ordinary completed results include `resultType: "complete"`. Reserved protocol fields (`_meta` trace metadata, `inputResponses`, `requestState`) are preserved outside business/CRM tool arguments, including through legacy loose-argument normalization. Noninteractive tools never fabricate `input_required` or auto-retry uncertain mutations.
  - Cacheable completed results (`server/discover`, `tools/list`, `prompts/list`, `resources/templates/list`, `resources/list`, `resources/read`) include `ttlMs` and `cacheScope`. Static discovery surfaces (`server/discover`, `tools/list`, `prompts/list`, `resources/list`, `resources/templates/list`) and static catalog reads (`resources/read` for `attio://catalog/capabilities`) use `cacheScope: "public"` with a 60s TTL; credential-sensitive CRM resource reads (`attio://companies/{id}`, `attio://people/{id}`, `attio://lists/{id}`) remain `cacheScope: "private"` with `ttlMs: 0`; requests carrying `inputResponses` or `requestState` are always emitted non-cacheable (`ttlMs: 0`, `cacheScope: "private"`).
  - Missing resources on `resources/read` map to `-32602` without leaking upstream details.
- **Legacy 2025-era compatibility**:
  - Clients opening with `initialize` (including after a `server/discover` probe) remain fully supported through the same server factory, see the same deterministic tool catalog and typed `structuredContent` results, and do not receive 2026-only wire fields (`resultType`, `ttlMs`, `cacheScope`).

Always follow these guidelines to ensure reliable communication between your MCP server and clients.