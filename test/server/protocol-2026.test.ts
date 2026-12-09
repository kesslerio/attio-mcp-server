import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import {
  createServer as createHttpServer,
  type Server as HttpServer,
} from 'node:http';
import type { AddressInfo } from 'node:net';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { CompanyMockFactory } from '@test/utils/mock-factories/CompanyMockFactory.js';
import { PersonMockFactory } from '@test/utils/mock-factories/PersonMockFactory.js';
import { ListMockFactory } from '@test/utils/mock-factories/ListMockFactory.js';
import { normalizeToolRequest } from '@/handlers/tools/index.js';

const CLI_PATH = path.resolve('dist/cli.js');
const MODERN_VERSION = '2026-07-28';
const PROTOCOL_VERSION_KEY = 'io.modelcontextprotocol/protocolVersion';
const CLIENT_CAPABILITIES_KEY = 'io.modelcontextprotocol/clientCapabilities';
const SERVER_INFO_KEY = 'io.modelcontextprotocol/serverInfo';

interface JsonRpcResponse {
  jsonrpc: '2.0';
  id: number | string | null;
  result?: Record<string, unknown>;
  error?: {
    code: number;
    message: string;
    data?: unknown;
  };
}

function modernMeta(
  extra: Record<string, unknown> = {}
): Record<string, unknown> {
  return {
    [PROTOCOL_VERSION_KEY]: MODERN_VERSION,
    [CLIENT_CAPABILITIES_KEY]: {},
    ...extra,
  };
}

class RawStdioClient {
  private child: ChildProcessWithoutNullStreams;
  private cwd: string;
  private buffer = '';
  private pending = new Map<
    number | string,
    {
      resolve: (response: JsonRpcResponse) => void;
      reject: (error: Error) => void;
      timer: NodeJS.Timeout;
    }
  >();
  private stderrChunks: string[] = [];

  private constructor(child: ChildProcessWithoutNullStreams, cwd: string) {
    this.child = child;
    this.cwd = cwd;

    child.stdout.setEncoding('utf8');
    child.stdout.on('data', (chunk: string) => {
      this.buffer += chunk;
      let newlineIdx = this.buffer.indexOf('\n');
      while (newlineIdx !== -1) {
        const line = this.buffer.slice(0, newlineIdx).trim();
        this.buffer = this.buffer.slice(newlineIdx + 1);
        if (line.length > 0) {
          const parsed = JSON.parse(line) as JsonRpcResponse;
          if (parsed.id !== undefined && parsed.id !== null) {
            const waiter = this.pending.get(parsed.id);
            if (waiter) {
              clearTimeout(waiter.timer);
              this.pending.delete(parsed.id);
              waiter.resolve(parsed);
            }
          }
        }
        newlineIdx = this.buffer.indexOf('\n');
      }
    });

    child.stderr.setEncoding('utf8');
    child.stderr.on('data', (chunk: string) => {
      this.stderrChunks.push(chunk);
    });

    child.on('exit', (code, signal) => {
      for (const [id, waiter] of this.pending.entries()) {
        clearTimeout(waiter.timer);
        waiter.reject(
          new Error(
            `Server exited before answering request ${String(id)} (code=${String(code)}, signal=${String(signal)}): ${this.stderrChunks.join('')}`
          )
        );
      }
      this.pending.clear();
    });
  }

  static async start(baseUrl: string): Promise<RawStdioClient> {
    const cwd = await mkdtemp(path.join(tmpdir(), 'attio-proto-2026-'));
    const child = spawn('node', [CLI_PATH], {
      cwd,
      stdio: ['pipe', 'pipe', 'pipe'],
      env: {
        PATH: process.env.PATH ?? '',
        ATTIO_API_KEY: 'proto-2026-offline-fixture',
        ATTIO_BASE_URL: baseUrl,
        ATTIO_MCP_TOOL_MODE: 'full',
        MCP_TOOLSETS: 'all',
        MCP_LOG_LEVEL: 'ERROR',
      },
    });
    return new RawStdioClient(child, cwd);
  }

