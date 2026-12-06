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
import { isValidUUID } from '@/utils/validation/uuid-validation.js';
import { isValidEmail } from '@/utils/validation/email-validation.js';
import {
  BRIEFING_CONCURRENCY,
  BriefingReadError,
  UNTRUSTED_DATA_NOTICE,
  type AccountBriefData,
  type AccountBriefOptions,
  type BriefMeetingSummary,
  type BriefNoteSummary,
  type BriefPersonSummary,
  type BriefRecordingSummary,
  type BriefThreadSummary,
  type BriefingCollectionSection,
  type DealBriefData,
  type DealBriefOptions,
  type PersonBriefData,
  type PersonBriefOptions,
} from '@/services/briefings/types.js';
import {
  classifySectionError,
  collectSectionErrors,
  runBoundedTasks,
  runCollectionSection,
  runSingularSection,
} from '@/services/briefings/helpers.js';
import {
  extractInteractionsSummary,
  summarizeCompany,
  summarizeDeal,
  summarizeMeeting,
  summarizeNote,
  summarizePerson,
  summarizeThread,
} from '@/services/briefings/summarizers.js';

function assertRecordUuid(id: string, fieldName: string): string {
  const normalized = id.trim().toLowerCase();
  if (!isValidUUID(normalized)) {
    throw new BriefingReadError(
      400,
      `Invalid ${fieldName}: must be a valid Attio UUID.`
    );
  }
  return normalized;
}

async function fetchNotesSection(
  parentObject: 'companies' | 'deals' | 'people',
  recordId: string,
  cap: number
): Promise<BriefingCollectionSection<BriefNoteSummary>> {
  return runCollectionSection('notes', cap, async () => {
    const response = await listNotes({
      parent_object: parentObject,
      parent_record_id: recordId,
      limit: Math.min(cap + 1, 100),
    });
    const rawNotes = Array.isArray(response?.data) ? response.data : [];
    return {
      items: rawNotes.map((note) =>
        summarizeNote(note as unknown as Record<string, unknown>)
      ),
      truncated: rawNotes.length > cap,
    };
  });
}

async function fetchThreadsSection(
  object: 'companies' | 'deals' | 'people',
  recordId: string,
  cap: number
): Promise<BriefingCollectionSection<BriefThreadSummary>> {
  return runCollectionSection('threads', cap, async () => {
    const { data } = await listThreads({
      object,
      record_id: recordId,
      limit: Math.min(cap + 1, 50),
    });
    // Prioritize open threads ahead of resolved threads within the budget.
    const sorted = [...data].sort((a, b) => {
      if (a.is_resolved !== b.is_resolved) {
        return a.is_resolved ? 1 : -1;
      }
      return b.created_at.localeCompare(a.created_at);
    });
    return {
      items: sorted.map(summarizeThread),
      truncated: data.length > cap,
    };
  });
}

