/**
 * MCP Apps (`io.modelcontextprotocol/ui`) resource registry and tool-to-UI
 * bindings (#1430).
 */

import { MCP_APP_MIME_TYPE } from '@/ui/attio-theme.js';
import {
  buildBriefingAppHtml,
  buildMergeDiffAppHtml,
  buildReportAppHtml,
} from '@/ui/views.js';

export { MCP_APP_MIME_TYPE };

export const UI_RESOURCE_URIS = {
  BRIEFING: 'ui://attio-mcp/briefing.html',
  MERGE_DIFF: 'ui://attio-mcp/merge-diff.html',
  REPORT: 'ui://attio-mcp/report.html',
} as const;

export interface McpAppResourceDescriptor {
  uri: string;
  name: string;
  description: string;
  mimeType: typeof MCP_APP_MIME_TYPE;
  _meta: {
    ui: {
      csp: {
        connectDomains: readonly string[];
        resourceDomains: readonly string[];
      };
      prefersBorder: boolean;
    };
  };
}

const ZERO_EGRESS_UI_META = {
  ui: {
    csp: {
      connectDomains: [] as readonly string[],
      resourceDomains: [] as readonly string[],
    },
    prefersBorder: true,
  },
};

export const MCP_APP_RESOURCES: readonly McpAppResourceDescriptor[] = [
  {
    uri: UI_RESOURCE_URIS.BRIEFING,
    name: 'Attio Record Briefing Card',
    description:
      'Interactive Attio-styled card for account_brief, deal_brief, and person_brief results.',
    mimeType: MCP_APP_MIME_TYPE,
    _meta: ZERO_EGRESS_UI_META,
  },
  {
    uri: UI_RESOURCE_URIS.MERGE_DIFF,
    name: 'Attio Merge Diff Preview',
    description:
      'Side-by-side survivor vs. leftover field comparison for records_merge previews.',
    mimeType: MCP_APP_MIME_TYPE,
    _meta: ZERO_EGRESS_UI_META,
  },
  {
    uri: UI_RESOURCE_URIS.REPORT,
    name: 'Attio Aggregate Report View',
    description:
      'Sortable KPI cards, bar chart, and grouped table for reports_run results.',
    mimeType: MCP_APP_MIME_TYPE,
    _meta: ZERO_EGRESS_UI_META,
  },
];

/** Canonical tool names that publish an associated MCP App UI resource URI. */
export const TOOL_UI_RESOURCE_URI: Readonly<Record<string, string>> = {
  account_brief: UI_RESOURCE_URIS.BRIEFING,
  deal_brief: UI_RESOURCE_URIS.BRIEFING,
  person_brief: UI_RESOURCE_URIS.BRIEFING,
  records_merge: UI_RESOURCE_URIS.MERGE_DIFF,
  reports_run: UI_RESOURCE_URIS.REPORT,
};

const HTML_BUILDERS: Readonly<Record<string, () => string>> = {
  [UI_RESOURCE_URIS.BRIEFING]: buildBriefingAppHtml,
  [UI_RESOURCE_URIS.MERGE_DIFF]: buildMergeDiffAppHtml,
  [UI_RESOURCE_URIS.REPORT]: buildReportAppHtml,
};

/**
 * Returns the bundled HTML document for a `ui://attio-mcp/*` MCP App URI, or
 * undefined if the URI is not a registered UI resource.
 */
export function getMcpAppResourceHtml(uri: string): string | undefined {
  const builder = HTML_BUILDERS[uri];
  return builder ? builder() : undefined;
}

export function isMcpAppResourceUri(uri: string): boolean {
  return uri in HTML_BUILDERS;
}
