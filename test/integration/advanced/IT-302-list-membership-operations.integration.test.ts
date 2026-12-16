/** IT-302: List membership tools against run-owned company and list fixtures. */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { CallToolResultSchema } from '@modelcontextprotocol/core';
import type { CallToolRequest } from '@modelcontextprotocol/server';
import { getAttioClient } from '@/api/attio-client.js';
import { executeToolRequest } from '@/handlers/tools/dispatcher.js';
import { createCompany } from '@/objects/companies/index.js';
import { getListEntries } from '@/objects/lists/entries.js';
import { IntegrationFixtures } from '@test/utils/integration-fixtures.js';
import { shouldRunIntegrationTests } from '@test/utils/integration-guards.js';

describe.skipIf(!shouldRunIntegrationTests())(
  'IT-302: List membership operations',
  () => {
    let fixtures: IntegrationFixtures;
    let testListId: string;
    let testRecordId: string;
    beforeAll(async () => {
      fixtures = new IntegrationFixtures(getAttioClient());
      const company = await fixtures.create('company', (name) =>
        createCompany({ name })
      );
      testRecordId = company.id.record_id;
      // Share the single full-access company list across integration suites so
      // live CI fits within Attio's Free-plan 3-list limit.
      const list = await fixtures.reusableList('full_access_companies', {
        parent_object: 'companies',
        workspace_access: 'full-access',
      });
      testListId = list.id.list_id;
    }, 30000);
    // Attio removes the owned company's entries when the record is deleted.
    afterAll(async () => {
      await fixtures?.cleanup();
    }, 30000);

    // records_update no longer accepts list_memberships; use the maintained tool.
    const request = (
      overrides: Record<string, unknown> = {}
    ): CallToolRequest => ({
      method: 'tools/call',
      params: {
        name: 'list_entries_add',
        arguments: {
          listId: testListId,
          recordId: testRecordId,
          objectType: 'companies',
          ...overrides,
        },
      },
    });

    it.each([undefined, {}])(
      'IT-302.1: adds an owned membership with initial values %s',
      async (initialValues) => {
        const result = CallToolResultSchema.parse(
          await executeToolRequest(
            request(initialValues ? { initialValues } : {})
          )
        );
        expect(result.isError).toBeFalsy();
        const entries = await getListEntries(testListId);
        expect(entries).toEqual(
          expect.arrayContaining([
            expect.objectContaining({ parent_record_id: testRecordId }),
          ])
        );
      }
    );

    it.each(['recordId', 'objectType'])(
      'IT-302.2: rejects a missing %s without adding a membership',
      async (field) => {
        const entriesForRecord = async () =>
          (await getListEntries(testListId, 100))
            .filter((entry) => entry.parent_record_id === testRecordId)
            .map((entry) => entry.id?.entry_id)
            .sort();
        const before = await entriesForRecord();
        const result = CallToolResultSchema.parse(
          await executeToolRequest(request({ [field]: undefined }))
        );
        expect(result.isError).toBe(true);
        expect(await entriesForRecord()).toEqual(before);
      }
    );
  }
);