async function fetchMeetingsAndRecordings(
  linkedObject: 'companies' | 'deals' | 'people',
  recordId: string,
  cap: number,
  participantEmails?: string[]
): Promise<{
  meetings: BriefingCollectionSection<BriefMeetingSummary>;
  call_recordings: BriefingCollectionSection<BriefRecordingSummary>;
}> {
  if (cap <= 0) {
    const empty = {
      status: 'ok' as const,
      items: [],
      returned_count: 0,
      truncated: false,
    };
    return { meetings: { ...empty }, call_recordings: { ...empty } };
  }

  const validEmails = (participantEmails ?? []).filter((email) =>
    isValidEmail(email)
  );

  const meetings = await runCollectionSection('meetings', cap, async () => {
    const { data, pagination } = await readMeetings({
      linked_object: linkedObject,
      linked_record_id: recordId,
      ...(validEmails.length > 0
        ? { participants: validEmails.join(',') }
        : {}),
      sort: 'start_desc',
      limit: Math.min(cap + 1, 200),
    });
    return {
      items: data.map(summarizeMeeting),
      truncated: data.length > cap || Boolean(pagination.next_cursor),
    };
  });

  if (meetings.status === 'error') {
    return {
      meetings,
      call_recordings: {
        status: 'error',
        items: [],
        returned_count: 0,
        truncated: false,
        error: {
          code: meetings.error?.code ?? 'UPSTREAM_UNAVAILABLE',
          message:
            'Call recordings were not checked because the meetings lookup failed.',
          retryable: meetings.error?.retryable ?? true,
        },
      },
    };
  }

  if (meetings.items.length === 0) {
    return {
      meetings,
      call_recordings: {
        status: 'ok',
        items: [],
        returned_count: 0,
        truncated: false,
      },
    };
  }

  const recordingTasks = meetings.items.map((meeting) => async () => {
    const { data, pagination } = await readCallRecordings(meeting.meeting_id, {
      limit: 5,
    });
    return {
      items: data.map((rec) => ({
        meeting_id: rec.id.meeting_id,
        call_recording_id: rec.id.call_recording_id,
        status: rec.status,
        created_at: rec.created_at,
        web_url: rec.web_url,
      })),
      truncated: Boolean(pagination.next_cursor),
    };
  });

  const settled = await runBoundedTasks(
    recordingTasks.map((task) => async () => {
      try {
        return { ok: true as const, value: await task() };
      } catch (error) {
        return { ok: false as const, error };
      }
    }),
    BRIEFING_CONCURRENCY
  );

  const recordings: BriefRecordingSummary[] = [];
  let truncated = false;
  let firstError: unknown;

  for (const outcome of settled) {
    if (outcome.ok) {
      recordings.push(...outcome.value.items);
      if (outcome.value.truncated) truncated = true;
    } else if (firstError === undefined) {
      firstError = outcome.error;
    }
  }

  if (firstError !== undefined) {
    return {
      meetings,
      call_recordings: {
        status: 'error',
        items: recordings,
        returned_count: recordings.length,
        truncated,
        error: classifySectionError(firstError, 'call_recordings'),
      },
    };
  }

  return {
    meetings,
    call_recordings: {
      status: 'ok',
      items: recordings,
      returned_count: recordings.length,
      truncated,
    },
  };
}

export async function buildAccountBrief(
  options: AccountBriefOptions
): Promise<{ data: AccountBriefData }> {
  const companyId = assertRecordUuid(options.company_id, 'company_id');

  // Primary lookup must succeed; propagate 404/403/500 cleanly.
  const rawCompany = await getObjectRecord('companies', companyId);
  const company = summarizeCompany(rawCompany);
  const interactions = extractInteractionsSummary(rawCompany);

  const [people, deals, notes, threads, meetingBundle] =
    await runBoundedTasks<unknown>(
      [
        () =>
          runCollectionSection('people', options.max_people, async () => {
            const records = await searchPeopleByCompany(companyId);
            return {
              items: records.map(summarizePerson),
              truncated: records.length > options.max_people,
            };
          }),
        () =>
          runCollectionSection('deals', options.max_deals, async () => {
            const records = await searchDealsByCompany(companyId);
            return {
              items: records.map(summarizeDeal),
              truncated: records.length > options.max_deals,
            };
          }),
        () => fetchNotesSection('companies', companyId, options.max_notes),
        () => fetchThreadsSection('companies', companyId, options.max_threads),
        () =>
          fetchMeetingsAndRecordings(
            'companies',
            companyId,
            options.max_meetings
          ),
      ],
      BRIEFING_CONCURRENCY
    );

  const typedMeetings = meetingBundle as Awaited<
    ReturnType<typeof fetchMeetingsAndRecordings>
  >;

  const sections = {
    people: people as AccountBriefData['sections']['people'],
    deals: deals as AccountBriefData['sections']['deals'],
    notes: notes as AccountBriefData['sections']['notes'],
    threads: threads as AccountBriefData['sections']['threads'],
    meetings: typedMeetings.meetings,
    call_recordings: typedMeetings.call_recordings,
  };

  const section_errors = collectSectionErrors(sections);

  return {
    data: {
      brief_type: 'account',
      company,
      interactions,
      sections,
      partial: Object.keys(section_errors).length > 0,
      section_errors,
      untrusted_data_notice: UNTRUSTED_DATA_NOTICE,
      generated_at: new Date().toISOString(),
    },
  };
}

