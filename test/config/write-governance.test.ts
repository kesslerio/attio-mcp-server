import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  assertDeletesAllowed,
  assertProtectedFieldsAllowed,
  DELETE_ONLY_TOOL_NAMES,
  findMatchingProtectedRule,
  findProtectedFieldViolations,
  getProtectedFieldRules,
  isDeleteOnlyTool,
  isDeletesDisabled,
  isReadOnlyMode,
  parseProtectedFields,
  WriteGovernanceError,
} from '@/config/write-governance.js';
import { runWithClientContext } from '@/api/client-context.js';
import { findToolConfig, isReadOnlyTool } from '@/handlers/tools/registry.js';
import {
  getCapabilityManifest,
  getStaticResourceCatalog,
  getToolsListPayload,
} from '@/utils/mcp-discovery.js';
import { executeToolRequest } from '@/handlers/tools/dispatcher/core.js';
import * as attioClientModule from '@/api/attio-client.js';
import { UniversalUpdateService } from '@/services/UniversalUpdateService.js';
import { UniversalUpsertService } from '@/services/UniversalUpsertService.js';
import { UniversalCreateService } from '@/services/UniversalCreateService.js';
import { executionErrorSchema } from '@/handlers/tools/result-schemas.js';

const ORIGINAL_READ_ONLY = process.env.MCP_READ_ONLY_MODE;
const ORIGINAL_PROTECTED = process.env.MCP_PROTECTED_FIELDS;
const ORIGINAL_TOOL_MODE = process.env.ATTIO_MCP_TOOL_MODE;
const ORIGINAL_NODE_ENV = process.env.NODE_ENV;

function restoreEnv(key: string, original: string | undefined): void {
  if (original === undefined) {
    delete process.env[key];
  } else {
    process.env[key] = original;
  }
}

describe('write governance policy parsing and matching', () => {
  beforeEach(() => {
    delete process.env.MCP_READ_ONLY_MODE;
    delete process.env.MCP_PROTECTED_FIELDS;
    delete process.env.ATTIO_MCP_TOOL_MODE;
  });

  afterEach(() => {
    restoreEnv('MCP_READ_ONLY_MODE', ORIGINAL_READ_ONLY);
    restoreEnv('MCP_PROTECTED_FIELDS', ORIGINAL_PROTECTED);
    restoreEnv('ATTIO_MCP_TOOL_MODE', ORIGINAL_TOOL_MODE);
    restoreEnv('NODE_ENV', ORIGINAL_NODE_ENV);
    vi.restoreAllMocks();
  });

  it('parses global and object-scoped protected fields with case-insensitive normalization', () => {
    const rules = parseProtectedFields(
      ' Owner , companies.OWNER , Deal.ARR , people.email_addresses , list.Stage , , .invalid , companies. , owner '
    );

    expect(rules).toEqual([
      { raw: 'owner', field: 'owner' },
      { raw: 'companies.owner', resourceType: 'companies', field: 'owner' },
      { raw: 'deals.arr', resourceType: 'deals', field: 'arr' },
      {
        raw: 'people.email_addresses',
        resourceType: 'people',
        field: 'email_addresses',
      },
      { raw: 'lists.stage', resourceType: 'lists', field: 'stage' },
    ]);
  });

  it('prefers object-scoped rule over global rule and scopes non-matching objects safely', () => {
    const rules = parseProtectedFields(
      'owner,companies.owner,deals.arr,people.consent_to_contact'
    );

    expect(findMatchingProtectedRule(rules, 'OWNER', 'companies')?.raw).toBe(
      'companies.owner'
    );
    expect(findMatchingProtectedRule(rules, 'owner', 'deals')?.raw).toBe(
      'owner'
    );
    expect(findMatchingProtectedRule(rules, 'arr', 'deals')?.raw).toBe(
      'deals.arr'
    );
    expect(
      findMatchingProtectedRule(rules, 'arr', 'companies')
    ).toBeUndefined();
    expect(
      findMatchingProtectedRule(rules, 'consent_to_contact', 'person')?.raw
    ).toBe('people.consent_to_contact');
  });

  it('reads request-local context overrides without mutating process.env', async () => {
    expect(isReadOnlyMode()).toBe(false);
    expect(getProtectedFieldRules()).toEqual([]);

    await runWithClientContext(
      {
        readOnlyMode: 'true',
        protectedFields: 'companies.owner,consent_to_contact',
      },
      async () => {
        expect(isReadOnlyMode()).toBe(true);
        expect(getProtectedFieldRules().map((rule) => rule.raw)).toEqual([
          'companies.owner',
          'consent_to_contact',
        ]);
        expect(process.env.MCP_READ_ONLY_MODE).toBeUndefined();
        expect(process.env.MCP_PROTECTED_FIELDS).toBeUndefined();
      }
    );

    expect(isReadOnlyMode()).toBe(false);
    expect(getProtectedFieldRules()).toEqual([]);
  });

  it('detects nested Attio values objects inside record payloads', () => {
    const rules = parseProtectedFields('companies.owner');
    const violations = findProtectedFieldViolations(
      'companies_update',
      {
        record_id: 'comp-1',
        record_data: { values: { OWNER: 'member-1' } },
      },
      rules
    );
    expect(violations).toEqual([
      {
        field: 'owner',
        resourceType: 'companies',
        rule: 'companies.owner',
      },
    ]);
  });

  it('throws WriteGovernanceError with clear rule metadata and no secret values', () => {
    process.env.MCP_PROTECTED_FIELDS = 'deals.arr';
    const secretLikeValue = 'secret_value_do_not_echo_999999';

    let caught: unknown;
    try {
      assertProtectedFieldsAllowed(
        'deals_update',
        {
          record_id: 'deal-1',
          record_data: { arr: secretLikeValue },
        },
        'update_deal'
      );
    } catch (error) {
      caught = error;
    }

    expect(caught).toBeInstanceOf(WriteGovernanceError);
    const err = caught as WriteGovernanceError;
    expect(err.code).toBe('PERMISSION_DENIED');
    expect(err.retryable).toBe(false);
    expect(err.status).toBe(403);
    expect(err.message).toContain('deals_update');
    expect(err.message).toContain('update_deal');
    expect(err.message).toContain('arr');
    expect(err.message).toContain('deals.arr');
    expect(err.message).not.toContain(secretLikeValue);
  });
});

