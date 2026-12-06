import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import {
  StdioClientTransport,
  getDefaultEnvironment,
} from '@modelcontextprotocol/sdk/client/stdio.js';
import { CallToolResultSchema } from '@modelcontextprotocol/sdk/types.js';
import type { CallToolResult, Tool } from '@modelcontextprotocol/sdk/types.js';
import { AjvJsonSchemaValidator } from '@modelcontextprotocol/sdk/validation/ajv';

const hasLiveCredential = Boolean(
  process.env.ATTIO_API_KEY || process.env.ATTIO_ACCESS_TOKEN
);

function buildEnv(extra: Record<string, string> = {}): Record<string, string> {
  return {
    ...getDefaultEnvironment(),
    NODE_ENV: 'production',
    MCP_LOG_LEVEL: 'ERROR',
    ATTIO_MCP_TOOL_MODE: 'full',
    ...(process.env.ATTIO_API_KEY
      ? { ATTIO_API_KEY: process.env.ATTIO_API_KEY }
      : {}),
    ...(process.env.ATTIO_ACCESS_TOKEN
      ? { ATTIO_ACCESS_TOKEN: process.env.ATTIO_ACCESS_TOKEN }
      : {}),
    ...extra,
  };
}

describe.skipIf(!hasLiveCredential)(
  'live MCP schema discovery and compound briefing tools',
  () => {
    const client = new Client({
      name: 'schema-briefing-mcp-test',
      version: '1',
    });
    const transport = new StdioClientTransport({
      command: 'node',
      args: ['./dist/cli.js'],
      env: buildEnv(),
    });
    let tools: Tool[] = [];

    beforeAll(async () => {
      await client.connect(transport);
      tools = (await client.listTools()).tools;
    });

    afterAll(async () => {
      await client.close();
      await transport.close();
    });

    function validateResult(name: string, result: CallToolResult) {
      const schema = tools.find((tool) => tool.name === name)?.outputSchema;
      expect(schema).toBeDefined();
      expect(
        new AjvJsonSchemaValidator().getValidator(schema!)(
          result.structuredContent
        ).valid
      ).toBe(true);
    }

    async function callTool(
      name: string,
      args: Record<string, unknown>
    ): Promise<CallToolResult> {
      return client.request(
        { method: 'tools/call', params: { name, arguments: args } },
        CallToolResultSchema
      );
    }

    it('discovers workspace objects with objects_list and objects_get', async () => {
      const listResult = await callTool('objects_list', {});
      expect(listResult.isError).toBe(false);
      validateResult('objects_list', listResult);

      const objects = (listResult.structuredContent?.data ?? []) as Array<{
        api_slug?: string | null;
        object_id?: string;
      }>;
      expect(objects.length).toBeGreaterThan(0);
      const slugs = objects.map((obj) => obj.api_slug);
      expect(slugs).toContain('companies');
      expect(slugs).toContain('people');

      const getResult = await callTool('objects_get', { object: 'companies' });
      expect(getResult.isError).toBe(false);
      validateResult('objects_get', getResult);

      const companyObject = getResult.structuredContent?.data as
        | { api_slug?: string; object_id?: string }
        | undefined;
      expect(companyObject?.api_slug).toBe('companies');
      expect(companyObject?.object_id).toBeTypeOf('string');
    });

    it('inspects list attributes via lists_get_attributes', async () => {
      const listsResult = await callTool('lists_list', { limit: 5 });
      expect(listsResult.isError).toBe(false);
      validateResult('lists_list', listsResult);

      const lists = (listsResult.structuredContent?.data ?? []) as Array<{
        id?: string | { list_id?: string };
        api_slug?: string;
      }>;
      if (lists.length === 0) {
        return;
      }

      const first = lists[0];
      const listIdentifier =
        typeof first.id === 'string'
          ? first.id
          : first.id?.list_id || first.api_slug;
      expect(listIdentifier).toBeTypeOf('string');

      const attrsResult = await callTool('lists_get_attributes', {
        listId: listIdentifier!,
      });
      expect(attrsResult.isError).toBe(false);
      validateResult('lists_get_attributes', attrsResult);
      expect(Array.isArray(attrsResult.structuredContent?.data)).toBe(true);
    });

    it('builds a live account_brief for a workspace company', async () => {
      const searchResult = await callTool('records_search', {
        resource_type: 'companies',
        limit: 1,
      });
      expect(searchResult.isError).toBe(false);
      validateResult('records_search', searchResult);

      const companies = (searchResult.structuredContent?.data ?? []) as Array<{
        id?: string | { record_id?: string };
      }>;
      if (companies.length === 0) {
        return;
      }

      const firstId =
        typeof companies[0].id === 'string'
          ? companies[0].id
          : companies[0].id?.record_id;
      expect(firstId).toBeTypeOf('string');

      const briefResult = await callTool('account_brief', {
        company_id: firstId!,
        max_people: 3,
        max_deals: 3,
        max_notes: 2,
        max_threads: 2,
        max_meetings: 2,
      });
      expect(briefResult.isError).toBe(false);
      validateResult('account_brief', briefResult);

      const data = briefResult.structuredContent?.data as
        | {
            brief_type?: string;
            company?: { record_id?: string };
            partial?: boolean;
          }
        | undefined;
      expect(data?.brief_type).toBe('account');
      expect(data?.company?.record_id).toBe(firstId);
      expect(typeof data?.partial).toBe('boolean');
    });
  }
);

describe('MCP_READ_ONLY_MODE enforcement over MCP stdio', () => {
  const client = new Client({
    name: 'read-only-governance-mcp-test',
    version: '1',
  });
  const transport = new StdioClientTransport({
    command: 'node',
    args: ['./dist/cli.js'],
    env: buildEnv({ MCP_READ_ONLY_MODE: 'true' }),
  });

  beforeAll(async () => {
    await client.connect(transport);
  });

  afterAll(async () => {
    await client.close();
    await transport.close();
  });

  it('filters tools/list to read-only tools and rejects write tool calls at the MCP boundary', async () => {
    const { tools } = await client.listTools();
    const names = tools.map((tool) => tool.name);

    expect(names).toContain('objects_list');
    expect(names).toContain('account_brief');
    expect(names).not.toContain('records_create');
    expect(names).not.toContain('records_delete');
    expect(names).not.toContain('companies_create');

    for (const tool of tools) {
      expect(tool.annotations?.readOnlyHint).toBe(true);
    }

    const blocked = await client.request(
      {
        method: 'tools/call',
        params: {
          name: 'records_create',
          arguments: {
            resource_type: 'companies',
            record_data: { name: 'Should Be Blocked' },
          },
        },
      },
      CallToolResultSchema
    );

    expect(blocked.isError).toBe(true);
    const errorPayload = blocked.structuredContent?.error as
      | { code?: string; retryable?: boolean }
      | undefined;
    expect(errorPayload?.code).toBe('PERMISSION_DENIED');
    expect(errorPayload?.retryable).toBe(false);
  });
});