  request(
    id: number | string,
    method: string,
    params?: Record<string, unknown>,
    timeoutMs = 10_000
  ): Promise<JsonRpcResponse> {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(
          new Error(
            `Timed out waiting for response to ${method} (id=${String(id)}). stderr: ${this.stderrChunks.join('')}`
          )
        );
      }, timeoutMs);
      this.pending.set(id, { resolve, reject, timer });
      const payload: Record<string, unknown> = {
        jsonrpc: '2.0',
        id,
        method,
      };
      if (params !== undefined) {
        payload.params = params;
      }
      this.child.stdin.write(`${JSON.stringify(payload)}\n`);
    });
  }

  notify(method: string, params?: Record<string, unknown>): void {
    const payload: Record<string, unknown> = {
      jsonrpc: '2.0',
      method,
    };
    if (params !== undefined) {
      payload.params = params;
    }
    this.child.stdin.write(`${JSON.stringify(payload)}\n`);
  }

  async close(): Promise<void> {
    for (const waiter of this.pending.values()) {
      clearTimeout(waiter.timer);
    }
    this.pending.clear();
    if (!this.child.stdin.destroyed) {
      this.child.stdin.end();
    }
    await new Promise<void>((resolve) => {
      if (this.child.exitCode !== null || this.child.signalCode !== null) {
        resolve();
        return;
      }
      const killTimer = setTimeout(() => {
        this.child.kill('SIGKILL');
        resolve();
      }, 2_000);
      this.child.once('exit', () => {
        clearTimeout(killTimer);
        resolve();
      });
    });
    await rm(this.cwd, { recursive: true, force: true });
  }
}