describe('MCP_READ_ONLY_MODE discovery and dispatch enforcement', () => {
  beforeEach(() => {
    delete process.env.MCP_READ_ONLY_MODE;
    delete process.env.MCP_PROTECTED_FIELDS;
    delete process.env.ATTIO_MCP_TOOL_MODE;
  });

  afterEach(() => {
    restoreEnv('MCP_READ_ONLY_MODE', ORIGINAL_READ_ONLY);
    restoreEnv('MCP_PROTECTED_FIELDS', ORIGINAL_PROTECTED);
    restoreEnv('ATTIO_MCP_TOOL_MODE', ORIGINAL_TOOL_MODE);
    restoreEnv('NODE_ENV', ORIGINAL_NODE_ENV);
    vi.restoreAllMocks();
  });

  it('filters tools/list, capabilities_get, and static catalog to readOnlyHint=true tools only', () => {
    process.env.MCP_READ_ONLY_MODE = 'true';

    const toolsList = getToolsListPayload().tools;
    const manifest = getCapabilityManifest();
    const catalog = getStaticResourceCatalog();

    expect(toolsList.length).toBeGreaterThan(10);
    expect(
      toolsList.every((tool) => tool.annotations?.readOnlyHint === true)
    ).toBe(true);
    expect(manifest.mode).toBe('read-only');
    expect(catalog.mode).toBe('read-only');
    expect(manifest.tools.map((t) => t.name)).toEqual(
      toolsList.map((t) => t.name)
    );
    expect(catalog.tools.map((t) => t.name)).toEqual(
      toolsList.map((t) => t.name)
    );

    // Read-only tools stay discoverable
    const names = new Set(toolsList.map((t) => t.name));
    expect(names.has('records_search')).toBe(true);
    expect(names.has('records_get_details')).toBe(true);
    expect(names.has('capabilities_get')).toBe(true);
    expect(names.has('lists_list')).toBe(true);

    // Every write/delete tool and alias is hidden and blocked by findToolConfig
    for (const writeTool of [
      'records_create',
      'records_update',
      'records_delete',
      'records_upsert',
      'records_batch',
      'records_merge',
      'companies_create',
      'companies_update',
      'deals_create',
      'deals_update',
      'notes_create',
      'notes_update',
      'list_entries_add',
      'list_entries_remove',
      'list_entries_update',
      'list_entries_manage',
      'lists_create',
      'lists_update_configuration',
      // v1 call-only aliases
      'create_record',
      'update_record',
      'delete_record',
      'upsert_record',
      'batch_records',
      'merge_records',
      'update_company',
      'update_deal',
      'update-list-entry',
      'manage-list-entry',
    ]) {
      expect(names.has(writeTool), writeTool).toBe(false);
      expect(isReadOnlyTool(writeTool), writeTool).toBe(false);
      expect(findToolConfig(writeTool), writeTool).toBeUndefined();
    }
  });

  it('rejects canonical and aliased write tool calls before any upstream Attio request', async () => {
    process.env.MCP_READ_ONLY_MODE = 'true';
    process.env.NODE_ENV = 'production';

    const clientSpy = vi.spyOn(attioClientModule, 'createAttioClient');
    const updateSpy = vi.spyOn(UniversalUpdateService, 'updateRecord');

    for (const [toolName, args] of [
      [
        'records_update',
        {
          resource_type: 'companies',
          record_id: 'comp-1',
          record_data: { name: 'Blocked' },
        },
      ],
      [
        'update_record',
        {
          resource_type: 'companies',
          record_id: 'comp-1',
          record_data: { name: 'Blocked via alias' },
        },
      ],
      ['records_delete', { resource_type: 'companies', record_id: 'comp-1' }],
      [
        'update-list-entry',
        {
          listId: '550e8400-e29b-41d4-a716-446655440000',
          entryId: '770e8400-e29b-41d4-a716-446655440002',
          attributes: { stage: 'Won' },
        },
      ],
    ] as const) {
      const result = await executeToolRequest({
        method: 'tools/call',
        params: { name: toolName, arguments: { ...args } },
      });

      expect(result.isError, toolName).toBe(true);
      const parsed = executionErrorSchema.parse(result.structuredContent);
      expect(parsed.error.code, toolName).toBe('PERMISSION_DENIED');
      expect(parsed.error.retryable, toolName).toBe(false);
      expect(parsed.error.message, toolName).toContain('MCP_READ_ONLY_MODE');
    }

    expect(clientSpy).not.toHaveBeenCalled();
    expect(updateSpy).not.toHaveBeenCalled();
  });
});

