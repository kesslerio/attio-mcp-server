import { afterEach, describe, expect, it } from 'vitest';
import {
  getToolAliasRegistry,
  resolveToolName,
} from '@/config/tool-aliases.js';
import { filterAllowedTools, isToolAllowed } from '@/config/tool-mode.js';
import { listAdvertisedToolNames } from '@/cli/tool-catalog.js';
import {
  REMOVED_PRE_V2_TOOL_ALIASES,
  REMOVED_V2_TOOLS,
  SEARCH_ONLY_CANONICAL_TOOL_NAMES,
  TOOL_NAMES,
  canonicalToolNames,
  findAdvertisedNameViolations,
  migrationAliasMap,
} from '@/constants/tool-names.js';
import { findToolConfig } from '@/handlers/tools/registry.js';
import { getToolsListPayload } from '@/utils/mcp-discovery.js';

const ORIGINAL_MODE = process.env.ATTIO_MCP_TOOL_MODE;
const ORIGINAL_TOOLSETS = process.env.MCP_TOOLSETS;

function restoreEnv(): void {
  if (ORIGINAL_MODE === undefined) {
    delete process.env.ATTIO_MCP_TOOL_MODE;
  } else {
    process.env.ATTIO_MCP_TOOL_MODE = ORIGINAL_MODE;
  }
  if (ORIGINAL_TOOLSETS === undefined) {
    delete process.env.MCP_TOOLSETS;
  } else {
    process.env.MCP_TOOLSETS = ORIGINAL_TOOLSETS;
  }
}

afterEach(() => {
  restoreEnv();
});

describe('v3.0 canonical tool catalog & alias removal', () => {
  it('keeps 93 unique canonical v3.0 tool names and removes all v2 migration aliases', () => {
    const canonical = canonicalToolNames();
    expect(new Set(canonical).size).toBe(canonical.length);
    expect(canonical).toHaveLength(93);

    const aliases = migrationAliasMap();
    expect(aliases.size).toBe(0);
    expect(Object.keys(getToolAliasRegistry())).toEqual([]);
  });

  it('rejects all removed historical aliases and retired v2 tools', () => {
    process.env.MCP_TOOLSETS = 'all';

    for (const removed of [
      ...REMOVED_PRE_V2_TOOL_ALIASES,
      ...REMOVED_V2_TOOLS,
    ]) {
      const resolution = resolveToolName(removed);
      expect(resolution.name).toBe(removed);
      expect(resolution.alias).toBeUndefined();
      expect(getToolAliasRegistry()[removed]).toBeUndefined();
      expect(findToolConfig(removed)).toBeUndefined();
    }
  });

  it('keeps every TOOL_NAMES value on the canonical v3.0 catalog', () => {
    for (const name of Object.values(TOOL_NAMES)) {
      expect(canonicalToolNames()).toContain(name);
    }
  });

  it('preserves search-only connector mode without leaking write tools', () => {
    process.env.ATTIO_MCP_TOOL_MODE = 'search';

    expect(isToolAllowed('search')).toBe(true);
    expect(isToolAllowed('fetch')).toBe(true);
    expect(isToolAllowed('aaa-health-check')).toBe(true);
    expect(isToolAllowed('records_create')).toBe(false);
    expect(isToolAllowed('create_record')).toBe(false);
    expect(isToolAllowed('lists_create')).toBe(false);

    expect(
      filterAllowedTools([
        { name: 'search' },
        { name: 'create_record' },
        { name: 'records_create' },
        { name: 'fetch' },
      ]).map((tool) => tool.name)
    ).toEqual(['search', 'fetch']);

    expect(listAdvertisedToolNames().sort()).toEqual(
      [...SEARCH_ONLY_CANONICAL_TOOL_NAMES].sort()
    );
    expect(findToolConfig('search')?.toolConfig.name).toBe('search');
    expect(findToolConfig('fetch')?.toolConfig.name).toBe('fetch');
    expect(findToolConfig('aaa-health-check')?.toolConfig.name).toBe(
      'aaa-health-check'
    );
  });

  it('makes CLI discovery, the schema linter, and tools/list agree across core and all', () => {
    delete process.env.ATTIO_MCP_TOOL_MODE;
    process.env.MCP_TOOLSETS = 'all';

    const payload = getToolsListPayload();
    const advertised = listAdvertisedToolNames();
    expect(advertised).toEqual(payload.tools.map((tool) => tool.name));
    expect([...advertised].sort()).toEqual([...canonicalToolNames()].sort());
    expect(findAdvertisedNameViolations(payload.tools)).toEqual([]);
  });
});
