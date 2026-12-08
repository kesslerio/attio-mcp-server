import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  createServer as createHttpServer,
  type Server as HttpServer,
} from 'node:http';
import type { AddressInfo } from 'node:net';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { ProtocolError, Server } from '@modelcontextprotocol/server';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { ErrorCode, McpError } from '@modelcontextprotocol/sdk/types.js';
import { registerResourceHandlers } from '@/handlers/resources.js';
import { createServer, type ServerContext } from '@/server/createServer.js';
import { clearAllCaches } from '@/api/client-cache.js';
import { getLazyAttioClient } from '@/api/lazy-client.js';
import * as attioClient from '@/api/attio-client.js';
import { DEFAULT_RETRY_CONFIG } from '@/api/operations/retry.js';
import { resourceFailure } from '@/handlers/resource-errors.js';
import { STATIC_CAPABILITIES_RESOURCE_URI } from '@/utils/uri-parser.js';
import { CompanyMockFactory } from '@test/utils/mock-factories/CompanyMockFactory.js';
import { PersonMockFactory } from '@test/utils/mock-factories/PersonMockFactory.js';
import { ListMockFactory } from '@test/utils/mock-factories/ListMockFactory.js';

// Keep the SDK, resource handlers, domain operations and response decoders real.
// The shared test setup supplies the HTTP client; no live CRM calls occur.
vi.hoisted(() => vi.resetModules());
vi.unmock('@/objects/companies/index.js');
vi.unmock('@/objects/people/index.js');