describe('MCP_PROTECTED_FIELDS dispatcher enforcement', () => {
  beforeEach(() => {
    delete process.env.MCP_READ_ONLY_MODE;
    delete process.env.MCP_PROTECTED_FIELDS;
    delete process.env.ATTIO_MCP_TOOL_MODE;
  });

  afterEach(() => {
    restoreEnv('MCP_READ_ONLY_MODE', ORIGINAL_READ_ONLY);
    restoreEnv('MCP_PROTECTED_FIELDS', ORIGINAL_PROTECTED);
    restoreEnv('ATTIO_MCP_TOOL_MODE', ORIGINAL_TOOL_MODE);
    restoreEnv('NODE_ENV', ORIGINAL_NODE_ENV);
    vi.restoreAllMocks();
  });

  it('blocks protected fields across single writes, scoped writes, upserts, batches, merges, notes, list entries, and v1 aliases before upstream calls', async () => {
    process.env.MCP_PROTECTED_FIELDS =
      'consent_to_contact,companies.owner,deals.arr,people.email_addresses,lists.stage,notes.title';
    process.env.NODE_ENV = 'production';

    const clientSpy = vi.spyOn(attioClientModule, 'createAttioClient');
    const updateSpy = vi.spyOn(UniversalUpdateService, 'updateRecord');
    const upsertSpy = vi.spyOn(UniversalUpsertService, 'upsertRecord');
    const createSpy = vi.spyOn(UniversalCreateService, 'createRecord');

    const blockedCases: Array<{
      tool: string;
      args: Record<string, unknown>;
      expectedRule: string;
    }> = [
      {
        tool: 'records_update',
        args: {
          resource_type: 'companies',
          record_id: 'comp-1',
          record_data: { OWNER: 'member-1', description: 'ok' },
        },
        expectedRule: 'companies.owner',
      },
      {
        tool: 'update_record',
        args: {
          resource_type: 'people',
          record_id: 'person-1',
          record_data: { consent_to_contact: false },
        },
        expectedRule: 'consent_to_contact',
      },
      {
        tool: 'companies_update',
        args: {
          record_id: 'comp-1',
          record_data: { owner: 'member-1' },
        },
        expectedRule: 'companies.owner',
      },
      {
        tool: 'update_company',
        args: {
          record_id: 'comp-1',
          record_data: { owner: 'member-1' },
        },
        expectedRule: 'companies.owner',
      },
      {
        tool: 'deals_update',
        args: {
          record_id: 'deal-1',
          record_data: { arr: 120000 },
        },
        expectedRule: 'deals.arr',
      },
      {
        tool: 'update_deal',
        args: {
          record_id: 'deal-1',
          record_data: { arr: 120000 },
        },
        expectedRule: 'deals.arr',
      },
      {
        tool: 'records_upsert',
        args: {
          resource_type: 'people',
          match: { attribute: 'email_addresses', value: 'jane@acme.com' },
          values: { email_addresses: ['other@acme.com'] },
        },
        expectedRule: 'people.email_addresses',
      },
      {
        tool: 'upsert_record',
        args: {
          resource_type: 'deals',
          match: { attribute: 'name', value: 'Acme' },
          values: { arr: 50000 },
        },
        expectedRule: 'deals.arr',
      },
      {
        tool: 'records_batch',
        args: {
          resource_type: 'companies',
          operations: [
            { operation: 'update', record_data: { id: 'c1', name: 'Safe' } },
            {
              operation: 'update',
              record_data: { id: 'c2', owner: 'member-2' },
            },
          ],
        },
        expectedRule: 'companies.owner',
      },
      {
        tool: 'batch_records',
        args: {
          resource_type: 'deals',
          operation_type: 'create',
          records: [{ name: 'Deal 1', arr: 99000 }],
        },
        expectedRule: 'deals.arr',
      },
      {
        tool: 'records_merge',
        args: {
          resource_type: 'deals',
          record_id: '550e8400-e29b-41d4-a716-446655440000',
          secondary_record_id: '660e8400-e29b-41d4-a716-446655440001',
          dry_run: false,
          confirm: true,
          keep_from_leftover: ['arr'],
          plan_fingerprint: 'fp-1',
        },
        expectedRule: 'deals.arr',
      },
      {
        tool: 'merge_records',
        args: {
          resource_type: 'companies',
          record_id: '550e8400-e29b-41d4-a716-446655440000',
          secondary_record_id: '660e8400-e29b-41d4-a716-446655440001',
          skip_leftover_attributes: ['owner'],
        },
        expectedRule: 'companies.owner',
      },
      {
        tool: 'list_entries_update',
        args: {
          listId: '550e8400-e29b-41d4-a716-446655440000',
          entryId: '770e8400-e29b-41d4-a716-446655440002',
          attributes: { stage: 'Won' },
        },
        expectedRule: 'lists.stage',
      },
      {
        tool: 'update-list-entry',
        args: {
          listId: '550e8400-e29b-41d4-a716-446655440000',
          entryId: '770e8400-e29b-41d4-a716-446655440002',
          attributes: { stage: 'Won' },
        },
        expectedRule: 'lists.stage',
      },
      {
        tool: 'list_entries_manage',
        args: {
          listId: '550e8400-e29b-41d4-a716-446655440000',
          entryId: '770e8400-e29b-41d4-a716-446655440002',
          attributes: { stage: 'Lost' },
        },
        expectedRule: 'lists.stage',
      },
      {
        tool: 'notes_update',
        args: {
          note_id: '550e8400-e29b-41d4-a716-446655440000',
          title: 'Overwritten title',
        },
        expectedRule: 'notes.title',
      },
    ];

    for (const testCase of blockedCases) {
      const result = await executeToolRequest({
        method: 'tools/call',
        params: { name: testCase.tool, arguments: testCase.args },
      });

      expect(result.isError, testCase.tool).toBe(true);
      const parsed = executionErrorSchema.parse(result.structuredContent);
      expect(parsed.error.code, testCase.tool).toBe('PERMISSION_DENIED');
      expect(parsed.error.retryable, testCase.tool).toBe(false);
      expect(parsed.error.message, testCase.tool).toContain(
        testCase.expectedRule
      );
      expect(parsed.error.message, testCase.tool).toContain(
        'MCP_PROTECTED_FIELDS'
      );
    }

    expect(clientSpy).not.toHaveBeenCalled();
    expect(updateSpy).not.toHaveBeenCalled();
    expect(upsertSpy).not.toHaveBeenCalled();
    expect(createSpy).not.toHaveBeenCalled();
  });

  it('allows writes to unprotected fields and non-matching object scopes', async () => {
    process.env.MCP_PROTECTED_FIELDS = 'companies.owner,deals.arr';

    const updatedRecord = {
      id: { record_id: 'deal-1' },
      values: { owner: [{ value: 'member-2' }] },
    };
    const updateSpy = vi
      .spyOn(UniversalUpdateService, 'updateRecordWithValidation')
      .mockResolvedValue({
        record: updatedRecord,
        validation: {
          valid: true,
          warnings: [],
          suggestions: [],
          actualValues: {},
        },
      } as never);

    // `owner` is protected on `companies`, NOT on `deals`
    const result = await executeToolRequest({
      method: 'tools/call',
      params: {
        name: 'deals_update',
        arguments: {
          record_id: 'deal-1',
          record_data: { owner: 'member-2', name: 'Updated Deal' },
        },
      },
    });

    expect(result.isError).toBe(false);
    expect(updateSpy).toHaveBeenCalledTimes(1);
  });

  it('allows records_upsert matching on a protected identifier when values only mutate unprotected fields', async () => {
    process.env.MCP_PROTECTED_FIELDS = 'people.email_addresses';

    const upsertSpy = vi
      .spyOn(UniversalUpsertService, 'upsertRecord')
      .mockResolvedValue({
        action: 'updated',
        resource_type: 'people',
        record_id: 'person-1',
        matched_on: { attribute: 'email_addresses', value: 'jane@acme.com' },
        changed_fields: ['job_title'],
        message: 'Updated person',
      });

    const result = await executeToolRequest({
      method: 'tools/call',
      params: {
        name: 'records_upsert',
        arguments: {
          resource_type: 'people',
          match: { attribute: 'email_addresses', value: 'jane@acme.com' },
          values: { job_title: 'CTO' },
          create_if_missing: false,
        },
      },
    });

    expect(result.isError).toBe(false);
    expect(upsertSpy).toHaveBeenCalledTimes(1);
  });
});