describe('protocol 2026-07-28 raw stdio wire contract', () => {
  const company = CompanyMockFactory.create({ name: 'Wire Fixture Corp' });
  const person = PersonMockFactory.create({ name: 'Wire Fixture Person' });
  const list = ListMockFactory.create({ name: 'Wire Fixture List' });

  let upstream: HttpServer;
  let baseUrl: string;
  let upstreamRequests: Array<{ method: string; url: string; body: string }>;
  let deleteWrites: number;
  let activeClients: RawStdioClient[];

  beforeEach(async () => {
    upstreamRequests = [];
    deleteWrites = 0;
    activeClients = [];

    upstream = createHttpServer((req, res) => {
      const chunks: Buffer[] = [];
      req.on('data', (chunk: Buffer) => chunks.push(chunk));
      req.on('end', () => {
        const body = Buffer.concat(chunks).toString('utf8');
        upstreamRequests.push({
          method: req.method ?? '',
          url: req.url ?? '',
          body,
        });

        if (req.method === 'DELETE') {
          deleteWrites += 1;
          req.socket.destroy();
          return;
        }

        res.setHeader('Content-Type', 'application/json');
        if (req.url?.includes('/objects/companies/records/query')) {
          res.end(JSON.stringify({ data: [company] }));
          return;
        }
        if (req.url?.includes('/objects/people/records/query')) {
          res.end(JSON.stringify({ data: [person] }));
          return;
        }
        if (req.url?.startsWith('/v2/lists?') || req.url === '/v2/lists') {
          res.end(JSON.stringify({ data: [list] }));
          return;
        }
        if (
          req.url?.includes(
            `/objects/companies/records/${company.id.record_id}`
          )
        ) {
          res.end(JSON.stringify({ data: company }));
          return;
        }
        if (
          req.url?.includes(`/objects/people/records/${person.id.record_id}`)
        ) {
          res.end(JSON.stringify({ data: person }));
          return;
        }
        if (req.url?.includes(`/lists/${list.id.list_id}`)) {
          res.end(JSON.stringify({ data: list }));
          return;
        }
        res.writeHead(404);
        res.end(JSON.stringify({ message: 'private-upstream-detail' }));
      });
    });

    await new Promise<void>((resolve) =>
      upstream.listen(0, '127.0.0.1', resolve)
    );
    const port = (upstream.address() as AddressInfo).port;
    baseUrl = `http://127.0.0.1:${port}/v2`;
  });

  afterEach(async () => {
    for (const client of activeClients) {
      await client.close();
    }
    upstream.closeAllConnections();
    await new Promise<void>((resolve) => upstream.close(() => resolve()));
  });

  async function spawnClient(): Promise<RawStdioClient> {
    const client = await RawStdioClient.start(baseUrl);
    activeClients.push(client);
    return client;
  }

  it('serves server/discover with supportedVersions, truthful capabilities, serverInfo in _meta, and cache hints without CRM calls', async () => {
    const client = await spawnClient();
    const response = await client.request(1, 'server/discover', {
      _meta: modernMeta(),
    });

    expect(response.error).toBeUndefined();
    expect(response.result).toMatchObject({
      resultType: 'complete',
      supportedVersions: [MODERN_VERSION],
      capabilities: {
        resources: {},
        tools: {},
        prompts: {},
      },
      ttlMs: 60_000,
      cacheScope: 'public',
      _meta: {
        [SERVER_INFO_KEY]: {
          name: 'attio-mcp-server',
          version: expect.any(String),
        },
      },
    });
    expect(response.result).not.toHaveProperty('serverInfo');
    const caps = response.result?.capabilities as Record<string, unknown>;
    expect(caps.prompts).toEqual({});
    expect(caps.resources).toEqual({});
    expect(caps.tools).toEqual({});
    expect(caps).not.toHaveProperty('logging');
    expect(upstreamRequests).toHaveLength(0);
  });

  it('serves direct modern tools/list and tools/call without prior server/discover, and all cacheable result families', async () => {
    const client = await spawnClient();

    // Direct modern tools/list without prior server/discover
    const toolsList = await client.request(1, 'tools/list', {
      _meta: modernMeta(),
    });
    expect(toolsList.error).toBeUndefined();
    expect(toolsList.result).toMatchObject({
      resultType: 'complete',
      ttlMs: 60_000,
      cacheScope: 'public',
      _meta: {
        [SERVER_INFO_KEY]: {
          name: 'attio-mcp-server',
        },
      },
    });
    const tools = toolsList.result?.tools as Array<{
      name: string;
      outputSchema?: unknown;
    }>;
    expect(tools.length).toBeGreaterThan(0);
    expect(
      tools.find((t) => t.name === 'records_get_details')?.outputSchema
    ).toBeDefined();

    // Direct modern tools/call with trace metadata + reserved retry fields
    const traceparent =
      '00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01';
    const tracestate = 'vendor=value';
    const baggage = 'env=test';
    const toolCall = await client.request(2, 'tools/call', {
      _meta: modernMeta({ traceparent, tracestate, baggage }),
      inputResponses: {
        confirm: { action: 'accept', content: { confirmed: true } },
      },
      requestState: 'opaque-state-token',
      name: 'records_get_details',
      arguments: {
        resource_type: 'companies',
        record_id: company.id.record_id,
      },
    });
    expect(toolCall.error).toBeUndefined();
    expect(toolCall.result).toMatchObject({
      resultType: 'complete',
      isError: false,
      structuredContent: {
        data: {
          id: company.id,
        },
      },
      _meta: {
        [SERVER_INFO_KEY]: {
          name: 'attio-mcp-server',
        },
      },
    });
    expect(toolCall.result?.resultType).not.toBe('input_required');
    expect(JSON.stringify(upstreamRequests)).not.toContain(traceparent);
    expect(JSON.stringify(upstreamRequests)).not.toContain(
      'opaque-state-token'
    );
    expect(JSON.stringify(upstreamRequests)).not.toContain('inputResponses');

    // prompts/list (static, cacheable)
    const promptsList = await client.request(3, 'prompts/list', {
      _meta: modernMeta(),
    });
    expect(promptsList.error).toBeUndefined();
    expect(promptsList.result).toMatchObject({
      resultType: 'complete',
      ttlMs: 60_000,
      cacheScope: 'public',
    });
    expect((promptsList.result?.prompts as unknown[]).length).toBeGreaterThan(
      0
    );

    // resources/templates/list (static, cacheable)
    const templatesList = await client.request(4, 'resources/templates/list', {
      _meta: modernMeta(),
    });
    expect(templatesList.error).toBeUndefined();
    expect(templatesList.result).toMatchObject({
      resultType: 'complete',
      ttlMs: 60_000,
      cacheScope: 'public',
      resourceTemplates: [
        expect.objectContaining({ uriTemplate: 'attio://companies/{id}' }),
        expect.objectContaining({ uriTemplate: 'attio://people/{id}' }),
        expect.objectContaining({ uriTemplate: 'attio://lists/{id}' }),
      ],
    });

    // resources/list (static discovery -> public, 60s TTL, zero CRM calls)
    const upstreamBeforeStaticDiscovery = upstreamRequests.length;
    const resourcesList = await client.request(5, 'resources/list', {
      _meta: modernMeta(),
    });
    expect(resourcesList.error).toBeUndefined();
    expect(resourcesList.result).toMatchObject({
      resultType: 'complete',
      ttlMs: 60_000,
      cacheScope: 'public',
    });
    const resourceUris = (
      resourcesList.result?.resources as Array<{ uri: string }>
    ).map((r) => r.uri);
    expect(resourceUris).toEqual([
      'attio://catalog/capabilities',
      'ui://attio-mcp/briefing.html',
      'ui://attio-mcp/merge-diff.html',
      'ui://attio-mcp/report.html',
    ]);

    // resources/read on static catalog URI (public, 60s TTL, zero CRM calls)
    const staticCatalogRead = await client.request(6, 'resources/read', {
      _meta: modernMeta(),
      uri: 'attio://catalog/capabilities',
    });
    expect(staticCatalogRead.error).toBeUndefined();
    expect(staticCatalogRead.result).toMatchObject({
      resultType: 'complete',
      ttlMs: 60_000,
      cacheScope: 'public',
      contents: [
        expect.objectContaining({
          uri: 'attio://catalog/capabilities',
          mimeType: 'application/json',
        }),
      ],
    });
    expect(upstreamRequests).toHaveLength(upstreamBeforeStaticDiscovery);

    // resources/read on CRM record URI (credential-sensitive -> private, 0 TTL)
    const resourceRead = await client.request(7, 'resources/read', {
      _meta: modernMeta(),
      uri: `attio://companies/${company.id.record_id}`,
    });
    expect(resourceRead.error).toBeUndefined();
    expect(resourceRead.result).toMatchObject({
      resultType: 'complete',
      ttlMs: 0,
      cacheScope: 'private',
      contents: [
        expect.objectContaining({
          uri: `attio://companies/${company.id.record_id}`,
          mimeType: 'application/json',
        }),
      ],
    });
  });

  it('marks cacheable responses non-cacheable when inputResponses or requestState are present', async () => {
    const client = await spawnClient();

    const toolsWithState = await client.request(1, 'tools/list', {
      _meta: modernMeta(),
      requestState: 'state-1',
    });
    expect(toolsWithState.result).toMatchObject({
      resultType: 'complete',
      ttlMs: 0,
      cacheScope: 'private',
    });

    const promptsWithResponses = await client.request(2, 'prompts/list', {
      _meta: modernMeta(),
      inputResponses: { step1: { action: 'accept' } },
    });
    expect(promptsWithResponses.result).toMatchObject({
      resultType: 'complete',
      ttlMs: 0,
      cacheScope: 'private',
    });

    const templatesWithState = await client.request(
      3,
      'resources/templates/list',
      {
        _meta: modernMeta(),
        requestState: 'state-2',
      }
    );
    expect(templatesWithState.result).toMatchObject({
      resultType: 'complete',
      ttlMs: 0,
      cacheScope: 'private',
    });

    const resourcesListWithState = await client.request(4, 'resources/list', {
      _meta: modernMeta(),
      requestState: 'state-3',
    });
    expect(resourcesListWithState.result).toMatchObject({
      resultType: 'complete',
      ttlMs: 0,
      cacheScope: 'private',
    });

    const staticReadWithResponses = await client.request(5, 'resources/read', {
      _meta: modernMeta(),
      inputResponses: { step1: { action: 'accept' } },
      uri: 'attio://catalog/capabilities',
    });
    expect(staticReadWithResponses.result).toMatchObject({
      resultType: 'complete',
      ttlMs: 0,
      cacheScope: 'private',
    });

    const readWithResponses = await client.request(6, 'resources/read', {
      _meta: modernMeta(),
      inputResponses: { step1: { action: 'accept' } },
      uri: `attio://companies/${company.id.record_id}`,
    });
    expect(readWithResponses.result).toMatchObject({
      resultType: 'complete',
      ttlMs: 0,
      cacheScope: 'private',
    });
  });

  it('rejects unsupported protocol versions with -32022 and malformed/missing metadata with -32602 without downgrading to legacy', async () => {
    const client = await spawnClient();

    // Unsupported future version on opening request
    const unsupportedFuture = await client.request(1, 'server/discover', {
      _meta: {
        [PROTOCOL_VERSION_KEY]: '2099-01-01',
        [CLIENT_CAPABILITIES_KEY]: {},
      },
    });
    expect(unsupportedFuture.result).toBeUndefined();
    expect(unsupportedFuture.error).toMatchObject({
      code: -32022,
      data: {
        requested: '2099-01-01',
        supported: [MODERN_VERSION],
      },
    });

    // Legacy version claimed inside modern envelope -> -32022, never downgrades
    const unsupportedLegacyClaim = await client.request(2, 'tools/list', {
      _meta: {
        [PROTOCOL_VERSION_KEY]: '2025-11-25',
        [CLIENT_CAPABILITIES_KEY]: {},
      },
    });
    expect(unsupportedLegacyClaim.result).toBeUndefined();
    expect(unsupportedLegacyClaim.error).toMatchObject({
      code: -32022,
      data: {
        requested: '2025-11-25',
        supported: [MODERN_VERSION],
      },
    });

    // Malformed modern _meta (missing clientCapabilities) -> -32602
    const malformedOpening = await client.request(3, 'tools/list', {
      _meta: {
        [PROTOCOL_VERSION_KEY]: MODERN_VERSION,
      },
    });
    expect(malformedOpening.result).toBeUndefined();
    expect(malformedOpening.error).toMatchObject({
      code: -32602,
    });

    // Pin connection to modern era
    const pinned = await client.request(4, 'tools/list', {
      _meta: modernMeta(),
    });
    expect(pinned.error).toBeUndefined();

    // Missing _meta on a modern-pinned connection -> -32602, never downgrades
    const missingMetaAfterPin = await client.request(5, 'tools/list', {});
    expect(missingMetaAfterPin.result).toBeUndefined();
    expect(missingMetaAfterPin.error).toMatchObject({
      code: -32602,
    });

    // Legacy initialize on a modern-pinned connection -> -32022, never downgrades
    const legacyAfterPin = await client.request(6, 'initialize', {
      protocolVersion: '2025-11-25',
      capabilities: {},
      clientInfo: { name: 'legacy-client', version: '1.0.0' },
    });
    expect(legacyAfterPin.result).toBeUndefined();
    expect(legacyAfterPin.error).toMatchObject({
      code: -32022,
    });
  });

  it('maps modern missing resources to -32602, rejects unimplemented methods, and never auto-retries uncertain mutations', async () => {
    const client = await spawnClient();

    // Missing resource -> -32602 without leaking upstream error text
    const missing = await client.request(1, 'resources/read', {
      _meta: modernMeta(),
      uri: 'attio://companies/missing-record-id',
    });
    expect(missing.result).toBeUndefined();
    expect(missing.error?.code).toBe(-32602);
    expect(JSON.stringify(missing)).not.toContain('private-upstream-detail');

    // Unimplemented capabilities must not become active methods
    for (const [id, method, params] of [
      [2, 'logging/setLevel', { _meta: modernMeta(), level: 'info' }],
      [3, 'ping', { _meta: modernMeta() }],
      [
        4,
        'resources/subscribe',
        {
          _meta: modernMeta(),
          uri: `attio://companies/${company.id.record_id}`,
        },
      ],
    ] as const) {
      const response = await client.request(id, method, { ...params });
      expect(response.result).toBeUndefined();
      expect(response.error?.code).toBe(-32601);
    }

    // Uncertain mutation on modern wire: never auto-retried, non-retryable complete result
    const uncertain = await client.request(5, 'tools/call', {
      _meta: modernMeta(),
      name: 'records_delete',
      arguments: {
        resource_type: 'companies',
        record_id: company.id.record_id,
      },
    });
    expect(uncertain.error).toBeUndefined();
    expect(uncertain.result).toMatchObject({
      resultType: 'complete',
      isError: true,
      structuredContent: {
        error: {
          retryable: false,
        },
      },
    });
    expect(JSON.stringify(uncertain.result?.structuredContent)).toMatch(
      /read back/i
    );
    expect(deleteWrites).toBe(1);
  });

  it('retains full legacy initialize compatibility and parity with modern tool catalog and typed results', async () => {
    const modernClient = await spawnClient();
    const legacyClient = await spawnClient();

    const modernToolsResp = await modernClient.request(1, 'tools/list', {
      _meta: modernMeta(),
    });
    const modernCallResp = await modernClient.request(2, 'tools/call', {
      _meta: modernMeta(),
      name: 'records_get_details',
      arguments: {
        resource_type: 'companies',
        record_id: company.id.record_id,
      },
    });

    const initResp = await legacyClient.request(1, 'initialize', {
      protocolVersion: '2025-11-25',
      capabilities: {},
      clientInfo: { name: 'legacy-wire-client', version: '1.0.0' },
    });
    expect(initResp.error).toBeUndefined();
    expect(initResp.result).toMatchObject({
      protocolVersion: '2025-11-25',
      capabilities: {
        resources: {},
        tools: {},
        prompts: {},
      },
      serverInfo: {
        name: 'attio-mcp-server',
        version: expect.any(String),
      },
    });
    expect(initResp.result).not.toHaveProperty('resultType');

    legacyClient.notify('notifications/initialized', {});

    const legacyToolsResp = await legacyClient.request(2, 'tools/list', {});
    expect(legacyToolsResp.error).toBeUndefined();
    expect(legacyToolsResp.result).not.toHaveProperty('resultType');
    expect(legacyToolsResp.result).not.toHaveProperty('ttlMs');
    expect(legacyToolsResp.result).not.toHaveProperty('cacheScope');

    const modernToolNames = (
      modernToolsResp.result?.tools as Array<{ name: string }>
    ).map((t) => t.name);
    const legacyToolNames = (
      legacyToolsResp.result?.tools as Array<{ name: string }>
    ).map((t) => t.name);
    expect(modernToolNames).toEqual(legacyToolNames);

    const legacyCallResp = await legacyClient.request(3, 'tools/call', {
      name: 'records_get_details',
      arguments: {
        resource_type: 'companies',
        record_id: company.id.record_id,
      },
    });
    expect(legacyCallResp.error).toBeUndefined();
    expect(legacyCallResp.result).not.toHaveProperty('resultType');
    expect(legacyCallResp.result?.structuredContent).toEqual(
      modernCallResp.result?.structuredContent
    );

    const legacyTemplatesResp = await legacyClient.request(
      4,
      'resources/templates/list',
      {}
    );
    expect(legacyTemplatesResp.error).toBeUndefined();
    expect(legacyTemplatesResp.result).not.toHaveProperty('resultType');
    expect(legacyTemplatesResp.result).not.toHaveProperty('ttlMs');
    expect(legacyTemplatesResp.result).not.toHaveProperty('cacheScope');
    expect(
      (legacyTemplatesResp.result?.resourceTemplates as unknown[]).length
    ).toBe(3);
  });

  it('supports server/discover probe followed by legacy initialize fallback on the same connection', async () => {
    const client = await spawnClient();

    const discover = await client.request(1, 'server/discover', {
      _meta: modernMeta(),
    });
    expect(discover.error).toBeUndefined();
    expect(discover.result).toMatchObject({
      resultType: 'complete',
      supportedVersions: [MODERN_VERSION],
    });

    const init = await client.request(2, 'initialize', {
      protocolVersion: '2025-11-25',
      capabilities: {},
      clientInfo: { name: 'probe-fallback-client', version: '1.0.0' },
    });
    expect(init.error).toBeUndefined();
    expect(init.result).toMatchObject({
      protocolVersion: '2025-11-25',
    });
    expect(init.result).not.toHaveProperty('resultType');

    client.notify('notifications/initialized', {});
    const tools = await client.request(3, 'tools/list', {});
    expect(tools.error).toBeUndefined();
    expect(tools.result).not.toHaveProperty('resultType');
    expect((tools.result?.tools as unknown[]).length).toBeGreaterThan(0);
  });
});

