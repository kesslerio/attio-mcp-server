/** IT-301: Live relationship and list traversal with run-owned records. */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { getAttioClient } from '@/api/attio-client.js';
import { UniversalResourceType } from '@/handlers/tool-configs/universal/types.js';
import { createCompany } from '@/objects/companies/index.js';
import { addRecordToList, getListEntries } from '@/objects/lists/entries.js';
import { QueryApiService } from '@/services/search/QueryApiService.js';
import type { AttioList, AttioSingleResponse, Person } from '@/types/attio.js';
import { createRelationshipQuery } from '@/utils/filters/index.js';
import { IntegrationFixtures } from '@test/utils/integration-fixtures.js';
import { shouldRunIntegrationTests } from '@test/utils/integration-guards.js';

const { COMPANIES, PEOPLE } = UniversalResourceType;

describe.skipIf(!shouldRunIntegrationTests())(
  'IT-301: Relationship filters',
  () => {
    let fixtures: IntegrationFixtures;
    let companyId: string;
    let personId: string;
    let unrelatedCompanyId: string;
    let unrelatedPersonId: string;
    let companyName: string;
    let companyList: AttioList;
    let peopleList: AttioList;

    async function createLinkedPerson(name: string, linkedCompanyId: string) {
      const response = await getAttioClient().post<AttioSingleResponse<Person>>(
        '/objects/people/records',
        {
          data: {
            values: {
              name: [{ first_name: name, last_name: '', full_name: name }],
              company: [
                { target_object: COMPANIES, target_record_id: linkedCompanyId },
              ],
            },
          },
        }
      );
      return response.data.data;
    }

    beforeAll(async () => {
      fixtures = new IntegrationFixtures(getAttioClient());
      const company = await fixtures.create('company', (name) => {
        companyName = name;
        return createCompany({ name });
      });
      companyId = company.id.record_id;
      const person = await fixtures.create('person', (name) =>
        createLinkedPerson(name, companyId)
      );
      personId = person.id.record_id;
      unrelatedCompanyId = (
        await fixtures.create('company', (name) => createCompany({ name }))
      ).id.record_id;
      unrelatedPersonId = (
        await fixtures.create('person', (name) =>
          createLinkedPerson(name, unrelatedCompanyId)
        )
      ).id.record_id;

      // Share the single full-access company list across integration suites so
      // live CI fits within Attio's Free-plan 3-list limit.
      companyList = await fixtures.reusableList('full_access_companies', {
        parent_object: COMPANIES,
        workspace_access: 'full-access',
      });
      peopleList = await fixtures.reusableList('relationship_people', {
        parent_object: PEOPLE,
        workspace_access: 'full-access',
      });
      await addRecordToList(companyList.id.list_id, companyId, COMPANIES);
      await addRecordToList(peopleList.id.list_id, personId, PEOPLE);
    }, 30000);

    afterAll(async () => {
      await fixtures?.cleanup();
    }, 30000);

    it('IT-301.1: finds people by the name of their linked company', async () => {
      const query = createRelationshipQuery({
        sourceObjectType: PEOPLE,
        targetObjectType: COMPANIES,
        targetAttribute: 'name',
        condition: 'equals',
        value: companyName,
      });
      const response = await getAttioClient().post<{ data: Person[] }>(
        '/objects/people/records/query',
        query
      );
      expect(response.data.data.map((record) => record.id.record_id)).toEqual([
        personId,
      ]);
    });

    it('IT-301.2: finds companies by their linked person ID', async () => {
      const page = await QueryApiService.searchByRelationship(
        COMPANIES,
        PEOPLE,
        personId
      );
      expect(page.data.map((record) => record.id.record_id)).toEqual([
        companyId,
      ]);
    });

    it('IT-301.3: finds the owned person in a people list', async () => {
      const entries = await getListEntries(peopleList.id.list_id, 100);
      const parents = entries.map((entry) => entry.parent_record_id);
      expect(parents).toContain(personId);
      expect(parents).not.toContain(unrelatedPersonId);
    });

    it('IT-301.4: finds the owned company in a company list', async () => {
      const entries = await getListEntries(companyList.id.list_id, 100);
      const parents = entries.map((entry) => entry.parent_record_id);
      expect(parents).toContain(companyId);
      expect(parents).not.toContain(unrelatedCompanyId);
    });

    it('IT-301.5: follows a company list membership to the linked person', async () => {
      const entries = await getListEntries(companyList.id.list_id, 100);
      const entry = entries.find((item) => item.parent_record_id === companyId);
      if (!entry) throw new Error('The owned list entry was not found');

      const page = await QueryApiService.searchByRelationship(
        PEOPLE,
        COMPANIES,
        entry.parent_record_id
      );
      expect(page.data.map((record) => record.id.record_id)).toEqual([
        personId,
      ]);
    });

    it('IT-301.6: follows a person list membership to the linked company', async () => {
      const entries = await getListEntries(peopleList.id.list_id, 100);
      const entry = entries.find((item) => item.parent_record_id === personId);
      if (!entry) throw new Error('The owned list entry was not found');

      const page = await QueryApiService.searchByRelationship(
        COMPANIES,
        PEOPLE,
        entry.parent_record_id
      );
      expect(page.data.map((record) => record.id.record_id)).toEqual([
        companyId,
      ]);
    });
  }
);
