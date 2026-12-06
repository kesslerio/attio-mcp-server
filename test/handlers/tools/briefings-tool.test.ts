import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AjvJsonSchemaValidator } from '@modelcontextprotocol/sdk/validation/ajv';

vi.mock('@/objects/records/index.js', () => ({
  getObjectRecord: vi.fn(),
}));
vi.mock('@/objects/people/basic.js', () => ({
  getPersonDetails: vi.fn(),
}));
vi.mock('@/objects/people/index.js', () => ({
  searchPeopleByCompany: vi.fn(),
}));
vi.mock('@/objects/companies/index.js', () => ({
  searchCompaniesByPeople: vi.fn(),
}));
vi.mock('@/objects/deals/index.js', () => ({
  searchDealsByCompany: vi.fn(),
  searchDealsByPerson: vi.fn(),
}));
vi.mock('@/objects/notes.js', () => ({
  listNotes: vi.fn(),
}));
vi.mock('@/api/operations/threads.js', async (importOriginal) => {
  const actual =
    await importOriginal<typeof import('@/api/operations/threads.js')>();
  return {
    ...actual,
    listThreads: vi.fn(),
  };
});
vi.mock('@/api/operations/conversations.js', async (importOriginal) => {
  const actual =
    await importOriginal<typeof import('@/api/operations/conversations.js')>();
  return {
    ...actual,
    readMeetings: vi.fn(),
    readCallRecordings: vi.fn(),
  };
});

import { getObjectRecord } from '@/objects/records/index.js';
import { getPersonDetails } from '@/objects/people/basic.js';
import { searchPeopleByCompany } from '@/objects/people/index.js';
import { searchCompaniesByPeople } from '@/objects/companies/index.js';
import {
  searchDealsByCompany,
  searchDealsByPerson,
} from '@/objects/deals/index.js';
import { listNotes } from '@/objects/notes.js';
import { listThreads } from '@/api/operations/threads.js';
import {
  readCallRecordings,
  readMeetings,
} from '@/api/operations/conversations.js';
import { executeToolRequest } from '@/handlers/tools/dispatcher/core.js';
import { findToolConfig } from '@/handlers/tools/registry.js';

const COMPANY_ID = '550e8400-e29b-41d4-a716-446655440011';
const DEAL_ID = '550e8400-e29b-41d4-a716-446655440012';
const PERSON_ID = '550e8400-e29b-41d4-a716-446655440013';

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubEnv('ATTIO_MCP_TOOL_MODE', 'full');

  vi.mocked(getObjectRecord).mockImplementation(async (slug) => {
    if (slug === 'companies') {
      return {
        id: { record_id: COMPANY_ID },
        values: { name: [{ value: 'Beta Corp' }] },
      } as never;
    }
    return {
      id: { record_id: DEAL_ID },
      values: {
        name: [{ value: 'Beta Renewal' }],
        stage: [{ status: { title: 'Negotiation' } }],
      },
    } as never;
  });
  vi.mocked(getPersonDetails).mockResolvedValue({
    id: { record_id: PERSON_ID },
    values: { name: [{ full_name: 'Sam Patel' }] },
  } as never);
  vi.mocked(searchPeopleByCompany).mockResolvedValue([] as never);
  vi.mocked(searchCompaniesByPeople).mockResolvedValue([] as never);
  vi.mocked(searchDealsByCompany).mockResolvedValue([] as never);
  vi.mocked(searchDealsByPerson).mockResolvedValue([] as never);
  vi.mocked(listNotes).mockResolvedValue({ data: [] } as never);
  vi.mocked(listThreads).mockResolvedValue({ data: [] });
  vi.mocked(readMeetings).mockResolvedValue({
    data: [],
    pagination: { next_cursor: null },
  });
  vi.mocked(readCallRecordings).mockResolvedValue({
    data: [],
    pagination: { next_cursor: null },
  });
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe('briefing tools through executeToolRequest', () => {
  const validator = new AjvJsonSchemaValidator();

  it.each([
    ['account_brief', { company_id: COMPANY_ID }, 'Account Brief: "Beta Corp"'],
    ['deal_brief', { deal_id: DEAL_ID }, 'Deal Brief: "Beta Renewal"'],
    ['person_brief', { person_id: PERSON_ID }, 'Person Brief: "Sam Patel"'],
  ])(
    'executes %s with schema-validated structuredContent and companion prose',
    async (toolName, args, expectedHeading) => {
      const response = (await executeToolRequest({
        method: 'tools/call',
        params: { name: toolName, arguments: args },
      })) as {
        isError: boolean;
        structuredContent: Record<string, unknown>;
        content: Array<{ type: string; text: string }>;
      };

      expect(response.isError).toBe(false);
      expect(response.content).toHaveLength(2);
      expect(JSON.parse(response.content[0].text)).toEqual(
        response.structuredContent
      );
      expect(response.content[1].text).toContain(expectedHeading);

      const outputSchema = findToolConfig(toolName)?.toolConfig.outputSchema;
      expect(outputSchema).toBeDefined();
      expect(
        validator.getValidator(outputSchema!)(response.structuredContent).valid
      ).toBe(true);
    }
  );

  it('rejects invalid UUID and out-of-range caps with VALIDATION_ERROR before hitting Attio', async () => {
    const invalidUuid = (await executeToolRequest({
      method: 'tools/call',
      params: { name: 'account_brief', arguments: { company_id: 'bad-id' } },
    })) as {
      isError: boolean;
      structuredContent: { error: { code: string; retryable: boolean } };
    };

    expect(invalidUuid.isError).toBe(true);
    expect(invalidUuid.structuredContent.error).toMatchObject({
      code: 'VALIDATION_ERROR',
      retryable: false,
    });

    const outOfRangeCap = (await executeToolRequest({
      method: 'tools/call',
      params: {
        name: 'deal_brief',
        arguments: { deal_id: DEAL_ID, max_notes: 100 },
      },
    })) as {
      isError: boolean;
      structuredContent: { error: { code: string; retryable: boolean } };
    };

    expect(outOfRangeCap.isError).toBe(true);
    expect(outOfRangeCap.structuredContent.error).toMatchObject({
      code: 'VALIDATION_ERROR',
      retryable: false,
    });
    expect(getObjectRecord).not.toHaveBeenCalled();
  });

  it('returns NOT_FOUND when the primary record lookup returns 404', async () => {
    vi.mocked(getPersonDetails).mockRejectedValueOnce(
      Object.assign(new Error('Person not found'), { status: 404 })
    );

    const response = (await executeToolRequest({
      method: 'tools/call',
      params: { name: 'person_brief', arguments: { person_id: PERSON_ID } },
    })) as {
      isError: boolean;
      structuredContent: { error: { code: string; retryable: boolean } };
    };

    expect(response.isError).toBe(true);
    expect(response.structuredContent.error).toMatchObject({
      code: 'NOT_FOUND',
      retryable: false,
    });
  });

  it('omits companion prose when MCP_TEXT_RESULTS=false', async () => {
    vi.stubEnv('MCP_TEXT_RESULTS', 'false');

    const response = (await executeToolRequest({
      method: 'tools/call',
      params: { name: 'account_brief', arguments: { company_id: COMPANY_ID } },
    })) as {
      isError: boolean;
      content: Array<{ type: string; text: string }>;
    };

    expect(response.isError).toBe(false);
    expect(response.content).toHaveLength(1);
  });
});
