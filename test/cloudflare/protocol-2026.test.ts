/**
 * Offline workerd acceptance for the 2026-07-28 Worker HTTP wire contract,
 * exact Origin boundary validation, legacy stateless compatibility, OAuth
 * bearer session independence, and shared server capability parity.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Miniflare } from 'miniflare';
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import { CompanyMockFactory } from '@test/utils/mock-factories/CompanyMockFactory.js';
import { PersonMockFactory } from '@test/utils/mock-factories/PersonMockFactory.js';
import { ListMockFactory } from '@test/utils/mock-factories/ListMockFactory.js';
import {
  CLIENT_CAPABILITIES_META_KEY,
  createWorkerHarness,
  MODERN_PROTOCOL_VERSION,
  modernMeta,
  parseRpcResponse,
  postLegacyRpc,
  postRpc,
  PROTOCOL_VERSION_META_KEY,
  SERVER_INFO_META_KEY,
  type WorkerHarness,
} from './worker-harness.js';

const company = CompanyMockFactory.create({ name: 'Protocol 2026 Corp' });
const person = PersonMockFactory.create({ name: 'Protocol 2026 Person' });
const list = ListMockFactory.create({ name: 'Protocol 2026 List' });
const validBearer = 'proto-2026-valid-session';
const expiredBearer = 'proto-2026-expired-session';
const attioToken = 'proto-2026-attio-token';

interface JsonRpcReply {
  jsonrpc: '2.0';
  id: number | string | null;
  result?: Record<string, unknown>;
  error?: {
    code: number;
    message: string;
    data?: unknown;
  };
}

describe('Cloudflare Worker 2026-07-28 HTTP wire contract', () => {
  let harness: WorkerHarness;
  let upstreamRequests: Array<{ method: string; path: string; body: string }> =
    [];
  let deleteWrites = 0;

  beforeAll(async () => {
    harness = await createWorkerHarness();
  }, 150_000);

  afterAll(async () => {
    await harness?.dispose();
  });

  function startWorker(options?: {
    mode?: string;
    allowedOrigins?: string;
  }): Promise<Miniflare> {
    const mode = options?.mode ?? 'full';
    const bindings: Record<string, string> = {};
    if (options?.allowedOrigins !== undefined) {
      bindings.ALLOWED_ORIGINS = options.allowedOrigins;
    }

    return harness.start({
      banner: `process.env.ATTIO_MCP_TOOL_MODE = ${JSON.stringify(mode)}; process.env.LOG_LEVEL = 'error';`,
      bindings,
      sessions: { [validBearer]: attioToken },
      expiredSessions: { [expiredBearer]: attioToken },
      outboundService: async (request) => {
        const url = new URL(request.url);
        expect(url.hostname).toBe('api.attio.com');
        expect(request.headers.get('Authorization')).toBe(
          `Bearer ${attioToken}`
        );
        const body = request.method === 'GET' ? '' : await request.text();
        upstreamRequests.push({
          method: request.method,
          path: url.pathname,
          body,
        });

        if (request.method === 'DELETE') {
          deleteWrites += 1;
          return new Response('offline upstream failure', { status: 503 });
        }

        if (url.pathname.includes('/objects/companies/records/query')) {
          return Response.json({ data: [company] });
        }
        if (url.pathname.includes('/objects/people/records/query')) {
          return Response.json({ data: [person] });
        }
        if (url.pathname === '/v2/lists') {
          return Response.json({ data: [list] });
        }
        if (
          url.pathname ===
          `/v2/objects/companies/records/${company.id.record_id}`
        ) {
          return Response.json({ data: company });
        }
        if (
          url.pathname === `/v2/objects/people/records/${person.id.record_id}`
        ) {
          return Response.json({ data: person });
        }
        if (url.pathname === `/v2/lists/${list.id.list_id}`) {
          return Response.json({ data: list });
        }
        if (url.pathname.endsWith('/attributes')) {
          return Response.json({ data: [] });
        }

        return Response.json(
          { message: 'private-upstream-detail' },
          { status: 404 }
        );
      },
    });
  }

  it('serves direct modern discovery, tools, resources, and prompts without initialize or Mcp-Session-Id', async () => {
    upstreamRequests = [];
    const worker = await startWorker();

    // 1. server/discover without initialize and with zero upstream CRM calls
    const discoverRes = await postRpc(worker, validBearer, 'server/discover');
    expect(discoverRes.status).toBe(200);
    expect(discoverRes.headers.get('mcp-session-id')).toBeNull();
    expect(discoverRes.headers.get('content-type')).toContain(
      'application/json'
    );
    const discover = (await discoverRes.json()) as JsonRpcReply;
    expect(discover.error).toBeUndefined();
    expect(discover.result).toMatchObject({
      resultType: 'complete',
      supportedVersions: [MODERN_PROTOCOL_VERSION],
      capabilities: {
        resources: {},
        tools: {},
        prompts: {},
      },
      ttlMs: 60_000,
      cacheScope: 'public',
      _meta: {
        [SERVER_INFO_META_KEY]: {
          name: 'attio-mcp-server',
          version: expect.any(String),
        },
      },
    });
    expect(discover.result).not.toHaveProperty('serverInfo');
    expect(upstreamRequests).toHaveLength(0);

    // 2. Direct tools/list (static, cacheable)
    const toolsRes = await postRpc(worker, validBearer, 'tools/list');
    expect(toolsRes.status).toBe(200);
    expect(toolsRes.headers.get('mcp-session-id')).toBeNull();
    const toolsBody = (await toolsRes.json()) as JsonRpcReply;
    expect(toolsBody.result).toMatchObject({
      resultType: 'complete',
      ttlMs: 60_000,
      cacheScope: 'public',
    });
    const tools = toolsBody.result?.tools as Array<{
      name: string;
      outputSchema?: unknown;
    }>;
    expect(
      tools.find((tool) => tool.name === 'records_get_details')?.outputSchema
    ).toBeDefined();

    // 3. Direct tools/call with traceparent and reserved retry fields
    const traceparent =
      '00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01';
    const callRes = await postRpc(worker, validBearer, 'tools/call', {
      _meta: modernMeta({ traceparent }),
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
    expect(callRes.status).toBe(200);
    expect(callRes.headers.get('mcp-session-id')).toBeNull();
    const callBody = (await callRes.json()) as JsonRpcReply;
    expect(callBody.error).toBeUndefined();
    expect(callBody.result).toMatchObject({
      resultType: 'complete',
      isError: false,
      structuredContent: {
        data: { id: company.id },
      },
    });
    expect(JSON.stringify(upstreamRequests)).not.toContain(traceparent);
    expect(JSON.stringify(upstreamRequests)).not.toContain(
      'opaque-state-token'
    );

    // 4. resources/templates/list, resources/list, and resources/read
    const templatesRes = await postRpc(
      worker,
      validBearer,
      'resources/templates/list'
    );
    expect(templatesRes.status).toBe(200);
    expect(templatesRes.headers.get('mcp-session-id')).toBeNull();
    const templatesBody = (await templatesRes.json()) as JsonRpcReply;
    expect(templatesBody.result).toMatchObject({
      resultType: 'complete',
      ttlMs: 60_000,
      cacheScope: 'public',
      resourceTemplates: [
        expect.objectContaining({ uriTemplate: 'attio://companies/{id}' }),
        expect.objectContaining({ uriTemplate: 'attio://people/{id}' }),
        expect.objectContaining({ uriTemplate: 'attio://lists/{id}' }),
      ],
    });

    const resourcesRes = await postRpc(worker, validBearer, 'resources/list');
    expect(resourcesRes.status).toBe(200);
    const resourcesBody = (await resourcesRes.json()) as JsonRpcReply;
    expect(resourcesBody.result).toMatchObject({
      resultType: 'complete',
      ttlMs: 60_000,
      cacheScope: 'public',
    });
    const resourceUris = (
      resourcesBody.result?.resources as Array<{ uri: string }>
    ).map((resource) => resource.uri);
    expect(resourceUris).toEqual([
      'attio://catalog/capabilities',
      'ui://attio-mcp/briefing.html',
      'ui://attio-mcp/merge-diff.html',
      'ui://attio-mcp/report.html',
    ]);

    const catalogReadRes = await postRpc(
      worker,
      validBearer,
      'resources/read',
      {
        uri: 'attio://catalog/capabilities',
      }
    );
    expect(catalogReadRes.status).toBe(200);
    expect(catalogReadRes.headers.get('mcp-session-id')).toBeNull();
    const catalogReadBody = (await catalogReadRes.json()) as JsonRpcReply;
    expect(catalogReadBody.result).toMatchObject({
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

    const readRes = await postRpc(worker, validBearer, 'resources/read', {
      uri: `attio://companies/${company.id.record_id}`,
    });
    expect(readRes.status).toBe(200);
    expect(readRes.headers.get('mcp-session-id')).toBeNull();
    const readBody = (await readRes.json()) as JsonRpcReply;
    expect(readBody.result).toMatchObject({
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

    // 5. prompts/list and prompts/get
    const promptsRes = await postRpc(worker, validBearer, 'prompts/list');
    expect(promptsRes.status).toBe(200);
    expect(promptsRes.headers.get('mcp-session-id')).toBeNull();
    const promptsBody = (await promptsRes.json()) as JsonRpcReply;
    expect(promptsBody.result).toMatchObject({
      resultType: 'complete',
      ttlMs: 60_000,
      cacheScope: 'public',
    });
    const prompts = promptsBody.result?.prompts as Array<{ name: string }>;
    expect(prompts.length).toBeGreaterThan(0);
    const v1Prompt = prompts.find((prompt) => prompt.name.endsWith('.v1'));
    expect(v1Prompt).toBeDefined();

    const promptGetRes = await postRpc(worker, validBearer, 'prompts/get', {
      name: v1Prompt!.name,
      arguments: { query: 'Protocol 2026' },
    });
    expect(promptGetRes.status).toBe(200);
    expect(promptGetRes.headers.get('mcp-session-id')).toBeNull();
    const promptGetBody = (await promptGetRes.json()) as JsonRpcReply;
    expect(promptGetBody.error).toBeUndefined();
    expect(promptGetBody.result).toMatchObject({
      resultType: 'complete',
      messages: expect.any(Array),
    });
  });

  it('enforces matching MCP-Protocol-Version, Mcp-Method, and Mcp-Name headers with HTTP 400 / -32020', async () => {
    const worker = await startWorker();
    const endpoint = new URL('/mcp', await worker.ready);
    const authHeaders = {
      Authorization: `Bearer ${validBearer}`,
      'Content-Type': 'application/json',
    };

    // Missing MCP-Protocol-Version
    const missingVersion = await fetch(endpoint, {
      method: 'POST',
      headers: { ...authHeaders, 'Mcp-Method': 'tools/list' },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        method: 'tools/list',
        params: { _meta: modernMeta() },
      }),
    });
    expect(missingVersion.status).toBe(400);
    expect((await missingVersion.json()) as JsonRpcReply).toMatchObject({
      error: { code: -32020 },
    });

    // Mismatched MCP-Protocol-Version
    const mismatchedVersion = await fetch(endpoint, {
      method: 'POST',
      headers: {
        ...authHeaders,
        'MCP-Protocol-Version': '2025-11-25',
        'Mcp-Method': 'tools/list',
      },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 2,
        method: 'tools/list',
        params: { _meta: modernMeta() },
      }),
    });
    expect(mismatchedVersion.status).toBe(400);
    expect((await mismatchedVersion.json()) as JsonRpcReply).toMatchObject({
      error: { code: -32020 },
    });

    // Missing Mcp-Method
    const missingMethod = await fetch(endpoint, {
      method: 'POST',
      headers: {
        ...authHeaders,
        'MCP-Protocol-Version': MODERN_PROTOCOL_VERSION,
      },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 3,
        method: 'tools/list',
        params: { _meta: modernMeta() },
      }),
    });
    expect(missingMethod.status).toBe(400);
    expect((await missingMethod.json()) as JsonRpcReply).toMatchObject({
      error: { code: -32020 },
    });

    // Mismatched Mcp-Method
    const mismatchedMethod = await fetch(endpoint, {
      method: 'POST',
      headers: {
        ...authHeaders,
        'MCP-Protocol-Version': MODERN_PROTOCOL_VERSION,
        'Mcp-Method': 'prompts/list',
      },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 4,
        method: 'tools/list',
        params: { _meta: modernMeta() },
      }),
    });
    expect(mismatchedMethod.status).toBe(400);
    expect((await mismatchedMethod.json()) as JsonRpcReply).toMatchObject({
      error: { code: -32020 },
    });

    // Missing and mismatched Mcp-Name across tools/call, resources/read, prompts/get
    const namedCases = [
      {
        method: 'tools/call',
        params: { name: 'records_get_details', arguments: {} },
      },
      {
        method: 'resources/read',
        params: { uri: `attio://companies/${company.id.record_id}` },
      },
      {
        method: 'prompts/get',
        params: { name: 'company_research' },
      },
    ] as const;

    for (const { method, params } of namedCases) {
      const missingName = await fetch(endpoint, {
        method: 'POST',
        headers: {
          ...authHeaders,
          'MCP-Protocol-Version': MODERN_PROTOCOL_VERSION,
          'Mcp-Method': method,
        },
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: 5,
          method,
          params: { _meta: modernMeta(), ...params },
        }),
      });
      expect(missingName.status).toBe(400);
      expect((await missingName.json()) as JsonRpcReply).toMatchObject({
        error: { code: -32020 },
      });

      const mismatchedName = await fetch(endpoint, {
        method: 'POST',
        headers: {
          ...authHeaders,
          'MCP-Protocol-Version': MODERN_PROTOCOL_VERSION,
          'Mcp-Method': method,
          'Mcp-Name': 'wrong-target',
        },
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: 6,
          method,
          params: { _meta: modernMeta(), ...params },
        }),
      });
      expect(mismatchedName.status).toBe(400);
      expect((await mismatchedName.json()) as JsonRpcReply).toMatchObject({
        error: { code: -32020 },
      });
    }
  });

  it('rejects malformed modern metadata without downgrading into legacy handling', async () => {
    const worker = await startWorker();
    const endpoint = new URL('/mcp', await worker.ready);
    const authHeaders = {
      Authorization: `Bearer ${validBearer}`,
      'Content-Type': 'application/json',
      Accept: 'application/json, text/event-stream',
    };

    // Unsupported future protocol version in modern envelope -> -32022
    const unsupportedFuture = await fetch(endpoint, {
      method: 'POST',
      headers: {
        ...authHeaders,
        'MCP-Protocol-Version': '2099-01-01',
        'Mcp-Method': 'tools/list',
      },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        method: 'tools/list',
        params: {
          _meta: {
            [PROTOCOL_VERSION_META_KEY]: '2099-01-01',
            [CLIENT_CAPABILITIES_META_KEY]: {},
          },
        },
      }),
    });
    expect(unsupportedFuture.status).toBe(400);
    expect((await unsupportedFuture.json()) as JsonRpcReply).toMatchObject({
      error: {
        code: -32022,
        data: {
          requested: '2099-01-01',
          supported: [MODERN_PROTOCOL_VERSION],
        },
      },
    });

    // Legacy version claimed inside modern envelope -> -32022, never downgrades
    const legacyInEnvelope = await fetch(endpoint, {
      method: 'POST',
      headers: {
        ...authHeaders,
        'MCP-Protocol-Version': '2025-11-25',
        'Mcp-Method': 'tools/list',
      },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 2,
        method: 'tools/list',
        params: {
          _meta: {
            [PROTOCOL_VERSION_META_KEY]: '2025-11-25',
            [CLIENT_CAPABILITIES_META_KEY]: {},
          },
        },
      }),
    });
    expect(legacyInEnvelope.status).toBe(400);
    expect((await legacyInEnvelope.json()) as JsonRpcReply).toMatchObject({
      error: { code: -32022 },
    });

    // Malformed modern _meta (missing clientCapabilities) -> -32602, never downgrades
    const malformedMeta = await fetch(endpoint, {
      method: 'POST',
      headers: {
        ...authHeaders,
        'MCP-Protocol-Version': MODERN_PROTOCOL_VERSION,
        'Mcp-Method': 'tools/list',
      },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 3,
        method: 'tools/list',
        params: {
          _meta: {
            [PROTOCOL_VERSION_META_KEY]: MODERN_PROTOCOL_VERSION,
          },
        },
      }),
    });
    expect(malformedMeta.status).toBe(400);
    expect((await malformedMeta.json()) as JsonRpcReply).toMatchObject({
      error: { code: -32602 },
    });

    // Modern protocol header without modern envelope -> -32602, never downgrades
    const headerWithoutEnvelope = await fetch(endpoint, {
      method: 'POST',
      headers: {
        ...authHeaders,
        'MCP-Protocol-Version': MODERN_PROTOCOL_VERSION,
        'Mcp-Method': 'tools/list',
      },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 4,
        method: 'tools/list',
        params: {},
      }),
    });
    expect(headerWithoutEnvelope.status).toBe(400);
    expect((await headerWithoutEnvelope.json()) as JsonRpcReply).toMatchObject({
      error: { code: -32602 },
    });
  });

  it('retains stateless legacy handshake parity and rejects standalone GET/DELETE streams', async () => {
    const worker = await startWorker();
    const endpoint = new URL('/mcp', await worker.ready);

    // Legacy initialize
    const initRes = await postLegacyRpc(worker, validBearer, 'initialize', {
      protocolVersion: '2025-11-25',
      capabilities: {},
      clientInfo: { name: 'legacy-http-client', version: '1.0.0' },
    });
    expect(initRes.status).toBe(200);
    expect(initRes.headers.get('mcp-session-id')).toBeNull();
    const initBody = await parseRpcResponse<JsonRpcReply>(initRes);
    expect(initBody.error).toBeUndefined();
    expect(initBody.result).toMatchObject({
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
    expect(initBody.result).not.toHaveProperty('resultType');

    // Legacy tools/list matches modern tools/list from the same factory
    const [modernToolsRes, legacyToolsRes] = await Promise.all([
      postRpc(worker, validBearer, 'tools/list'),
      postLegacyRpc(worker, validBearer, 'tools/list'),
    ]);
    const modernTools = (await modernToolsRes.json()) as JsonRpcReply;
    const legacyTools = await parseRpcResponse<JsonRpcReply>(legacyToolsRes);
    expect(
      (legacyTools.result?.tools as Array<{ name: string }>).map((t) => t.name)
    ).toEqual(
      (modernTools.result?.tools as Array<{ name: string }>).map((t) => t.name)
    );
    expect(legacyTools.result).not.toHaveProperty('resultType');

    // Legacy tools/call returns identical structuredContent
    const legacyCallRes = await postLegacyRpc(
      worker,
      validBearer,
      'tools/call',
      {
        name: 'records_get_details',
        arguments: {
          resource_type: 'companies',
          record_id: company.id.record_id,
        },
      }
    );
    expect(legacyCallRes.status).toBe(200);
    const legacyCall = await parseRpcResponse<JsonRpcReply>(legacyCallRes);
    expect(legacyCall.result).toMatchObject({
      isError: false,
      structuredContent: {
        data: { id: company.id },
      },
    });

    // No standalone GET stream or Last-Event-ID resumability, and stateless DELETE rejected
    const getStream = await fetch(endpoint, {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${validBearer}`,
        Accept: 'text/event-stream',
        'Last-Event-ID': 'evt-1',
      },
    });
    expect(getStream.status).toBe(405);

    const deleteSession = await fetch(endpoint, {
      method: 'DELETE',
      headers: {
        Authorization: `Bearer ${validBearer}`,
      },
    });
    expect(deleteSession.status).toBe(405);
  });

  it('validates exact Origin at the outer boundary including OPTIONS preflight while allowing originless clients', async () => {
    upstreamRequests = [];
    const worker = await startWorker({
      allowedOrigins: 'https://allowed.example, https://claude.ai',
    });
    const endpoint = new URL('/mcp', await worker.ready);

    // Invalid present Origins return 403 before dispatch on both OPTIONS and POST
    for (const badOrigin of [
      'https://evil.example',
      'http://allowed.example',
      'https://allowed.example:8443',
      'https://allowed.example/path',
      'null',
    ]) {
      const preflight = await fetch(endpoint, {
        method: 'OPTIONS',
        headers: { Origin: badOrigin },
      });
      expect(preflight.status).toBe(403);
      expect(preflight.headers.get('access-control-allow-origin')).toBeNull();

      const post = await postRpc(
        worker,
        validBearer,
        'tools/call',
        {
          name: 'records_get_details',
          arguments: {
            resource_type: 'companies',
            record_id: company.id.record_id,
          },
        },
        { Origin: badOrigin }
      );
      expect(post.status).toBe(403);
      expect(post.headers.get('access-control-allow-origin')).toBeNull();
    }
    expect(upstreamRequests).toHaveLength(0);

    // Configured exact origin passes OPTIONS preflight and POST
    const allowedPreflight = await fetch(endpoint, {
      method: 'OPTIONS',
      headers: { Origin: 'https://allowed.example' },
    });
    expect(allowedPreflight.status).toBe(204);
    expect(allowedPreflight.headers.get('access-control-allow-origin')).toBe(
      'https://allowed.example'
    );
    expect(
      allowedPreflight.headers.get('access-control-allow-headers')
    ).toContain('Mcp-Method');
    expect(
      allowedPreflight.headers.get('access-control-allow-headers')
    ).toContain('Mcp-Name');

    const allowedPost = await postRpc(
      worker,
      validBearer,
      'server/discover',
      {},
      { Origin: 'https://allowed.example' }
    );
    expect(allowedPost.status).toBe(200);
    expect(allowedPost.headers.get('access-control-allow-origin')).toBe(
      'https://allowed.example'
    );
    expect(allowedPost.headers.get('vary')).toContain('Origin');

    // Originless authorized client works and does not receive wildcard CORS
    const originlessPost = await postRpc(
      worker,
      validBearer,
      'server/discover'
    );
    expect(originlessPost.status).toBe(200);
    expect(
      originlessPost.headers.get('access-control-allow-origin')
    ).toBeNull();
    expect(originlessPost.headers.get('vary')).toContain('Origin');
  });

  it('requires valid OAuth bearer sessions independently of MCP transport statelessness', async () => {
    const worker = await startWorker();
    const endpoint = new URL('/mcp', await worker.ready);

    // Missing bearer
    const missingAuth = await fetch(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'MCP-Protocol-Version': MODERN_PROTOCOL_VERSION,
        'Mcp-Method': 'server/discover',
      },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        method: 'server/discover',
        params: { _meta: modernMeta() },
      }),
    });
    expect(missingAuth.status).toBe(401);
    expect(missingAuth.headers.get('www-authenticate')).toMatch(/^Bearer\b/);
    expect(missingAuth.headers.get('www-authenticate')).toContain(
      'resource_metadata='
    );

    // Unknown bearer
    const unknownAuth = await postRpc(
      worker,
      'unknown-session',
      'server/discover'
    );
    expect(unknownAuth.status).toBe(401);
    expect(unknownAuth.headers.get('www-authenticate')).toMatch(/^Bearer\b/);

    // Expired KV session bearer
    const expiredAuth = await postRpc(worker, expiredBearer, 'server/discover');
    expect(expiredAuth.status).toBe(401);
    expect(expiredAuth.headers.get('www-authenticate')).toMatch(/^Bearer\b/);
  });

  it('preserves uncertain writes without replay and denied tool modes over the real HTTP codec', async () => {
    deleteWrites = 0;
    const fullWorker = await startWorker({ mode: 'full' });

    const uncertainRes = await postRpc(fullWorker, validBearer, 'tools/call', {
      name: 'records_delete',
      arguments: {
        resource_type: 'companies',
        record_id: company.id.record_id,
      },
    });
    expect(uncertainRes.status).toBe(200);
    const uncertainBody = (await uncertainRes.json()) as {
      result?: CallToolResult & { resultType?: string };
    };
    expect(uncertainBody.result).toMatchObject({
      resultType: 'complete',
      isError: true,
      structuredContent: {
        error: { retryable: false },
      },
    });
    expect(JSON.stringify(uncertainBody.result?.structuredContent)).toMatch(
      /read back/i
    );
    expect(deleteWrites).toBe(1);

    upstreamRequests = [];
    const searchOnlyWorker = await startWorker({ mode: 'search' });
    const deniedRes = await postRpc(
      searchOnlyWorker,
      validBearer,
      'tools/call',
      {
        name: 'records_delete',
        arguments: {
          resource_type: 'companies',
          record_id: company.id.record_id,
        },
      }
    );
    expect(deniedRes.status).toBe(200);
    const deniedBody = (await deniedRes.json()) as {
      result?: CallToolResult & { resultType?: string };
    };
    expect(deniedBody.result).toMatchObject({
      resultType: 'complete',
      isError: true,
      structuredContent: {
        error: { code: 'PERMISSION_DENIED', retryable: false },
      },
    });
    expect(upstreamRequests).toHaveLength(0);
  });
});
