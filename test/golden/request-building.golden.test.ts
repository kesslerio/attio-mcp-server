/**
 * Golden request tests for the pure request-building core (#1447).
 *
 * Rule: mock ONLY the HTTP boundary (`AxiosInstance` methods via
 * `runWithClientContext`). Every filter translator, operator mapper,
 * attribute mapper, value transformer, and request payload builder executes
 * its real production implementation, and the exact outgoing Attio HTTP
 * request body is verified against checked-in golden snapshots.
 */

import { describe, it, expect, beforeEach, vi } from 'vitest';
import type { AxiosInstance } from 'axios';
import { runWithClientContext } from '@/api/client-context.js';
import { advancedSearchObject } from '@/api/operations/search.js';
import { createRecord, updateRecord } from '@/api/operations/crud.js';
import {
  transformRecordValues,
  clearAllCaches,
} from '@/services/value-transformer/index.js';
import { UniversalResourceType } from '@/handlers/tool-configs/universal/types.js';
import {
  FilterConditionType,
  ResourceType,
  type ListEntryFilters,
} from '@/types/attio.js';
import {
  mapFieldName,
  getValidTimestampFields,
  isValidTimestampField,
} from '@/utils/AttioFieldMapper.js';

interface RecordedRequest {
  method: 'GET' | 'POST' | 'PATCH';
  path: string;
  body?: unknown;
}

const ATTRIBUTE_FIXTURES: Record<string, unknown[]> = {
  companies: [
    { api_slug: 'name', title: 'Name', type: 'text', is_multiselect: false },
    {
      api_slug: 'domains',
      title: 'Domains',
      type: 'domain',
      is_multiselect: true,
    },
    {
      api_slug: 'categories',
      title: 'Categories',
      type: 'select',
      is_multiselect: true,
    },
    {
      api_slug: 'tier',
      title: 'Tier',
      type: 'select',
      is_multiselect: false,
    },
    {
      api_slug: 'employee_count',
      title: 'Employee Count',
      type: 'number',
      is_multiselect: false,
    },
  ],
  people: [
    {
      api_slug: 'name',
      title: 'Name',
      type: 'personal-name',
      is_multiselect: false,
    },
    {
      api_slug: 'email_addresses',
      title: 'Email Addresses',
      type: 'email-address',
      is_multiselect: true,
    },
    {
      api_slug: 'job_title',
      title: 'Job Title',
      type: 'text',
      is_multiselect: false,
    },
    {
      api_slug: 'company',
      title: 'Company',
      type: 'record-reference',
      is_multiselect: false,
      config: {
        record_reference: { allowed_objects: ['companies'] },
      },
    },
  ],
  deals: [
    { api_slug: 'name', title: 'Name', type: 'text', is_multiselect: false },
    {
      api_slug: 'stage',
      title: 'Stage',
      type: 'status',
      is_multiselect: false,
    },
    {
      api_slug: 'value',
      title: 'Value',
      type: 'currency',
      is_multiselect: false,
    },
    {
      api_slug: 'associated_company',
      title: 'Associated Company',
      type: 'record-reference',
      is_multiselect: false,
      config: {
        record_reference: { allowed_objects: ['companies'] },
      },
    },
  ],
};

const STATUS_OPTION_FIXTURES: Record<string, unknown[]> = {
  '/objects/deals/attributes/stage/statuses': [
    {
      id: { status_id: 'status-uuid-discovery' },
      title: 'Discovery',
      is_archived: false,
    },
    {
      id: { status_id: 'status-uuid-proposal' },
      title: 'Proposal Sent',
      is_archived: false,
    },
  ],
};

const SELECT_OPTION_FIXTURES: Record<string, unknown[]> = {
  '/objects/companies/attributes/tier/options': [
    {
      id: { option_id: 'opt-uuid-enterprise' },
      title: 'Enterprise',
      is_archived: false,
    },
    {
      id: { option_id: 'opt-uuid-growth' },
      title: 'Growth',
      is_archived: false,
    },
  ],
};

