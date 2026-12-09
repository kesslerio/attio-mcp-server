/**
 * Unit tests for agent-readable list tool formatters (Issue #1193).
 *
 * Covers empty, single, multiple, paginated, and error/fallback formatting
 * across all 14 list tools, plus structuredContent preservation and prose
 * opt-out (MCP_TEXT_RESULTS=false).
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { listsToolConfigs } from '@/handlers/tool-configs/lists.js';
import {
  extractDisplayValue,
  formatFilteredListEntries,
  formatListCreate,
  formatListDetails,
  formatListEntriesPage,
  formatListEntryAdd,
  formatListEntryManage,
  formatListEntryRemove,
  formatListEntryUpdate,
  formatListMemberships,
  formatListsCollection,
  formatListUpdateConfiguration,
  redactIfSensitive,
} from '@/handlers/tool-configs/list-formatters.js';
import { buildStructuredToolResult } from '@/handlers/tools/result-contract.js';
import { ListMockFactory } from '@test/utils/mock-factories/ListMockFactory.js';
import type { AttioList, AttioListEntry } from '@/types/attio.js';
import type { ListMembership } from '@/types/list-types.js';

describe('list tool formatters (Issue #1193)', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  describe('lists_list (formatListsCollection)', () => {
    it('formats empty and nullish results', () => {
      expect(formatListsCollection([])).toBe('No lists found.');
      expect(formatListsCollection(null)).toBe('No lists found.');
      expect(formatListsCollection(undefined)).toBe('No lists found.');
    });

    it('formats a single list with slug, ID, object type, and entry count', () => {
      const list = ListMockFactory.create({
        id: { list_id: 'list-1' },
        title: 'Sales Pipeline',
        name: 'Sales Pipeline',
        object_slug: 'companies',
        entry_count: 1,
      });
      list.api_slug = 'sales-pipeline';

      const output = formatListsCollection([list]);
      expect(output).toContain('Found 1 list:');
      expect(output).toContain(
        '1. Sales Pipeline [companies] (slug: sales-pipeline, ID: list-1, 1 entry)'
      );
    });

    it('formats multiple lists concisely', () => {
      const first = ListMockFactory.create({
        id: { list_id: 'list-1' },
        title: 'Sales Pipeline',
        name: 'Sales Pipeline',
        object_slug: 'companies',
        entry_count: 42,
      });
      first.api_slug = 'sales-pipeline';

      const second = ListMockFactory.create({
        id: { list_id: 'list-2' },
        title: 'Recruiting',
        name: '',
        object_slug: 'people',
      });
      delete second.entry_count;

      const output = formatListsCollection([first, second]);
      expect(output).toContain('Found 2 lists:');
      expect(output).toContain(
        '1. Sales Pipeline [companies] (slug: sales-pipeline, ID: list-1, 42 entries)'
      );
      expect(output).toContain('2. Recruiting [people] (ID: list-2)');
    });

    it('handles throwing input gracefully via createErrorResult fallback', () => {
      const broken = new Proxy({} as AttioList, {
        get() {
          throw new Error('broken list getter');
        },
      });
      const output = formatListsCollection([broken]);
      expect(typeof output).toBe('string');
      expect(output.length).toBeGreaterThan(0);
    });
  });

  describe('lists_get (formatListDetails)', () => {
    it('formats missing list', () => {
      expect(formatListDetails(null)).toBe('List not found.');
      expect(formatListDetails(undefined)).toBe('List not found.');
    });

    it('formats list metadata, access, and attribute/option summary', () => {
      const list = ListMockFactory.create({
        id: { list_id: 'list-details-1' },
        title: 'Enterprise Deals',
        name: 'Enterprise Deals',
        description: 'Active enterprise sales pipeline',
        object_slug: 'companies',
        entry_count: 15,
        created_at: '2026-01-10T00:00:00Z',
      });
      list.api_slug = 'enterprise-deals';
      list.workspace_access = 'full-access';
      list.workspace_member_access = [
        { workspace_member_id: 'm-1', level: 'full-access' },
      ];
      list.attributes = [
        {
          api_slug: 'stage',
          type: 'status',
          statuses: [
            { title: 'Prospect' },
            { title: 'Qualified' },
            { title: 'Won' },
          ],
        },
        {
          api_slug: 'priority',
          type: 'select',
          options: [{ title: 'High' }, { title: 'Low' }],
        },
        { api_slug: 'notes', type: 'text' },
      ];

      const output = formatListDetails(list);
      expect(output).toContain('List: Enterprise Deals (ID: list-details-1)');
      expect(output).toContain('- API Slug: enterprise-deals');
      expect(output).toContain('- Parent Object: companies');
      expect(output).toContain(
        '- Description: Active enterprise sales pipeline'
      );
      expect(output).toContain('- Workspace Access: full-access');
      expect(output).toContain('- Member Access Rules: 1');
      expect(output).toContain('- Entries: 15');
      expect(output).toContain(
        '- Attributes (3): stage (status: Prospect, Qualified, Won), priority (select: High, Low), notes (text)'
      );
    });

    it('formats private workspace_access (null)', () => {
      const list = ListMockFactory.create({ id: { list_id: 'list-priv' } });
      list.workspace_access = null;
      const output = formatListDetails(list);
      expect(output).toContain('- Workspace Access: private (null)');
    });
  });

  describe('list_entries_list (formatListEntriesPage)', () => {
    it('formats empty results with listId and offset context', () => {
      expect(formatListEntriesPage([])).toBe('No entries found.');
      expect(
        formatListEntriesPage(
          {
            data: [],
            next_cursor: null,
            pagination: { supported: true, truncated: false },
          },
          { listId: 'list-1', offset: 20 }
        )
      ).toBe('No entries found in list list-1 (offset 20).');
    });

    it('formats single entry with parent record name and Attio wrapped values', () => {
      const entry: AttioListEntry = {
        id: { entry_id: 'entry-1' },
        list_id: 'list-1',
        parent_record_id: 'comp-1',
        parent_object: 'companies',
        record: {
          id: { record_id: 'comp-1' },
          object_slug: 'companies',
          values: { name: [{ value: 'Acme Corp' }] },
        },
        values: {
          stage: [{ status: { title: 'Demo Scheduling' } }],
          priority: [{ option: { title: 'High' } }],
          deal_value: [{ currency_value: 50000, currency_code: 'USD' }],
        },
      };

      const output = formatListEntriesPage([entry]);
      expect(output).toContain('Found 1 list entry:');
      expect(output).toContain(
        '1. Entry entry-1 | Parent: Acme Corp (companies: comp-1)'
      );
      expect(output).toContain('stage: Demo Scheduling');
      expect(output).toContain('priority: High');
      expect(output).toContain('deal_value: 50000 USD');
    });

    it('formats paginated envelope with next_cursor and offset range', () => {
      const entries = [
        ListMockFactory.createListEntry('list-1', 'rec-1'),
        ListMockFactory.createListEntry('list-1', 'rec-2'),
      ];
      const output = formatListEntriesPage(
        {
          data: entries,
          next_cursor: 'opaque-token-123',
          pagination: { supported: true, truncated: true },
        },
        { listId: 'list-1', offset: 20 }
      );
      expect(output).toContain(
        'Found 2 list entries (showing 21-22; more available via next_cursor):'
      );
    });

    it('formats final page without next_cursor as end of list', () => {
      const entries = [ListMockFactory.createListEntry('list-1', 'rec-1')];
      const output = formatListEntriesPage({
        data: entries,
        next_cursor: null,
        pagination: { supported: true, truncated: false },
      });
      expect(output).toContain('Found 1 list entry (end of list):');
    });
  });

  describe('list_entries_filter family (formatFilteredListEntries)', () => {
    const sampleEntry: AttioListEntry = {
      id: { entry_id: 'entry-10' },
      parent_record_id: 'comp-10',
      parent_object: 'companies',
      values: { stage: 'Qualified', priority: 'High' },
    };

    it('formats empty filter result with simple filter summary', () => {
      const output = formatFilteredListEntries([], {
        listId: 'list-1',
        attributeSlug: 'stage',
        condition: 'equals',
        value: 'Won',
      });
      expect(output).toBe(
        'Matched 0 list entries (filter: stage equals "Won").'
      );
    });

    it('formats Mode 2 (advanced) filter summary with OR/AND joiner', () => {
      const output = formatFilteredListEntries([sampleEntry], {
        listId: 'list-1',
        filters: {
          matchAny: true,
          filters: [
            {
              attribute: { slug: 'stage' },
              condition: 'equals',
              value: 'Qualified',
            },
            {
              attribute: { slug: 'priority' },
              condition: 'equals',
              value: 'High',
            },
          ],
        },
      });
      expect(output).toContain(
        'Matched 1 list entry (filter: stage equals "Qualified" OR priority equals "High"):'
      );
      expect(output).toContain('1. Entry entry-10');
    });

    it('formats Mode 3 (parent attribute) filter summary', () => {
      const output = formatFilteredListEntries([sampleEntry], {
        listId: 'list-1',
        parentObjectType: 'companies',
        parentAttributeSlug: 'categories',
        condition: 'contains',
        value: 'SaaS',
      });
      expect(output).toContain(
        'Matched 1 list entry (filter: companies.categories contains "SaaS"):'
      );
    });

    it('formats Mode 4 (parent UUID) filter summary with offset', () => {
      const output = formatFilteredListEntries([sampleEntry], {
        listId: 'list-1',
        parentRecordId: 'comp-10',
        offset: 10,
      });
      expect(output).toContain(
        'Matched 1 list entry (filter: parent_record_id = comp-10) [showing 11-11]:'
      );
    });
  });

  describe('list entry mutation formatters (add / update / remove / manage)', () => {
    const entry: AttioListEntry = {
      id: { entry_id: 'entry-42' },
      list_id: 'list-99',
      parent_record_id: 'comp-7',
      parent_object: 'companies',
      values: { stage: 'Prospect' },
    };

    it('formats add results and null fallback', () => {
      expect(formatListEntryAdd(null)).toBe('List entry was not created.');
      const output = formatListEntryAdd(entry, {
        listId: 'list-99',
        recordId: 'comp-7',
        objectType: 'companies',
      });
      expect(output).toContain('Added record to list:');
      expect(output).toContain('- Entry ID: entry-42');
      expect(output).toContain('- List ID: list-99');
      expect(output).toContain('- Parent Record: companies: comp-7');
      expect(output).toContain('- Values: stage: Prospect');
    });

    it('formats update results and null fallback', () => {
      expect(formatListEntryUpdate(null)).toBe('List entry was not updated.');
      const output = formatListEntryUpdate(entry, {
        listId: 'list-99',
        entryId: 'entry-42',
        attributes: { stage: 'Negotiation', priority: 'High' },
      });
      expect(output).toContain('Updated list entry:');
      expect(output).toContain('- Entry ID: entry-42');
      expect(output).toContain(
        '- Updated Values: stage: Negotiation, priority: High'
      );
    });

    it('formats remove results (success and failure)', () => {
      expect(
        formatListEntryRemove(true, { listId: 'list-99', entryId: 'entry-42' })
      ).toBe('Removed list entry entry-42 from list list-99.');
      expect(
        formatListEntryRemove(false, { listId: 'list-99', entryId: 'entry-42' })
      ).toBe('Failed to remove list entry entry-42 from list list-99.');
      expect(formatListEntryRemove(true)).toBe('Removed list entry.');
    });

    it('routes list_entries_manage across add, update, and remove modes', () => {
      expect(
        formatListEntryManage(true, { listId: 'list-1', entryId: 'entry-1' })
      ).toBe('Removed list entry entry-1 from list list-1.');
      expect(
        formatListEntryManage(entry, {
          listId: 'list-99',
          entryId: 'entry-42',
          attributes: { stage: 'Won' },
        })
      ).toContain('Updated list entry:');
      expect(
        formatListEntryManage(entry, {
          listId: 'list-99',
          recordId: 'comp-7',
          objectType: 'companies',
        })
      ).toContain('Added record to list:');
    });
  });

  describe('records_get_list_memberships (formatListMemberships)', () => {
    it('formats empty memberships', () => {
      expect(formatListMemberships([])).toBe('No list memberships found.');
      expect(formatListMemberships([], { recordId: 'rec-1' })).toBe(
        'No list memberships found for record rec-1.'
      );
    });

    it('formats single and multiple memberships with optional entry values', () => {
      const memberships: ListMembership[] = [
        {
          listId: 'list-1',
          listName: 'Sales Pipeline',
          entryId: 'entry-1',
          entryValues: { stage: 'Negotiation', priority: 'High' },
        },
        {
          listId: 'list-2',
          listName: 'Key Accounts',
          entryId: 'entry-2',
        },
      ];

      const single = formatListMemberships([memberships[0]]);
      expect(single).toContain('Found 1 list membership:');
      expect(single).toContain(
        '1. Sales Pipeline (List ID: list-1, Entry ID: entry-1) | stage: Negotiation, priority: High'
      );

      const multi = formatListMemberships(memberships, { recordId: 'rec-1' });
      expect(multi).toContain('Found 2 list memberships for record rec-1:');
      expect(multi).toContain(
        '2. Key Accounts (List ID: list-2, Entry ID: entry-2)'
      );
    });
  });

  describe('lists_create & lists_update_configuration', () => {
    it('formats committed create and dry-run preview', () => {
      expect(formatListCreate(null)).toBe('List was not created.');

      const committed = formatListCreate({
        list_id: 'list-new',
        name: 'Outbound Pipeline',
        parent_object: 'companies',
        fields_summary: {
          workspace_access: 'full-access',
          description: 'Q4 outbound',
        },
      });
      expect(committed).toContain('Created list "Outbound Pipeline":');
      expect(committed).toContain('- List ID: list-new');
      expect(committed).toContain('- Parent Object: companies');
      expect(committed).toContain('workspace_access: full-access');

      const preview = formatListCreate({
        list_id: 'dry-run-preview',
        name: 'Outbound Pipeline',
        parent_object: 'companies',
        fields_summary: {},
        dry_run: true,
      });
      expect(preview).toContain(
        'Dry-run preview — would create list "Outbound Pipeline":'
      );
    });

    it('formats committed update and dry-run preview', () => {
      expect(formatListUpdateConfiguration(null)).toBe(
        'List configuration was not updated.'
      );

      const committed = formatListUpdateConfiguration({
        list_id: 'list-1',
        name: 'Renamed Pipeline',
        parent_object: 'companies',
        fields_summary: { workspace_access: 'read-and-write' },
      });
      expect(committed).toContain('Updated list "Renamed Pipeline":');
      expect(committed).toContain('- List ID: list-1');
      expect(committed).toContain('workspace_access: read-and-write');

      const preview = formatListUpdateConfiguration(
        {
          list_id: 'list-1',
          name: 'Renamed Pipeline',
          parent_object: 'companies',
          fields_summary: {},
          dry_run: true,
        },
        { dry_run: true }
      );
      expect(preview).toContain(
        'Dry-run preview — would update list "Renamed Pipeline":'
      );
    });
  });

  describe('security, redaction, and value extraction', () => {
    it('redacts sensitive keys in entry values and config summaries', () => {
      const entry: AttioListEntry = {
        id: { entry_id: 'entry-sec' },
        values: {
          stage: 'Active',
          api_key: 'sk_live_should_not_appear',
          access_token: 'tok_secret_value',
        },
      };
      const output = formatListEntriesPage([entry]);
      expect(output).toContain('stage: Active');
      expect(output).toContain('api_key: [REDACTED]');
      expect(output).toContain('access_token: [REDACTED]');
      expect(output).not.toContain('sk_live_should_not_appear');
      expect(output).not.toContain('tok_secret_value');
      expect(redactIfSensitive('password', 'hunter2')).toBe('[REDACTED]');
    });

    it('extracts scalar strings from varied Attio field shapes', () => {
      expect(extractDisplayValue([{ status: { title: 'Won' } }])).toBe('Won');
      expect(extractDisplayValue([{ option: { title: 'Enterprise' } }])).toBe(
        'Enterprise'
      );
      expect(
        extractDisplayValue([{ currency_value: 1200, currency_code: 'EUR' }])
      ).toBe('1200 EUR');
      expect(extractDisplayValue(null)).toBeUndefined();
    });
  });

  describe('structuredContent preservation and prose opt-out (invariant P4)', () => {
    it('preserves validated structuredContent alongside human-readable prose and respects MCP_TEXT_RESULTS=false', () => {
      const list = ListMockFactory.create({
        id: { list_id: 'list-p4' },
        title: 'Pipeline P4',
        name: 'Pipeline P4',
        object_slug: 'companies',
      });

      const withProse = buildStructuredToolResult(
        listsToolConfigs.getLists,
        [list],
        {}
      );
      expect(withProse.isError).toBe(false);
      expect(withProse.structuredContent).toMatchObject({
        data: [{ id: { list_id: 'list-p4' } }],
        count: 1,
      });
      expect(withProse.content).toHaveLength(2);
      expect(JSON.parse(withProse.content[0].text as string)).toEqual(
        withProse.structuredContent
      );
      expect(withProse.content[1].text).toContain('Found 1 list:');
      expect(withProse.content[1].text).toContain('Pipeline P4');

      vi.stubEnv('MCP_TEXT_RESULTS', 'false');
      const withoutProse = buildStructuredToolResult(
        listsToolConfigs.getLists,
        [list],
        {}
      );
      expect(withoutProse.structuredContent).toEqual(
        withProse.structuredContent
      );
      expect(withoutProse.content).toHaveLength(1);
      expect(JSON.parse(withoutProse.content[0].text as string)).toEqual(
        withoutProse.structuredContent
      );
    });

    it('attaches human-readable formatResult to all 12 v3 list tool configs', () => {
      const configs = Object.values(listsToolConfigs);
      expect(configs).toHaveLength(12);
      for (const config of configs) {
        expect(typeof config.formatResult, config.name).toBe('function');
      }
    });
  });
});