describe('MCP_DISABLE_DELETES guardrail and openWorldHint annotations (#1424)', () => {
  const ORIGINAL_DISABLE_DELETES = process.env.MCP_DISABLE_DELETES;

  afterEach(() => {
    restoreEnv('MCP_DISABLE_DELETES', ORIGINAL_DISABLE_DELETES);
    restoreEnv('MCP_READ_ONLY_MODE', ORIGINAL_READ_ONLY);
    restoreEnv('ATTIO_MCP_TOOL_MODE', ORIGINAL_TOOL_MODE);
    vi.restoreAllMocks();
  });

  it('hides all dedicated delete tools from discovery and publishes disable_deletes=true in capabilities', () => {
    delete process.env.MCP_READ_ONLY_MODE;
    delete process.env.ATTIO_MCP_TOOL_MODE;
    process.env.MCP_DISABLE_DELETES = 'true';

    expect(isDeletesDisabled()).toBe(true);
    const advertised = getToolsListPayload().tools;
    const names = new Set(advertised.map((tool) => tool.name));

    for (const deleteTool of DELETE_ONLY_TOOL_NAMES) {
      expect(isDeleteOnlyTool(deleteTool)).toBe(true);
      expect(names.has(deleteTool)).toBe(false);
    }
    // Non-delete writes remain available
    expect(names.has('records_create')).toBe(true);
    expect(names.has('records_update')).toBe(true);
    expect(names.has('records_batch')).toBe(true);

    const manifest = getCapabilityManifest();
    expect(manifest.mode).toBe('full');
    expect(manifest.disable_deletes).toBe(true);
    expect(manifest.toolCount).toBe(advertised.length);
  });

  it('reads disableDeletes from request-local ClientContext without mutating process.env', async () => {
    delete process.env.MCP_DISABLE_DELETES;
    expect(isDeletesDisabled()).toBe(false);

    await runWithClientContext({ disableDeletes: true }, async () => {
      expect(isDeletesDisabled()).toBe(true);
      const manifest = getCapabilityManifest();
      expect(manifest.disable_deletes).toBe(true);
      expect(manifest.tools.some((t) => t.name === 'records_delete')).toBe(
        false
      );
    });

    expect(isDeletesDisabled()).toBe(false);
  });

  it('blocks dedicated delete tools and v1 delete aliases with PERMISSION_DENIED at dispatch', async () => {
    process.env.MCP_DISABLE_DELETES = '1';

    for (const toolName of [
      'records_delete',
      'delete_record',
      'list_entries_remove',
      'remove-record-from-list',
      'comments_delete',
      'views_delete',
      'meetings_delete',
      'call_recordings_delete',
    ]) {
      const result = await executeToolRequest({
        method: 'tools/call',
        params: {
          name: toolName,
          arguments: { resource_type: 'tasks', record_id: 'task-1' },
        },
      });
      expect(result.isError).toBe(true);
      const parsed = executionErrorSchema.parse(result.structuredContent);
      expect(parsed.error.code).toBe('PERMISSION_DENIED');
      expect(parsed.error.retryable).toBe(false);
      expect(parsed.error.message).toContain('MCP_DISABLE_DELETES');
    }
  });

  it('blocks delete sub-operations inside records_batch and list_entries_manage', async () => {
    process.env.MCP_DISABLE_DELETES = 'true';

    expect(() =>
      assertDeletesAllowed('records_batch', {
        resource_type: 'companies',
        operations: [
          { operation: 'update', record_data: { id: 'c1', name: 'Acme' } },
          { operation: 'delete', record_id: 'c2' },
        ],
      })
    ).toThrow(WriteGovernanceError);

    expect(() =>
      assertDeletesAllowed('records_batch', {
        resource_type: 'companies',
        operation_type: 'delete',
        record_ids: ['c1'],
      })
    ).toThrow(WriteGovernanceError);

    expect(() =>
      assertDeletesAllowed('list_entries_manage', {
        action: 'remove',
        listId: 'list-1',
        entryId: 'entry-1',
      })
    ).toThrow(WriteGovernanceError);

    // Non-delete batch/manage actions remain allowed
    expect(() =>
      assertDeletesAllowed('records_batch', {
        resource_type: 'companies',
        operations: [{ operation: 'create', record_data: { name: 'Acme' } }],
      })
    ).not.toThrow();
    expect(() =>
      assertDeletesAllowed('list_entries_manage', {
        action: 'add',
        listId: 'list-1',
        recordId: 'rec-1',
      })
    ).not.toThrow();
  });

  it('emits openWorldHint=false on static local tools and openWorldHint=true on Attio API tools', () => {
    delete process.env.MCP_DISABLE_DELETES;
    delete process.env.MCP_READ_ONLY_MODE;
    delete process.env.ATTIO_MCP_TOOL_MODE;

    const advertised = getToolsListPayload().tools;
    const byName = new Map(advertised.map((t) => [t.name, t]));

    for (const localTool of [
      'capabilities_get',
      'diagnostics_get',
      'aaa-health-check',
    ]) {
      expect(byName.get(localTool)?.annotations?.openWorldHint).toBe(false);
    }

    for (const remoteTool of [
      'records_search',
      'records_create',
      'records_delete',
      'lists_list',
      'notes_create',
    ]) {
      expect(byName.get(remoteTool)?.annotations?.openWorldHint).toBe(true);
    }
  });
});