function createHttpBoundaryRecorder() {
  const requests: RecordedRequest[] = [];

  const client = {
    get: vi.fn(async (path: string) => {
      requests.push({ method: 'GET', path });

      if (STATUS_OPTION_FIXTURES[path]) {
        return { data: { data: STATUS_OPTION_FIXTURES[path] } };
      }
      if (SELECT_OPTION_FIXTURES[path]) {
        return { data: { data: SELECT_OPTION_FIXTURES[path] } };
      }

      const attrListMatch = path.match(/^\/objects\/([^/]+)\/attributes$/);
      if (attrListMatch) {
        const slug = attrListMatch[1];
        return { data: { data: ATTRIBUTE_FIXTURES[slug] ?? [] } };
      }

      const singleAttrMatch = path.match(
        /^\/objects\/([^/]+)\/attributes\/([^/]+)$/
      );
      if (singleAttrMatch) {
        const [, slug, attrSlug] = singleAttrMatch;
        const found = (ATTRIBUTE_FIXTURES[slug] ?? []).find(
          (a) => (a as { api_slug?: string }).api_slug === attrSlug
        );
        return {
          data: { data: found ?? { api_slug: attrSlug, type: 'text' } },
        };
      }

      return { data: { data: [] } };
    }),
    post: vi.fn(async (path: string, body: unknown) => {
      requests.push({ method: 'POST', path, body });
      if (path.endsWith('/records/query')) {
        return { data: { data: [] } };
      }
      return {
        data: {
          data: {
            id: {
              workspace_id: 'ws-golden',
              object_id: path.split('/')[2],
              record_id: '11111111-1111-4111-8111-111111111111',
            },
            values:
              (body as { data?: { values?: Record<string, unknown> } })?.data
                ?.values ?? {},
          },
        },
      };
    }),
    patch: vi.fn(async (path: string, body: unknown) => {
      requests.push({ method: 'PATCH', path, body });
      return {
        data: {
          data: {
            id: {
              workspace_id: 'ws-golden',
              object_id: path.split('/')[2],
              record_id: path.split('/')[4],
            },
            values:
              (body as { data?: { values?: Record<string, unknown> } })?.data
                ?.values ?? {},
          },
        },
      };
    }),
  } as unknown as AxiosInstance;

  (
    globalThis as { setTestApiClient?: (c: unknown) => void }
  ).setTestApiClient?.(client);

  return { client, requests };
}

