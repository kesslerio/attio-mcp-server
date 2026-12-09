/**
 * Determines which MCP tool set should be exposed to clients.
 *
 * - `ATTIO_MCP_TOOL_MODE=search`: dedicated OpenAI connector preset exposing
 *   only `search`, `fetch`, and `aaa-health-check` regardless of `MCP_TOOLSETS`.
 * - Otherwise: active composable domain toolsets resolved from `MCP_TOOLSETS`
 *   (defaulting to `core`) intersected strictly with write-governance policies
 *   (`MCP_READ_ONLY_MODE`, `MCP_DISABLE_DELETES`).
 */

import { SEARCH_ONLY_CANONICAL_TOOL_NAMES } from '@/constants/tool-names.js';
import {
  isDeleteOnlyTool,
  isDeletesDisabled,
  isReadOnlyMode,
} from '@/config/write-governance.js';
import { resolveActiveToolsets } from '@/config/toolsets.js';

const SEARCH_ONLY_ENV_VALUE = 'search';

const SEARCH_ONLY_TOOL_NAMES = new Set<string>(
  SEARCH_ONLY_CANONICAL_TOOL_NAMES
);

export interface ToolModeCheckOptions {
  /**
   * Whether the canonical tool is declared read-only (`readOnly: true` /
   * `readOnlyHint: true`). Required when `MCP_READ_ONLY_MODE` is enabled;
   * omitting it fails closed.
   */
  readOnly?: boolean;
}

/**
 * Returns true when the server should run in search-only compatibility mode.
 */
export function isSearchOnlyMode(): boolean {
  const mode = (process.env.ATTIO_MCP_TOOL_MODE ?? '').toLowerCase();
  return mode === SEARCH_ONLY_ENV_VALUE;
}

/**
 * Determines whether a canonical tool name may be exposed and called in the
 * active mode, toolset, and write-governance configuration.
 */
export function isToolAllowed(
  toolName: string,
  options: ToolModeCheckOptions = {}
): boolean {
  if (isReadOnlyMode() && options.readOnly !== true) {
    return false;
  }
  if (isDeletesDisabled() && isDeleteOnlyTool(toolName)) {
    return false;
  }
  if (isSearchOnlyMode()) {
    return SEARCH_ONLY_TOOL_NAMES.has(toolName);
  }
  const { allowedTools } = resolveActiveToolsets();
  return allowedTools.has(toolName);
}

/**
 * Filters an array of tool definitions/configurations so only the allowed
 * tools are returned for the active server mode and toolsets.
 */
export function filterAllowedTools<
  T extends {
    name: string;
    annotations?: Record<string, unknown>;
    facts?: { operation?: { readOnly?: boolean } };
  },
>(tools: T[]): T[] {
  return tools.filter((tool) =>
    isToolAllowed(tool.name, {
      readOnly:
        tool.facts?.operation?.readOnly === true ||
        tool.annotations?.readOnlyHint === true,
    })
  );
}

export function searchOnlyCanonicalToolNames(): readonly string[] {
  return SEARCH_ONLY_CANONICAL_TOOL_NAMES;
}