describe('resource protocol boundary', () => {
  let client: Client;
  let server: Server;
  let wire: unknown[];
  const company = CompanyMockFactory.create();
  const person = PersonMockFactory.create();
  const list = ListMockFactory.create();
  const retryDelay = DEFAULT_RETRY_CONFIG.initialDelay;

  beforeEach(async () => {
    const api = getLazyAttioClient();
    vi.spyOn(attioClient, 'createAttioClient').mockReturnValue(api);
    DEFAULT_RETRY_CONFIG.initialDelay = 0;
    server = new Server(
      { name: 'resource-test', version: '1' },
      { capabilities: { resources: {} } }
    );
    registerResourceHandlers(server);
    client = new Client({ name: 'resource-client', version: '1' });
    const [clientTransport, serverTransport] =
      InMemoryTransport.createLinkedPair();
    wire = [];
    for (const transport of [clientTransport, serverTransport]) {
      const send = transport.send.bind(transport);
      vi.spyOn(transport, 'send').mockImplementation((message, options) => {
        const serialized = JSON.parse(JSON.stringify(message));
        if (transport === serverTransport) wire.push(serialized);
        return send(serialized, options);
      });
    }
    await server.connect(serverTransport);
    await client.connect(clientTransport);
  });

  afterEach(async () => {
    await client.close();
    await server.close();
    vi.restoreAllMocks();
    DEFAULT_RETRY_CONFIG.initialDelay = retryDelay;
  });

  function emptyCatalog() {
    const api = getLazyAttioClient();
    vi.spyOn(api, 'post').mockResolvedValue({ data: { data: [] } });
    vi.spyOn(api, 'get').mockResolvedValue({ data: { data: [] } });
    return api;
  }

  async function protocolFailure(operation: Promise<unknown>, code: number) {
    await expect(operation).rejects.toMatchObject({ code });
    const response = wire.at(-1) as Record<string, unknown>;
    expect(response).toHaveProperty('error');
    expect(response).not.toHaveProperty('result');
    const serialized = JSON.stringify(response);
    expect(serialized).not.toContain('private-upstream-detail');
    expect(serialized).not.toContain('isError');
    expect(serialized).not.toContain('secret-token');
  }

  it.each([
    ['companies', company.id.record_id, company],
    ['people', person.id.record_id, person],
    ['lists', list.id.list_id, list],
  ])(
    'preserves authorized %s resource URIs and JSON contents',
    async (type, id, record) => {
      vi.spyOn(getLazyAttioClient(), 'get').mockResolvedValue({
        data: { data: record },
      });
      const uri = `attio://${type}/${id}`;
      const result = await client.readResource({ uri });
      expect(result.contents).toHaveLength(1);
      expect(result.contents[0]).toMatchObject({
        uri,
        mimeType: 'application/json',
      });
      expect(JSON.parse(result.contents[0].text as string)).toMatchObject({
        id: { [type === 'lists' ? 'list_id' : 'record_id']: id },
      });
    }
  );

  it.each([
    'invalid-private-upstream-detail',
    'attio://unknown/id',
    'attio://catalog/unknown',
    'attio://catalog/capabilities?secret-token',
    'attio://catalog/capabilities#secret-token',
    'attio://catalog/..',
    'attio://people/',
    'attio://people/../companies/id',
    'attio://people/id?secret-token',
    'attio://people/id#secret-token',
    'attio://people/%2e%2e',
    'attio://people/..',
    'attio://notes/id',
  ])(
    'rejects malformed or unsupported URI %s before upstream work',
    async (uri) => {
      const api = emptyCatalog();
      await protocolFailure(
        client.readResource({ uri }),
        ErrorCode.InvalidParams
      );
      expect(api.get).not.toHaveBeenCalled();
      expect(api.post).not.toHaveBeenCalled();
    }
  );

  it.each(['companies', 'people', 'lists'])(
    'maps missing %s to the maintained SDK resource protocol error',
    async (type) => {
      vi.spyOn(getLazyAttioClient(), 'get').mockRejectedValue({
        response: { status: 404, data: { message: 'private-upstream-detail' } },
      });
      await protocolFailure(
        client.readResource({ uri: `attio://${type}/${company.id.record_id}` }),
        ErrorCode.InvalidParams
      );
    }
  );

  it.each(['companies', 'people', 'lists'])(
    'sanitizes denied %s reads',
    async (type) => {
      vi.spyOn(getLazyAttioClient(), 'get').mockRejectedValue({
        response: { status: 403, data: { message: 'private-upstream-detail' } },
      });
      await protocolFailure(
        client.readResource({ uri: `attio://${type}/${company.id.record_id}` }),
        ErrorCode.InternalError
      );
    }
  );

  it('lists only the deterministic static catalog resource without calling Attio', async () => {
    const api = emptyCatalog();
    const result = await client.listResources();
    expect(result.resources).toEqual([
      expect.objectContaining({
        uri: STATIC_CAPABILITIES_RESOURCE_URI,
        name: 'capabilities',
        mimeType: 'application/json',
      }),
      expect.objectContaining({
        uri: 'ui://attio-mcp/briefing.html',
        mimeType: 'text/html;profile=mcp-app',
      }),
      expect.objectContaining({
        uri: 'ui://attio-mcp/merge-diff.html',
        mimeType: 'text/html;profile=mcp-app',
      }),
      expect.objectContaining({
        uri: 'ui://attio-mcp/report.html',
        mimeType: 'text/html;profile=mcp-app',
      }),
    ]);
    expect(result).not.toHaveProperty('nextCursor');
    expect(api.get).not.toHaveBeenCalled();
    expect(api.post).not.toHaveBeenCalled();
  });

  it('reads the static capabilities catalog without calling Attio even during an upstream outage', async () => {
    const api = emptyCatalog();
    const outage = {
      response: { status: 503, data: { message: 'private-upstream-detail' } },
    };
    vi.mocked(api.get).mockRejectedValue(outage);
    vi.mocked(api.post).mockRejectedValue(outage);

    const result = await client.readResource({
      uri: STATIC_CAPABILITIES_RESOURCE_URI,
    });
    expect(result.contents).toHaveLength(1);
    expect(result.contents[0]).toMatchObject({
      uri: STATIC_CAPABILITIES_RESOURCE_URI,
      mimeType: 'application/json',
    });
    expect(api.get).not.toHaveBeenCalled();
    expect(api.post).not.toHaveBeenCalled();
  });

  it.each(['companies', 'people', 'lists'])(
    'returns sanitized protocol errors for a %s read outage',
    async (type) => {
      vi.spyOn(getLazyAttioClient(), 'get').mockRejectedValue({
        response: { status: 503, data: { message: 'private-upstream-detail' } },
      });
      await protocolFailure(
        client.readResource({ uri: `attio://${type}/${company.id.record_id}` }),
        ErrorCode.InternalError
      );
    }
  );

  it.each(['', 'unsupported-cursor'])(
    'rejects unsupported cursor %j on resources/list and resources/templates/list before upstream work',
    async (cursor) => {
      const api = emptyCatalog();
      await protocolFailure(
        client.listResources({ cursor }),
        ErrorCode.InvalidParams
      );
      await protocolFailure(
        client.listResourceTemplates({ cursor }),
        ErrorCode.InvalidParams
      );
      expect(api.get).not.toHaveBeenCalled();
      expect(api.post).not.toHaveBeenCalled();
    }
  );

  it('sanitizes upstream protocol-shaped exceptions too', async () => {
    vi.spyOn(getLazyAttioClient(), 'get').mockRejectedValue(
      new McpError(ErrorCode.InvalidParams, 'private-upstream-detail', {
        token: 'secret-token',
      })
    );
    await protocolFailure(
      client.readResource({ uri: `attio://lists/${list.id.list_id}` }),
      ErrorCode.InternalError
    );
  });

  it('retains the internal cause without serializing it into protocol data', () => {
    const cause = new Error('private-upstream-detail');
    const error = resourceFailure(cause, 'read');
    expect(error).toBeInstanceOf(ProtocolError);
    expect(error.cause).toBe(cause);
    expect(error.data).toBeUndefined();
    expect(JSON.stringify(error)).not.toContain('private-upstream-detail');
  });
});

