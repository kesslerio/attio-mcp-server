import { describe, expect, it } from 'vitest';
import {
  getMcpAppResourceHtml,
  isMcpAppResourceUri,
  MCP_APP_MIME_TYPE,
  MCP_APP_RESOURCES,
  TOOL_UI_RESOURCE_URI,
  UI_RESOURCE_URIS,
} from '@/ui/index.js';
import {
  getStaticResourcesPayload,
  getToolsListPayload,
} from '@/utils/mcp-discovery.js';

describe('MCP Apps (io.modelcontextprotocol/ui) resources and bindings (#1430)', () => {
  it('exposes all 3 Attio-styled ui:// resources with zero-egress CSP in static discovery', () => {
    const { resources } = getStaticResourcesPayload();
    const uiResources = resources.filter((r) => r.uri.startsWith('ui://'));
    expect(uiResources).toHaveLength(3);
    expect(uiResources.map((r) => r.uri)).toEqual([
      UI_RESOURCE_URIS.BRIEFING,
      UI_RESOURCE_URIS.MERGE_DIFF,
      UI_RESOURCE_URIS.REPORT,
    ]);

    for (const res of MCP_APP_RESOURCES) {
      expect(res.mimeType).toBe(MCP_APP_MIME_TYPE);
      expect(res._meta.ui.csp.connectDomains).toEqual([]);
      expect(res._meta.ui.csp.resourceDomains).toEqual([]);
      expect(isMcpAppResourceUri(res.uri)).toBe(true);
    }
  });

  it('builds self-contained XSS-safe HTML documents with no innerHTML or external script/CDN links', () => {
    for (const uri of Object.values(UI_RESOURCE_URIS)) {
      const html = getMcpAppResourceHtml(uri);
      expect(html).toBeDefined();
      expect(html).toContain('<!doctype html>');
      expect(html).toContain('ui/notifications/tool-result');
      expect(html).toContain('ui/notifications/host-context-changed');
      expect(html).toContain('ui/initialize');
      expect(html).toContain('tabular-nums');
      // Zero external CDN script/style/font dependencies and zero innerHTML usage
      expect(html).not.toMatch(
        /<script[^>]+src=|<link[^>]+href=|url\(['"]?https?:/i
      );
      expect(html).not.toContain('innerHTML');
    }
    expect(
      getMcpAppResourceHtml('ui://attio-mcp/unknown.html')
    ).toBeUndefined();
  });

  it('publishes _meta.ui.resourceUri on briefing, merge, and report tools without changing text/structured output', () => {
    const { tools } = getToolsListPayload();
    const byName = new Map(tools.map((t) => [t.name, t]));

    for (const [toolName, expectedUri] of Object.entries(
      TOOL_UI_RESOURCE_URI
    )) {
      const tool = byName.get(toolName) as
        | { _meta?: { ui?: { resourceUri?: string } } }
        | undefined;
      expect(tool).toBeDefined();
      expect(tool?._meta?.ui?.resourceUri).toBe(expectedUri);
    }
  });
});