describe('Golden request payloads (HTTP-boundary only)', () => {
  beforeEach(() => {
    clearAllCaches();
  });

  describe('search/filter request payloads', () => {
    it('builds exact Attio query body for companies compound AND filter', async () => {
      const { client, requests } = createHttpBoundaryRecorder();
      const filters: ListEntryFilters = {
        matchAny: false,
        filters: [
          {
            attribute: { slug: 'name' },
            condition: FilterConditionType.CONTAINS,
            value: 'Acme',
          },
          {
            attribute: { slug: 'employee_count' },
            condition: FilterConditionType.GREATER_THAN_OR_EQUALS,
            value: 50,
          },
          {
            attribute: { slug: 'domains' },
            condition: FilterConditionType.IS_NOT_EMPTY,
            value: true,
          },
        ],
      };

      await runWithClientContext({ apiKey: 'test-golden-key', client }, () =>
        advancedSearchObject(ResourceType.COMPANIES, filters, 25, 10)
      );

      const postReq = requests.find((r) => r.method === 'POST');
      expect(postReq).toMatchSnapshot();
    });

    it('builds exact Attio query body for people OR filter', async () => {
      const { client, requests } = createHttpBoundaryRecorder();
      const filters: ListEntryFilters = {
        matchAny: true,
        filters: [
          {
            attribute: { slug: 'email_addresses' },
            condition: FilterConditionType.CONTAINS,
            value: '@acme.com',
          },
          {
            attribute: { slug: 'job_title' },
            condition: FilterConditionType.STARTS_WITH,
            value: 'VP',
          },
        ],
      };

      await runWithClientContext({ apiKey: 'test-golden-key', client }, () =>
        advancedSearchObject(ResourceType.PEOPLE, filters, 15, 0)
      );

      const postReq = requests.find((r) => r.method === 'POST');
      expect(postReq).toMatchSnapshot();
    });

    it('builds exact Attio query body for deals numeric and status filter', async () => {
      const { client, requests } = createHttpBoundaryRecorder();
      const filters: ListEntryFilters = {
        matchAny: false,
        filters: [
          {
            attribute: { slug: 'stage' },
            condition: FilterConditionType.EQUALS,
            value: 'Negotiation',
          },
          {
            attribute: { slug: 'value' },
            condition: FilterConditionType.GREATER_THAN_OR_EQUALS,
            value: 25000,
          },
          {
            attribute: { slug: 'value' },
            condition: FilterConditionType.LESS_THAN_OR_EQUALS,
            value: 100000,
          },
        ],
      };

      await runWithClientContext({ apiKey: 'test-golden-key', client }, () =>
        advancedSearchObject(ResourceType.DEALS, filters, 50, 0)
      );

      const postReq = requests.find((r) => r.method === 'POST');
      expect(postReq).toMatchSnapshot();
    });
  });

  describe('create request payloads', () => {
    it('builds exact Attio POST body for company create with multi-select and select transforms', async () => {
      const { client, requests } = createHttpBoundaryRecorder();

      await runWithClientContext(
        { apiKey: 'test-golden-key', client },
        async () => {
          const transformed = await transformRecordValues(
            {
              name: 'Acme Robotics',
              domains: ['acme-robotics.com'],
              categories: 'SaaS',
              tier: 'Enterprise',
            },
            {
              resourceType: UniversalResourceType.COMPANIES,
              operation: 'create',
            }
          );

          await createRecord({
            objectSlug: 'companies',
            attributes: transformed.data,
          });
        }
      );

      const postReq = requests.find(
        (r) => r.method === 'POST' && r.path === '/objects/companies/records'
      );
      expect(postReq).toMatchSnapshot();
    });

    it('builds exact Attio POST body for person create with record-reference transform', async () => {
      const { client, requests } = createHttpBoundaryRecorder();

      await runWithClientContext(
        { apiKey: 'test-golden-key', client },
        async () => {
          const transformed = await transformRecordValues(
            {
              name: 'Jane Doe',
              email_addresses: ['jane@acme-robotics.com'],
              job_title: 'Head of RevOps',
              company: '22222222-2222-4222-8222-222222222222',
            },
            {
              resourceType: UniversalResourceType.PEOPLE,
              operation: 'create',
            }
          );

          await createRecord({
            objectSlug: 'people',
            attributes: transformed.data,
          });
        }
      );

      const postReq = requests.find((r) => r.method === 'POST');
      expect(postReq).toMatchSnapshot();
    });

    it('builds exact Attio POST body for deal create with status UUID and company reference', async () => {
      const { client, requests } = createHttpBoundaryRecorder();

      await runWithClientContext(
        { apiKey: 'test-golden-key', client },
        async () => {
          const transformed = await transformRecordValues(
            {
              name: 'Acme Annual Expansion',
              stage: 'Qualified',
              value: 48000,
              associated_company: '22222222-2222-4222-8222-222222222222',
            },
            {
              resourceType: UniversalResourceType.DEALS,
              operation: 'create',
            }
          );

          await createRecord({
            objectSlug: 'deals',
            attributes: transformed.data,
          });
        }
      );

      const postReq = requests.find((r) => r.method === 'POST');
      expect(postReq).toMatchSnapshot();
    });
  });

  describe('update request payloads', () => {
    it('builds exact Attio PATCH body for company update', async () => {
      const { client, requests } = createHttpBoundaryRecorder();

      await runWithClientContext(
        { apiKey: 'test-golden-key', client },
        async () => {
          const transformed = await transformRecordValues(
            {
              categories: 'Enterprise Software',
              tier: 'Growth',
            },
            {
              resourceType: UniversalResourceType.COMPANIES,
              operation: 'update',
            }
          );

          await updateRecord({
            objectSlug: 'companies',
            recordId: '33333333-3333-4333-8333-333333333333',
            attributes: transformed.data,
          });
        }
      );

      const patchReq = requests.find((r) => r.method === 'PATCH');
      expect(patchReq).toMatchSnapshot();
    });

    it('builds exact Attio PATCH body for person update', async () => {
      const { client, requests } = createHttpBoundaryRecorder();

      await runWithClientContext(
        { apiKey: 'test-golden-key', client },
        async () => {
          const transformed = await transformRecordValues(
            {
              job_title: 'VP of Revenue Operations',
              company: '44444444-4444-4444-8444-444444444444',
            },
            {
              resourceType: UniversalResourceType.PEOPLE,
              operation: 'update',
            }
          );

          await updateRecord({
            objectSlug: 'people',
            recordId: '55555555-5555-4555-8555-555555555555',
            attributes: transformed.data,
          });
        }
      );

      const patchReq = requests.find((r) => r.method === 'PATCH');
      expect(patchReq).toMatchSnapshot();
    });

    it('builds exact Attio PATCH body for deal update', async () => {
      const { client, requests } = createHttpBoundaryRecorder();

      await runWithClientContext(
        { apiKey: 'test-golden-key', client },
        async () => {
          const transformed = await transformRecordValues(
            {
              stage: 'Negotiation',
              value: 64000,
            },
            {
              resourceType: UniversalResourceType.DEALS,
              operation: 'update',
            }
          );

          await updateRecord({
            objectSlug: 'deals',
            recordId: '66666666-6666-4666-8666-666666666666',
            attributes: transformed.data,
          });
        }
      );

      const patchReq = requests.find((r) => r.method === 'PATCH');
      expect(patchReq).toMatchSnapshot();
    });
  });

  describe('AttioFieldMapper contract', () => {
    it('maps deprecated, timestamp, system, and passthrough field names', () => {
      expect(mapFieldName('updated_at')).toBe('modified_at');
      expect(mapFieldName('update_date')).toBe('modified_at');
      expect(mapFieldName('last_updated')).toBe('modified_at');
      expect(mapFieldName('created')).toBe('created_at');
      expect(mapFieldName('modified')).toBe('modified_at');
      expect(mapFieldName('updated')).toBe('modified_at');
      expect(mapFieldName('interacted')).toBe('interacted_at');
      expect(mapFieldName('id')).toBe('record_id');
      expect(mapFieldName('workspace')).toBe('workspace_id');
      expect(mapFieldName('object')).toBe('object_id');
      expect(mapFieldName('custom_slug')).toBe('custom_slug');
    });

    it('returns resource-specific valid timestamp fields', () => {
      expect(getValidTimestampFields('companies')).toEqual([
        'created_at',
        'modified_at',
        'interacted_at',
      ]);
      expect(getValidTimestampFields('people')).toEqual([
        'created_at',
        'modified_at',
        'interacted_at',
      ]);
      expect(getValidTimestampFields('tasks')).toEqual([
        'created_at',
        'modified_at',
        'due_date',
        'completed_at',
      ]);
      expect(getValidTimestampFields('notes')).toEqual([
        'created_at',
        'modified_at',
      ]);
      expect(getValidTimestampFields('deals')).toEqual([
        'created_at',
        'modified_at',
      ]);
      expect(isValidTimestampField('due_date', 'tasks')).toBe(true);
      expect(isValidTimestampField('due_date', 'companies')).toBe(false);
    });
  });
});