describe('normalizeToolRequest protocol field preservation', () => {
  it('preserves _meta trace metadata, inputResponses, and requestState outside arguments in standard format', () => {
    const meta = {
      traceparent: '00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01',
      tracestate: 'k=v',
      baggage: 'tenant=test',
    };
    const inputResponses = { confirm: { action: 'accept' } };
    const requestState = 'opaque-state';

    const normalized = normalizeToolRequest({
      method: 'tools/call',
      params: {
        name: 'records_get_details',
        arguments: { resource_type: 'companies', record_id: 'rec-1' },
        _meta: meta,
        inputResponses,
        requestState,
      },
    });

    expect(normalized.params.name).toBe('records_get_details');
    expect(normalized.params.arguments).toEqual({
      resource_type: 'companies',
      record_id: 'rec-1',
    });
    expect(normalized.params._meta).toEqual(meta);
    expect(
      (normalized.params as Record<string, unknown>).inputResponses
    ).toEqual(inputResponses);
    expect((normalized.params as Record<string, unknown>).requestState).toBe(
      requestState
    );
  });

  it('keeps _meta, inputResponses, and requestState out of CRM arguments during legacy loose-argument normalization', () => {
    const meta = {
      traceparent: '00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01',
    };
    const inputResponses = { confirm: { action: 'accept' } };
    const requestState = 'opaque-state';

    const normalized = normalizeToolRequest({
      method: 'tools/call',
      params: {
        name: 'records_search',
        resource_type: 'companies',
        query: 'Acme',
        _meta: meta,
        inputResponses,
        requestState,
      },
    });

    expect(normalized.params.arguments).toEqual({
      resource_type: 'companies',
      query: 'Acme',
    });
    expect(normalized.params.arguments).not.toHaveProperty('_meta');
    expect(normalized.params.arguments).not.toHaveProperty('inputResponses');
    expect(normalized.params.arguments).not.toHaveProperty('requestState');
    expect(normalized.params._meta).toEqual(meta);
    expect(
      (normalized.params as Record<string, unknown>).inputResponses
    ).toEqual(inputResponses);
    expect((normalized.params as Record<string, unknown>).requestState).toBe(
      requestState
    );
  });

  it('does not synthesize CRM arguments when only reserved protocol fields are present on a zero-argument call', () => {
    const meta = {
      traceparent: '00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01',
    };

    const normalized = normalizeToolRequest({
      method: 'tools/call',
      params: {
        name: 'capabilities_get',
        _meta: meta,
        requestState: 'opaque-state',
      },
    });

    expect(normalized.params.arguments).toBeUndefined();
    expect(normalized.params._meta).toEqual(meta);
    expect((normalized.params as Record<string, unknown>).requestState).toBe(
      'opaque-state'
    );
  });
});