describe('resource credential boundary', () => {
  const hostFallbackApiKey = 'host-fallback-secret-key-12345';
  const hostFallbackAccessToken = 'host-fallback-oauth-token-12345';
  const authorizedTenantKey = 'authorized-tenant-key-12345';
  const deniedCauseSecret = 'secret-credential-cause-detail';
  const company = CompanyMockFactory.create();
  const person = PersonMockFactory.create();
  const list = ListMockFactory.create();

  let upstream: HttpServer;
  let upstreamRequests: Array<{
    method: string;
    url: string;
    authorization: string | undefined;
  }>;
  let activeClients: Client[];
  let activeServers: ReturnType<typeof createServer>[];

  async function connectServer(context: ServerContext) {
    const mcpServer = createServer(context);
    const mcpClient = new Client({
      name: 'resource-credential-client',
      version: '1',
    });
    const [clientTransport, serverTransport] =
      InMemoryTransport.createLinkedPair();
    const wire: unknown[] = [];
    for (const transport of [clientTransport, serverTransport]) {
      const send = transport.send.bind(transport);
      vi.spyOn(transport, 'send').mockImplementation((message, options) => {
        const serialized = JSON.parse(JSON.stringify(message));
        if (transport === serverTransport) wire.push(serialized);
        return send(serialized, options);
      });
    }
    await mcpServer.connect(serverTransport);
    await mcpClient.connect(clientTransport);
    activeServers.push(mcpServer);
    activeClients.push(mcpClient);
    return { client: mcpClient, wire };
  }

  function assertSanitizedCredentialFailure(
    response: unknown,
    operation: 'list' | 'read'
  ) {
    const envelope = response as Record<string, unknown>;
    expect(envelope).toHaveProperty('error');
    expect(envelope).not.toHaveProperty('result');
    const errorPayload = envelope.error as Record<string, unknown>;
    expect(errorPayload.code).toBe(ErrorCode.InternalError);
    expect(errorPayload.message).toBe(
      operation === 'read'
        ? 'Unable to read resource; verify access and try again'
        : 'Unable to list resources; verify access and try again'
    );
    expect(errorPayload.data).toBeUndefined();
    const serialized = JSON.stringify(envelope);
    expect(serialized).not.toContain('isError');
    expect(serialized).not.toContain(hostFallbackApiKey);
    expect(serialized).not.toContain(hostFallbackAccessToken);
    expect(serialized).not.toContain(authorizedTenantKey);
    expect(serialized).not.toContain(deniedCauseSecret);
    expect(serialized).not.toContain('UNAUTHENTICATED');
    expect(serialized).not.toContain('context configuration');
    expect(serialized).not.toContain('private-upstream-detail');
  }

  const deniedContexts: Array<[string, ServerContext]> = [
    ['missing getter result', { getApiKey: () => undefined }],
    ['whitespace-only getter result', { getApiKey: () => '   ' }],
    [
      'throwing getter',
      {
        getApiKey: () => {
          throw new Error(`credential lookup failed: ${deniedCauseSecret}`);
        },
      },
    ],
    ['empty request context', {}],
  ];

  beforeEach(async () => {
    clearAllCaches();
    upstreamRequests = [];
    activeClients = [];
    activeServers = [];

    const actualAttioClient = await vi.importActual<
      typeof import('@/api/attio-client.js')
    >('@/api/attio-client.js');
    vi.spyOn(attioClient, 'createAttioClient').mockImplementation(
      actualAttioClient.createAttioClient
    );

    vi.stubEnv('NODE_ENV', 'production');
    vi.stubEnv('USE_MOCK_DATA', 'false');
    vi.stubEnv('OFFLINE_MODE', 'false');
    vi.stubEnv('E2E_MODE', 'false');
    vi.stubEnv('MCP_LOG_LEVEL', 'ERROR');
    vi.stubEnv('ATTIO_API_KEY', hostFallbackApiKey);
    vi.stubEnv('ATTIO_ACCESS_TOKEN', hostFallbackAccessToken);

    upstream = createHttpServer((req, res) => {
      upstreamRequests.push({
        method: req.method ?? '',
        url: req.url ?? '',
        authorization: req.headers.authorization,
      });
      res.setHeader('Content-Type', 'application/json');
      if (req.headers.authorization !== `Bearer ${authorizedTenantKey}`) {
        res.writeHead(403);
        res.end(JSON.stringify({ message: 'private-upstream-detail' }));
        return;
      }
      if (req.url?.includes('/objects/companies/records/query')) {
        res.end(JSON.stringify({ data: [company] }));
        return;
      }
      if (req.url?.includes('/objects/people/records/query')) {
        res.end(JSON.stringify({ data: [person] }));
        return;
      }
      if (req.url?.startsWith('/v2/lists?')) {
        res.end(JSON.stringify({ data: [list] }));
        return;
      }
      if (req.url?.includes('/objects/companies/records/')) {
        res.end(JSON.stringify({ data: company }));
        return;
      }
      if (req.url?.includes('/objects/people/records/')) {
        res.end(JSON.stringify({ data: person }));
        return;
      }
      if (req.url?.includes('/lists/')) {
        res.end(JSON.stringify({ data: list }));
        return;
      }
      res.writeHead(404);
      res.end(JSON.stringify({ message: 'private-upstream-detail' }));
    });
    await new Promise<void>((resolve) =>
      upstream.listen(0, '127.0.0.1', resolve)
    );
    const port = (upstream.address() as AddressInfo).port;
    vi.stubEnv('ATTIO_BASE_URL', `http://127.0.0.1:${port}/v2`);
  });

  afterEach(async () => {
    for (const mcpClient of activeClients) await mcpClient.close();
    for (const mcpServer of activeServers) await mcpServer.close();
    if (upstream) {
      upstream.closeAllConnections();
      await new Promise<void>((resolve) => upstream.close(() => resolve()));
    }
    clearAllCaches();
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
  });

  it.each(deniedContexts)(
    'serves static resources/list and static catalog read with zero upstream calls even when credentials are denied (%s)',
    async (_label, deniedContext) => {
      const denied = await connectServer(deniedContext);
      const listResult = await denied.client.listResources();
      expect(listResult.resources.map((r) => r.uri)).toEqual([
        STATIC_CAPABILITIES_RESOURCE_URI,
        'ui://attio-mcp/briefing.html',
        'ui://attio-mcp/merge-diff.html',
        'ui://attio-mcp/report.html',
      ]);

      const readResult = await denied.client.readResource({
        uri: STATIC_CAPABILITIES_RESOURCE_URI,
      });
      expect(readResult.contents[0].uri).toBe(STATIC_CAPABILITIES_RESOURCE_URI);
      expect(upstreamRequests).toHaveLength(0);
    }
  );

  it.each(
    deniedContexts.flatMap(([label, context]) => [
      [label, context, 'companies', company.id.record_id] as const,
      [label, context, 'people', person.id.record_id] as const,
      [label, context, 'lists', list.id.list_id] as const,
    ])
  )(
    'fails closed on resources/read (%s) for %s with zero upstream calls',
    async (_label, deniedContext, type, id) => {
      // Register denied server BEFORE an authorized server so the process-wide
      // global context holds the authorized tenant when the denied server runs.
      const denied = await connectServer(deniedContext);
      const authorized = await connectServer({
        getApiKey: () => authorizedTenantKey,
      });
      await authorized.client.readResource({
        uri: `attio://${type}/${id}`,
      });
      expect(upstreamRequests).toHaveLength(1);
      expect(upstreamRequests[0].authorization).toBe(
        `Bearer ${authorizedTenantKey}`
      );
      upstreamRequests.length = 0;

      await expect(
        denied.client.readResource({ uri: `attio://${type}/${id}` })
      ).rejects.toMatchObject({ code: ErrorCode.InternalError });
      assertSanitizedCredentialFailure(denied.wire.at(-1), 'read');
      expect(upstreamRequests).toHaveLength(0);
    }
  );

  it('keeps concurrent denied CRM resource reads isolated from an active authorized tenant', async () => {
    const authorized = await connectServer({
      getApiKey: () => authorizedTenantKey,
    });
    const denied = await connectServer({
      getApiKey: () => {
        throw new Error(`revoked: ${deniedCauseSecret}`);
      },
    });
    const deniedWireStart = denied.wire.length;

    const [allowedList, deniedList, allowedRead, deniedRead] =
      await Promise.allSettled([
        authorized.client.listResources(),
        denied.client.listResources(),
        authorized.client.readResource({
          uri: `attio://companies/${company.id.record_id}`,
        }),
        denied.client.readResource({
          uri: `attio://companies/${company.id.record_id}`,
        }),
      ]);

    expect(allowedList.status).toBe('fulfilled');
    expect(deniedList.status).toBe('fulfilled');
    expect(allowedRead.status).toBe('fulfilled');
    expect(deniedRead.status).toBe('rejected');
    const deniedResponses = denied.wire.slice(deniedWireStart);
    const readResponse = deniedResponses.find(
      (res) =>
        ((res as Record<string, unknown>).error as Record<string, unknown>)
          ?.message === 'Unable to read resource; verify access and try again'
    );
    expect(readResponse).toBeDefined();
    assertSanitizedCredentialFailure(readResponse, 'read');
    expect(upstreamRequests).toHaveLength(1);
    expect(upstreamRequests[0].authorization).toBe(
      `Bearer ${authorizedTenantKey}`
    );
  });
});