export async function buildDealBrief(
  options: DealBriefOptions
): Promise<{ data: DealBriefData }> {
  const dealId = assertRecordUuid(options.deal_id, 'deal_id');

  // Primary lookup must succeed; propagate 404/403/500 cleanly.
  const rawDeal = await getObjectRecord('deals', dealId);
  const deal = summarizeDeal(rawDeal);

  const primaryCompanyId = deal.associated_company_ids[0];
  const peopleIds = deal.associated_people_ids;

  const [companySection, peopleSection, notes, threads, meetingBundle] =
    await runBoundedTasks<unknown>(
      [
        () =>
          runSingularSection('company', async () => {
            if (!primaryCompanyId || !isValidUUID(primaryCompanyId)) {
              return null;
            }
            const rawCompany = await getObjectRecord(
              'companies',
              primaryCompanyId
            );
            return summarizeCompany(rawCompany);
          }),
        () =>
          runCollectionSection<BriefPersonSummary>(
            'people',
            options.max_people,
            async () => {
              const validIds = peopleIds.filter((id) => isValidUUID(id));
              const idsToFetch = validIds.slice(0, options.max_people);
              const fetched = await runBoundedTasks(
                idsToFetch.map(
                  (personId) => async () =>
                    summarizePerson(await getPersonDetails(personId))
                ),
                BRIEFING_CONCURRENCY
              );
              return {
                items: fetched,
                truncated: validIds.length > options.max_people,
              };
            }
          ),
        () => fetchNotesSection('deals', dealId, options.max_notes),
        () => fetchThreadsSection('deals', dealId, options.max_threads),
        () => fetchMeetingsAndRecordings('deals', dealId, options.max_meetings),
      ],
      BRIEFING_CONCURRENCY
    );

  const typedMeetings = meetingBundle as Awaited<
    ReturnType<typeof fetchMeetingsAndRecordings>
  >;

  const sections = {
    company: companySection as DealBriefData['sections']['company'],
    people: peopleSection as DealBriefData['sections']['people'],
    notes: notes as DealBriefData['sections']['notes'],
    threads: threads as DealBriefData['sections']['threads'],
    meetings: typedMeetings.meetings,
    call_recordings: typedMeetings.call_recordings,
  };

  const section_errors = collectSectionErrors(sections);

  return {
    data: {
      brief_type: 'deal',
      deal,
      sections,
      partial: Object.keys(section_errors).length > 0,
      section_errors,
      untrusted_data_notice: UNTRUSTED_DATA_NOTICE,
      generated_at: new Date().toISOString(),
    },
  };
}

export async function buildPersonBrief(
  options: PersonBriefOptions
): Promise<{ data: PersonBriefData }> {
  const personId = assertRecordUuid(options.person_id, 'person_id');

  // Primary lookup must succeed; propagate 404/403/500 cleanly.
  const rawPerson = await getPersonDetails(personId);
  const person = summarizePerson(rawPerson);
  const interactions = extractInteractionsSummary(rawPerson);

  const [companySection, deals, notes, threads, meetingBundle] =
    await runBoundedTasks<unknown>(
      [
        () =>
          runSingularSection('company', async () => {
            if (person.company_id && isValidUUID(person.company_id)) {
              const rawCompany = await getObjectRecord(
                'companies',
                person.company_id
              );
              return summarizeCompany(rawCompany);
            }
            const companies = await searchCompaniesByPeople(personId);
            return companies.length > 0 ? summarizeCompany(companies[0]) : null;
          }),
        () =>
          runCollectionSection('deals', options.max_deals, async () => {
            const records = await searchDealsByPerson(personId);
            return {
              items: records.map(summarizeDeal),
              truncated: records.length > options.max_deals,
            };
          }),
        () => fetchNotesSection('people', personId, options.max_notes),
        () => fetchThreadsSection('people', personId, options.max_threads),
        () =>
          fetchMeetingsAndRecordings(
            'people',
            personId,
            options.max_meetings,
            person.emails
          ),
      ],
      BRIEFING_CONCURRENCY
    );

  const typedMeetings = meetingBundle as Awaited<
    ReturnType<typeof fetchMeetingsAndRecordings>
  >;

  const sections = {
    company: companySection as PersonBriefData['sections']['company'],
    deals: deals as PersonBriefData['sections']['deals'],
    notes: notes as PersonBriefData['sections']['notes'],
    threads: threads as PersonBriefData['sections']['threads'],
    meetings: typedMeetings.meetings,
    call_recordings: typedMeetings.call_recordings,
  };

  const section_errors = collectSectionErrors(sections);

  return {
    data: {
      brief_type: 'person',
      person,
      interactions,
      sections,
      partial: Object.keys(section_errors).length > 0,
      section_errors,
      untrusted_data_notice: UNTRUSTED_DATA_NOTICE,
      generated_at: new Date().toISOString(),
    },
  };
}
