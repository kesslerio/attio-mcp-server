/**
 * Static resource discovery and catalog tests (Issue #1320 / U11).
 *
 * Verifies:
 * - Discovery (`resources/list`, `resources/templates/list`) and static catalog
 *   reads (`attio://catalog/capabilities`) work with Attio unavailable and make
 *   zero CRM calls.
 * - Output contains no workspace data or fixture secrets.
 * - Full and search-only modes match their permitted descriptors.
 * - Catalog and template lists are complete, deterministic, and reject cursors.
 * - Legacy CRM URI reads retain authorized behavior and deny wrong-principal
 *   requests, and private CRM reads never become shared-cache public data.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  createServer as createHttpServer,
  type Server as HttpServer,
} from 'node:http';
import type { AddressInfo } from 'node:net';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { ErrorCode } from '@modelcontextprotocol/sdk/types.js';
import { createServer, SERVER_CACHE_HINTS } from '@/server/createServer.js';
import { clearAllCaches } from '@/api/client-cache.js';
import * as attioClient from '@/api/attio-client.js';
import {
  getCapabilityManifest,
  getResourceTemplatesPayload,
  getStaticResourceCatalog,
  getStaticResourcesPayload,
  getToolsListPayload,
} from '@/utils/mcp-discovery.js';
import {
  STATIC_CAPABILITIES_RESOURCE_URI,
  isStaticCatalogUri,
  parseResourceTarget,
} from '@/utils/uri-parser.js';
import { ResourceType } from '@/types/attio.js';
import { CompanyMockFactory } from '@test/utils/mock-factories/CompanyMockFactory.js';

vi.hoisted(() => vi.resetModules());
vi.unmock('@/objects/companies/index.js');
vi.unmock('@/objects/people/index.js');

const ORIGINAL_MODE = process.env.ATTIO_MCP_TOOL_MODE;

const FIXTURE_API_KEY = 'attio_fixture_key_static_catalog_98a7b6';
const FIXTURE_ACCESS_TOKEN = 'attio_fixture_token_static_catalog_45c3d2';
const FIXTURE_WORKSPACE_ID = 'ws_fixture_secret_workspace_112233';

describe('static resource discovery and catalog', () => {
  let activeClients: Client[];
  let activeServers: ReturnType<typeof createServer>[];

  async function connectServer(
    context: Parameters<typeof createServer>[0] = {}
  ) {
    const mcpServer = createServer(context);
    const mcpClient = new Client({
      name: 'resource-catalog-client',
      version: '1.0.0',
    });
    const [clientTransport, serverTransport] =
      InMemoryTransport.createLinkedPair();
    await mcpServer.connect(serverTransport);
    await mcpClient.connect(clientTransport);
    activeServers.push(mcpServer);
    activeClients.push(mcpClient);
    return { client: mcpClient, server: mcpServer };
  }

  beforeEach(() => {
    clearAllCaches();
    activeClients = [];
    activeServers = [];
    delete process.env.ATTIO_MCP_TOOL_MODE;
  });

  afterEach(async () => {
    for (const mcpClient of activeClients) await mcpClient.close();
    for (const mcpServer of activeServers) await mcpServer.close();
    clearAllCaches();
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
    if (ORIGINAL_MODE === undefined) {
      delete process.env.ATTIO_MCP_TOOL_MODE;
    } else {
      process.env.ATTIO_MCP_TOOL_MODE = ORIGINAL_MODE;
    }
  });

  it('works with Attio completely unavailable and makes zero CRM calls', async () => {
    vi.stubEnv('ATTIO_API_KEY', '');
    vi.stubEnv('ATTIO_ACCESS_TOKEN', '');
    vi.stubEnv('ATTIO_BASE_URL', 'http://127.0.0.1:1/unreachable');
    const fetchSpy = vi
      .fn()
      .mockRejectedValue(new Error('Network must not be called'));
    vi.stubGlobal('fetch', fetchSpy);

    const createClientSpy = vi.spyOn(attioClient, 'createAttioClient');
    const getClientSpy = vi.spyOn(attioClient, 'getAttioClient');

    const { client } = await connectServer({
      getApiKey: () => {
        throw new Error('Credentials unavailable');
      },
    });

    const resourcesResult = await client.listResources();
    expect(resourcesResult.resources).toEqual([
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
    expect(resourcesResult).not.toHaveProperty('nextCursor');

    const templatesResult = await client.listResourceTemplates();
    expect(templatesResult.resourceTemplates.map((t) => t.uriTemplate)).toEqual(
      ['attio://companies/{id}', 'attio://people/{id}', 'attio://lists/{id}']
    );
    expect(templatesResult).not.toHaveProperty('nextCursor');

    const readResult = await client.readResource({
      uri: STATIC_CAPABILITIES_RESOURCE_URI,
    });
    expect(readResult.contents).toHaveLength(1);
    expect(readResult.contents[0]).toMatchObject({
      uri: STATIC_CAPABILITIES_RESOURCE_URI,
      mimeType: 'application/json',
    });

    const catalog = JSON.parse(readResult.contents[0].text as string);
    expect(catalog.uri).toBe(STATIC_CAPABILITIES_RESOURCE_URI);
    expect(catalog.mode).toBe('full');
    expect(catalog.browsing).toMatchObject({
      discoveryMode: 'static',
      templatesGuaranteeExistenceOrAccess: false,
    });
    expect(catalog.authorization).toMatchObject({
      enforcedAt: 'call-time',
      publishesCredentialGrants: false,
    });

    expect(createClientSpy).not.toHaveBeenCalled();
    expect(getClientSpy).not.toHaveBeenCalled();
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('contains no workspace data or fixture secrets in discovery or static catalog output', async () => {
    vi.stubEnv('ATTIO_API_KEY', FIXTURE_API_KEY);
    vi.stubEnv('ATTIO_ACCESS_TOKEN', FIXTURE_ACCESS_TOKEN);
    vi.stubEnv('ATTIO_WORKSPACE_ID', FIXTURE_WORKSPACE_ID);

    const { client } = await connectServer({
      getApiKey: () => FIXTURE_API_KEY,
      getWorkspaceId: () => FIXTURE_WORKSPACE_ID,
    });

    const outputs = [
      JSON.stringify(await client.listResources()),
      JSON.stringify(await client.listResourceTemplates()),
      JSON.stringify(
        await client.readResource({ uri: STATIC_CAPABILITIES_RESOURCE_URI })
      ),
    ].join('\n');

    for (const secret of [
      FIXTURE_API_KEY,
      FIXTURE_ACCESS_TOKEN,
      FIXTURE_WORKSPACE_ID,
    ]) {
      expect(outputs).not.toContain(secret);
    }
    expect(outputs).not.toContain('https://api.attio.com');
  });

  it.each([
    ['full', 'full', true],
    ['search', 'search-only', false],
  ] as const)(
    'matches permitted descriptors in %s mode (manifest mode=%s)',
    async (envMode, expectedMode, expectsCapabilitiesTool) => {
      process.env.ATTIO_MCP_TOOL_MODE = envMode;
      const { client } = await connectServer({});

      const readResult = await client.readResource({
        uri: STATIC_CAPABILITIES_RESOURCE_URI,
      });
      const catalog = JSON.parse(readResult.contents[0].text as string);
      const manifest = getCapabilityManifest();
      const toolsList = getToolsListPayload().tools;

      expect(catalog.mode).toBe(expectedMode);
      expect(catalog.toolCount).toBe(toolsList.length);
      expect(catalog.tools.map((t: { name: string }) => t.name)).toEqual(
        toolsList.map((t) => t.name)
      );
      expect(catalog.tools).toEqual(manifest.tools);
      expect(
        catalog.tools.some(
          (t: { name: string }) => t.name === 'capabilities_get'
        )
      ).toBe(expectsCapabilitiesTool);
      expect(catalog.resourceTemplates).toEqual(
        getResourceTemplatesPayload().resourceTemplates
      );
    }
  );

  it('produces complete, deterministic catalog and template lists and rejects cursors', async () => {
    const { client } = await connectServer({});

    const list1 = await client.listResources();
    const list2 = await client.listResources();
    expect(list1).toEqual(list2);
    expect(list1).toEqual(getStaticResourcesPayload());

    const templates1 = await client.listResourceTemplates();
    const templates2 = await client.listResourceTemplates();
    expect(templates1).toEqual(templates2);
    expect(templates1).toEqual(getResourceTemplatesPayload());

    const read1 = await client.readResource({
      uri: STATIC_CAPABILITIES_RESOURCE_URI,
    });
    const read2 = await client.readResource({
      uri: STATIC_CAPABILITIES_RESOURCE_URI,
    });
    expect(read1).toEqual(read2);
    expect(JSON.parse(read1.contents[0].text as string)).toEqual(
      getStaticResourceCatalog()
    );

    for (const cursor of ['', 'opaque-cursor']) {
      await expect(client.listResources({ cursor })).rejects.toMatchObject({
        code: ErrorCode.InvalidParams,
      });
      await expect(
        client.listResourceTemplates({ cursor })
      ).rejects.toMatchObject({
        code: ErrorCode.InvalidParams,
      });
    }
  });

  it('parses static catalog and CRM URIs cleanly while rejecting malformed variants', () => {
    expect(isStaticCatalogUri(STATIC_CAPABILITIES_RESOURCE_URI)).toBe(true);
    expect(isStaticCatalogUri('attio://companies/123')).toBe(false);
    expect(parseResourceTarget(STATIC_CAPABILITIES_RESOURCE_URI)).toEqual({
      kind: 'static',
      uri: STATIC_CAPABILITIES_RESOURCE_URI,
    });
    expect(parseResourceTarget('attio://companies/rec-1')).toEqual({
      kind: 'crm',
      resourceType: ResourceType.COMPANIES,
      id: 'rec-1',
    });
    for (const invalid of [
      'attio://catalog/unknown',
      'attio://catalog/capabilities?query=1',
      'attio://catalog/capabilities#frag',
      'attio://catalog/..',
    ]) {
      expect(() => parseResourceTarget(invalid)).toThrow();
    }
  });

  it('publishes public cache hints for static discovery while keeping CRM reads private', () => {
    expect(SERVER_CACHE_HINTS['resources/list']).toEqual({
      ttlMs: 60_000,
      cacheScope: 'public',
    });
    expect(SERVER_CACHE_HINTS['resources/templates/list']).toEqual({
      ttlMs: 60_000,
      cacheScope: 'public',
    });
    expect(SERVER_CACHE_HINTS['resources/read']).toEqual({
      ttlMs: 0,
      cacheScope: 'private',
    });
  });

  it('retains authorized direct CRM URI reads and denies wrong-principal requests', async () => {
    const company = CompanyMockFactory.create({ name: 'Authorized Corp' });
    const authorizedKey = 'authorized-key-catalog-test';
    const wrongPrincipalKey = 'wrong-principal-key-catalog-test';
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

    let upstream: HttpServer | undefined;
    try {
      upstream = createHttpServer((req, res) => {
        res.setHeader('Content-Type', 'application/json');
        if (req.headers.authorization !== `Bearer ${authorizedKey}`) {
          res.writeHead(403);
          res.end(JSON.stringify({ message: 'private-upstream-detail' }));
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
        res.writeHead(404);
        res.end(JSON.stringify({ message: 'private-upstream-detail' }));
      });
      await new Promise<void>((resolve) =>
        upstream!.listen(0, '127.0.0.1', resolve)
      );
      const port = (upstream.address() as AddressInfo).port;
      vi.stubEnv('ATTIO_BASE_URL', `http://127.0.0.1:${port}/v2`);

      const authorized = await connectServer({
        getApiKey: () => authorizedKey,
      });
      const wrongPrincipal = await connectServer({
        getApiKey: () => wrongPrincipalKey,
      });

      const uri = `attio://companies/${company.id.record_id}`;
      const ok = await authorized.client.readResource({ uri });
      expect(JSON.parse(ok.contents[0].text as string)).toMatchObject({
        id: { record_id: company.id.record_id },
      });

      await expect(
        wrongPrincipal.client.readResource({ uri })
      ).rejects.toMatchObject({ code: ErrorCode.InternalError });

      // Wrong principal can still read static discovery with zero CRM access needed.
      const staticRead = await wrongPrincipal.client.readResource({
        uri: STATIC_CAPABILITIES_RESOURCE_URI,
      });
      expect(staticRead.contents[0].uri).toBe(STATIC_CAPABILITIES_RESOURCE_URI);
    } finally {
      if (upstream) {
        upstream.closeAllConnections();
        await new Promise<void>((resolve) => upstream!.close(() => resolve()));
      }
    }
  });
});
