import { describe, it, expect, afterEach, vi } from 'vitest';
import { findToolConfig } from '@/handlers/tools/registry.js';
import { resolveToolName } from '@/config/tool-aliases.js';
import { getToolsListPayload } from '@/utils/mcp-discovery.js';

const originalMode = process.env.ATTIO_MCP_TOOL_MODE;

afterEach(() => {
  if (originalMode === undefined) {
    delete process.env.ATTIO_MCP_TOOL_MODE;
  } else {
    process.env.ATTIO_MCP_TOOL_MODE = originalMode;
  }
});

describe('findToolConfig in search-only mode', () => {
  it('returns undefined for write tools when in search-only mode', () => {
    process.env.ATTIO_MCP_TOOL_MODE = 'search';

    expect(findToolConfig('create-record')).toBeUndefined();
    expect(findToolConfig('search')).toBeDefined();
  });

  it('omits list and workspace-member tools from discovery', () => {
    process.env.ATTIO_MCP_TOOL_MODE = 'search';
    const advertised = getToolsListPayload().tools.map((tool) => tool.name);

    for (const name of [
      'lists_list',
      'lists_get',
      'lists_get_attributes',
      'objects_list',
      'objects_get',
      'list_entries_list',
      'list_entries_filter',
      'records_get_list_memberships',
      'list_entries_add',
      'list_entries_manage',
      'lists_create',
      'lists_update_configuration',
      'workspace_members_list',
      'workspace_members_search',
      'workspace_members_get',
      'workspace_identity_get',
      'account_brief',
      'deal_brief',
      'person_brief',
    ]) {
      expect(advertised, name).not.toContain(name);
      expect(findToolConfig(name), name).toBeUndefined();
    }
  });

  it('rejects omitted tools and removed aliases in search-only mode', () => {
    process.env.ATTIO_MCP_TOOL_MODE = 'search';

    for (const name of [
      'lists_list',
      'lists_create',
      'workspace_members_list',
    ]) {
      expect(findToolConfig(name), name).toBeUndefined();
    }
    expect(resolveToolName('create_record').name).toBe('create_record');
    expect(findToolConfig('create_record')).toBeUndefined();
    expect(resolveToolName('create-record').name).toBe('create-record');
    expect(findToolConfig('create-record')).toBeUndefined();
    expect(findToolConfig('search_records')).toBeUndefined();
    expect(findToolConfig('records_search')).toBeUndefined();
    expect(findToolConfig('search')).toBeDefined();
    expect(findToolConfig('fetch')).toBeDefined();
  });

  it('keeps diagnostics available when diagnostics or all toolsets are enabled and in search mode', () => {
    process.env.ATTIO_MCP_TOOL_MODE = 'search';
    expect(getToolsListPayload().tools.map((t) => t.name)).toContain(
      'aaa-health-check'
    );

    process.env.ATTIO_MCP_TOOL_MODE = 'full';
    process.env.MCP_TOOLSETS = 'all';
    const fullAdvertised = getToolsListPayload().tools.map((tool) => tool.name);
    expect(fullAdvertised).toContain('aaa-health-check');
    expect(fullAdvertised).toContain('diagnostics_get');
    delete process.env.MCP_TOOLSETS;
  });

  it('exposes the full v3 surface with MCP_TOOLSETS=all and core by default', () => {
    process.env.ATTIO_MCP_TOOL_MODE = 'full';
    delete process.env.MCP_TOOLSETS;
    expect(getToolsListPayload().tools.length).toBe(28);
    process.env.MCP_TOOLSETS = 'all';
    expect(getToolsListPayload().tools.length).toBe(93);
    delete process.env.MCP_TOOLSETS;
  });
});

describe('the retired DISABLE_UNIVERSAL_TOOLS flag', () => {
  // The legacy registration branch is gone, so the flag is inert: absent,
  // false, and true all advertise the same v2 catalogue (AE6).
  const originalFlag = process.env.DISABLE_UNIVERSAL_TOOLS;

  afterEach(() => {
    if (originalFlag === undefined) {
      delete process.env.DISABLE_UNIVERSAL_TOOLS;
    } else {
      process.env.DISABLE_UNIVERSAL_TOOLS = originalFlag;
    }
    vi.resetModules();
  });

  it('registers one v3 catalogue for every flag value', async () => {
    const baseline = getToolsListPayload()
      .tools.map((tool) => tool.name)
      .sort();
    expect(baseline.length).toBeGreaterThanOrEqual(22);

    for (const value of ['false', 'true']) {
      process.env.DISABLE_UNIVERSAL_TOOLS = value;
      vi.resetModules();
      const { getToolsListPayload: reloaded } =
        await import('@/utils/mcp-discovery.js');
      expect(
        reloaded()
          .tools.map((tool) => tool.name)
          .sort(),
        `DISABLE_UNIVERSAL_TOOLS=${value}`
      ).toEqual(baseline);
    }
  });

  it('cannot bring back a legacy-only tool', () => {
    process.env.DISABLE_UNIVERSAL_TOOLS = 'true';
    for (const name of [
      'create-company',
      'search-people',
      'create-task',
      'get-company-team',
    ]) {
      expect(findToolConfig(name), name).toBeUndefined();
      expect(
        findToolConfig(name, { enforceMode: false }),
        name
      ).toBeUndefined();
    }
    // The surviving routes are unaffected by the flag.
    expect(findToolConfig('lists_list')).toBeDefined();
    expect(findToolConfig('records_merge')).toBeDefined();
    expect(findToolConfig('records_search')).toBeDefined();
  });
});
