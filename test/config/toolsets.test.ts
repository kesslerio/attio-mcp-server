/**
 * Tests for v3.0 composable MCP toolsets, ceiling enforcement, governance
 * intersection, and fail-closed tools/call dispatch (R3, R8–R15, AE1–AE3).
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { Server } from '@modelcontextprotocol/server';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import {
  NAMED_TOOLSETS,
  TOOLSET_TOOLS,
  ToolsetConfigError,
  parseToolsetList,
  resolveActiveToolsets,
  resolveWorkerRequestToolsets,
} from '@/config/toolsets.js';
import { isToolAllowed } from '@/config/tool-mode.js';
import {
  getCapabilityManifest,
  getToolsListPayload,
} from '@/utils/mcp-discovery.js';
import { registerToolHandlers } from '@/handlers/tools/index.js';
import { ALL_TOOL_NAMES, REMOVED_V2_TOOLS } from '@/constants/tool-names.js';

describe('v3.0 composable toolsets (src/config/toolsets.ts)', () => {
  beforeEach(() => {
    vi.unstubAllEnvs();
    delete process.env.MCP_TOOLSETS;
    delete process.env.MCP_ALLOWED_TOOLSETS;
    delete process.env.ATTIO_MCP_TOOL_MODE;
    delete process.env.MCP_READ_ONLY_MODE;
    delete process.env.MCP_DISABLE_DELETES;
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('partitions canonical tools cleanly across named toolsets with core as zero-config default (22-28 tools)', () => {
    const state = resolveActiveToolsets();
    expect(state.activeToolsets).toEqual(['core']);
    expect(state.includesAll).toBe(false);
    expect(TOOLSET_TOOLS.core.length).toBeGreaterThanOrEqual(22);
    expect(TOOLSET_TOOLS.core.length).toBeLessThanOrEqual(28);
    expect(state.allowedTools.has('capabilities_get')).toBe(true);
    expect(state.allowedTools.has('records_search')).toBe(true);
    expect(state.allowedTools.has('list_entries_list')).toBe(true);
    expect(state.allowedTools.has('webhooks_create')).toBe(false);
    expect(state.allowedTools.has('attributes_create')).toBe(false);
    expect(state.allowedTools.has('sql_query')).toBe(false);
    expect(state.allowedTools.has('files_list')).toBe(false);

    // Every tool assigned to a named toolset must be a canonical v3 tool
    const canonical = new Set<string>(ALL_TOOL_NAMES);
    for (const ts of NAMED_TOOLSETS) {
      for (const name of TOOLSET_TOOLS[ts]) {
        expect(canonical.has(name), `${ts}.${name}`).toBe(true);
      }
    }
    expect(ALL_TOOL_NAMES.length).toBeLessThanOrEqual(93);
  });

  it('fails closed on unknown, empty, duplicate, conflicting, or over-ceiling selectors (R11)', () => {
    expect(() => parseToolsetList('')).toThrow(ToolsetConfigError);
    expect(() => parseToolsetList('   ')).toThrow(ToolsetConfigError);
    expect(() => parseToolsetList('core,')).toThrow(ToolsetConfigError);
    expect(() => parseToolsetList('core,bogus')).toThrow(ToolsetConfigError);

    // Worker default vs ceiling (R10, AE2)
    const zeroConfig = resolveWorkerRequestToolsets({
      url: new URL('https://worker.example/mcp'),
      headers: new Headers(),
      defaultToolsetsEnv: 'core',
      allowedToolsetsEnv: 'core,meetings,admin',
    });
    expect(zeroConfig.activeToolsets).toEqual(['core']);
    expect(zeroConfig.selectedByHeader).toBe(false);

    const optInQuery = resolveWorkerRequestToolsets({
      url: new URL('https://worker.example/mcp?toolsets=core,meetings'),
      headers: new Headers(),
      defaultToolsetsEnv: 'core',
      allowedToolsetsEnv: 'core,meetings,admin',
    });
    expect(optInQuery.activeToolsets).toEqual(['core', 'meetings']);
    expect(optInQuery.selectedByHeader).toBe(false);

    const optInHeader = resolveWorkerRequestToolsets({
      url: new URL('https://worker.example/mcp'),
      headers: new Headers({ 'X-MCP-Toolsets': 'core,admin' }),
      defaultToolsetsEnv: 'core',
      allowedToolsetsEnv: 'core,meetings,admin',
    });
    expect(optInHeader.activeToolsets).toEqual(['core', 'admin']);
    expect(optInHeader.selectedByHeader).toBe(true);

    // Over-ceiling request fails closed
    expect(() =>
      resolveWorkerRequestToolsets({
        url: new URL('https://worker.example/mcp?toolsets=core,power'),
        headers: new Headers(),
        defaultToolsetsEnv: 'core',
        allowedToolsetsEnv: 'core,meetings,admin',
      })
    ).toThrow(ToolsetConfigError);

    // Conflicting query + header fails closed
    expect(() =>
      resolveWorkerRequestToolsets({
        url: new URL('https://worker.example/mcp?toolsets=core'),
        headers: new Headers({ 'X-MCP-Toolsets': 'core,admin' }),
        defaultToolsetsEnv: 'core',
        allowedToolsetsEnv: 'core,meetings,admin',
      })
    ).toThrow(ToolsetConfigError);

    // Duplicate query params fail closed
    expect(() =>
      resolveWorkerRequestToolsets({
        url: new URL('https://worker.example/mcp?toolsets=core&toolsets=admin'),
        headers: new Headers(),
        defaultToolsetsEnv: 'core',
        allowedToolsetsEnv: 'all',
      })
    ).toThrow(ToolsetConfigError);

    // Empty explicit header fails closed
    expect(() =>
      resolveWorkerRequestToolsets({
        url: new URL('https://worker.example/mcp'),
        headers: new Headers({ 'X-MCP-Toolsets': '   ' }),
        defaultToolsetsEnv: 'core',
        allowedToolsetsEnv: 'all',
      })
    ).toThrow(ToolsetConfigError);
  });

  it('preserves OpenAI search-only connector mode regardless of MCP_TOOLSETS (R12)', () => {
    vi.stubEnv('ATTIO_MCP_TOOL_MODE', 'search');
    const defaultPayload = getToolsListPayload();
    expect(defaultPayload.tools.map((t) => t.name).sort()).toEqual([
      'aaa-health-check',
      'fetch',
      'search',
    ]);

    vi.stubEnv('MCP_TOOLSETS', 'all');
    const widenedPayload = getToolsListPayload();
    expect(widenedPayload.tools.map((t) => t.name).sort()).toEqual([
      'aaa-health-check',
      'fetch',
      'search',
    ]);
  });

  it('intersects write governance strictly with MCP_TOOLSETS=all (R12, AE3)', () => {
    vi.stubEnv('MCP_TOOLSETS', 'all');
    vi.stubEnv('MCP_DISABLE_DELETES', 'true');
    expect(isToolAllowed('webhooks_delete', { readOnly: false })).toBe(false);
    expect(isToolAllowed('records_delete', { readOnly: false })).toBe(false);
    expect(isToolAllowed('webhooks_create', { readOnly: false })).toBe(true);

    vi.stubEnv('MCP_READ_ONLY_MODE', 'true');
    expect(isToolAllowed('webhooks_create', { readOnly: false })).toBe(false);
    expect(isToolAllowed('webhooks_list', { readOnly: true })).toBe(true);
  });

  it('exposes activeToolsets and availableToolsets in capabilities_get and blocks out-of-toolset tools/call fail-closed (R3, R15, AE1)', async () => {
    const manifest = getCapabilityManifest();
    const listPayload = getToolsListPayload();
    expect(manifest.activeToolsets).toEqual(['core']);
    expect(manifest.availableToolsets).toEqual([...NAMED_TOOLSETS]);
    expect(manifest.toolCount).toBe(listPayload.tools.length);

    const server = new Server(
      { name: 'toolset-test', version: '3.0.0' },
      { capabilities: { tools: {} } }
    );
    registerToolHandlers(server);
    const client = new Client({ name: 'test-client', version: '1.0.0' });
    const [clientTransport, serverTransport] =
      InMemoryTransport.createLinkedPair();
    await server.connect(serverTransport);
    await client.connect(clientTransport);

    try {
      // Calling an out-of-toolset tool fails closed with PERMISSION_DENIED
      const denied = await client.callTool({
        name: 'webhooks_create',
        arguments: {
          target_url: 'https://example.com/hook',
          subscriptions: [],
        },
      });
      expect(denied.isError).toBe(true);
      expect(
        (denied.structuredContent as { error?: { code?: string } })?.error?.code
      ).toBe('PERMISSION_DENIED');

      // Calling a retired v2 tool fails as unknown tool
      for (const retired of [REMOVED_V2_TOOLS[0], 'search_records']) {
        await expect(
          client.callTool({ name: retired, arguments: {} })
        ).rejects.toThrow(/Tool not found/);
      }
    } finally {
      await client.close();
      await server.close();
    }
  });
});
