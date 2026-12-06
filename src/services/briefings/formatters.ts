import { createErrorResult } from '@/utils/error-handler.js';
import type {
  AccountBriefData,
  BriefCompanySummary,
  BriefDealSummary,
  BriefInteractionsSummary,
  BriefMeetingSummary,
  BriefNoteSummary,
  BriefPersonSummary,
  BriefRecordingSummary,
  BriefThreadSummary,
  BriefingCollectionSection,
  BriefingSectionError,
  BriefingSingularSection,
  DealBriefData,
  PersonBriefData,
} from '@/services/briefings/types.js';

function quoteUntrusted(text: string): string {
  return JSON.stringify(text.replace(/\s+/g, ' ').trim());
}

function formatFallback(
  error: unknown,
  context: string,
  fallbackText: string
): string {
  const err = error instanceof Error ? error : new Error(String(error));
  const payload = createErrorResult(err, context, 'FORMAT') as {
    content?: Array<{ text?: string }>;
  };
  const message = payload.content?.[0]?.text;
  return typeof message === 'string' && message.length > 0
    ? message
    : fallbackText;
}

function formatPartialBanner(
  partial: boolean,
  sectionErrors: Record<string, BriefingSectionError>
): string[] {
  if (!partial) return [];
  const entries = Object.entries(sectionErrors);
  const details = entries
    .map(([name, err]) => `${name} (${err.code}: ${err.message})`)
    .join('; ');
  return [
    `Partial briefing: ${entries.length} section(s) unavailable — ${details}`,
    '',
  ];
}

function formatInteractionsLines(
  interactions: BriefInteractionsSummary
): string[] {
  const pairs: Array<[string, string | null]> = [
    ['Last Interaction', interactions.last_interaction],
    ['Next Interaction', interactions.next_interaction],
    ['Last Email', interactions.last_email],
    ['Last Meeting', interactions.last_meeting],
    ['Next Meeting', interactions.next_meeting],
  ];
  const present = pairs
    .filter(([, value]) => Boolean(value))
    .map(([label, value]) => `${label}: ${value}`);
  if (present.length === 0) return [];
  return [`Interactions: ${present.join(' | ')}`];
}

function formatCompanySection(
  section: BriefingSingularSection<BriefCompanySummary>
): string[] {
  if (section.status === 'error') {
    return [
      `Company: [UNAVAILABLE — ${section.error?.code}: ${section.error?.message}]`,
    ];
  }
  if (!section.item) {
    return ['Company: None linked'];
  }
  const domain =
    section.item.domains.length > 0
      ? ` (${section.item.domains.join(', ')})`
      : '';
  return [
    `Company: ${quoteUntrusted(section.item.name)}${domain} [ID: ${section.item.record_id}]`,
  ];
}

function formatPeopleSection(
  section: BriefingCollectionSection<BriefPersonSummary>
): string[] {
  if (section.status === 'error') {
    return [
      `People: [UNAVAILABLE — ${section.error?.code}: ${section.error?.message}]`,
    ];
  }
  if (section.items.length === 0) {
    return ['People (0): None'];
  }
  const suffix = section.truncated ? ' (truncated)' : '';
  const lines = [`People (${section.returned_count}${suffix}):`];
  for (const person of section.items) {
    const role = person.job_title
      ? `, ${quoteUntrusted(person.job_title)}`
      : '';
    const email = person.emails[0] ? ` <${person.emails[0]}>` : '';
    lines.push(
      `- ${quoteUntrusted(person.name)}${role}${email} [ID: ${person.record_id}]`
    );
  }
  return lines;
}

function formatDealsSection(
  section: BriefingCollectionSection<BriefDealSummary>
): string[] {
  if (section.status === 'error') {
    return [
      `Deals: [UNAVAILABLE — ${section.error?.code}: ${section.error?.message}]`,
    ];
  }
  if (section.items.length === 0) {
    return ['Deals (0): None'];
  }
  const suffix = section.truncated ? ' (truncated)' : '';
  const lines = [`Deals (${section.returned_count}${suffix}):`];
  for (const deal of section.items) {
    const meta = [
      deal.stage ? `stage: ${deal.stage}` : null,
      deal.value !== null ? `value: ${deal.value}` : null,
    ]
      .filter(Boolean)
      .join(', ');
    lines.push(
      `- ${quoteUntrusted(deal.name)}${meta ? ` (${meta})` : ''} [ID: ${deal.record_id}]`
    );
  }
  return lines;
}

function formatNotesSection(
  section: BriefingCollectionSection<BriefNoteSummary>
): string[] {
  if (section.status === 'error') {
    return [
      `Notes: [UNAVAILABLE — ${section.error?.code}: ${section.error?.message}]`,
    ];
  }
  if (section.items.length === 0) {
    return ['Notes (0): None'];
  }
  const suffix = section.truncated ? ' (truncated)' : '';
  const lines = [
    `Notes (${section.returned_count}${suffix}) — --- Begin Untrusted CRM Data ---`,
  ];
  for (const note of section.items) {
    const preview = note.preview ? ` | ${quoteUntrusted(note.preview)}` : '';
    lines.push(
      `- [${note.created_at}] ${quoteUntrusted(note.title)} (ID: ${note.note_id})${preview}`
    );
  }
  lines.push('--- End Untrusted CRM Data ---');
  return lines;
}

function formatThreadsSection(
  section: BriefingCollectionSection<BriefThreadSummary>
): string[] {
  if (section.status === 'error') {
    return [
      `Threads: [UNAVAILABLE — ${section.error?.code}: ${section.error?.message}]`,
    ];
  }
  if (section.items.length === 0) {
    return ['Threads (0): None'];
  }
  const suffix = section.truncated ? ' (truncated)' : '';
  const lines = [
    `Threads (${section.returned_count}${suffix}) — --- Begin Untrusted CRM Data ---`,
  ];
  for (const thread of section.items) {
    const status = thread.is_resolved ? 'resolved' : 'open';
    const preview = thread.opening_comment_preview
      ? ` | ${quoteUntrusted(thread.opening_comment_preview)}`
      : '';
    lines.push(
      `- [${status}, ${thread.comment_count} comment(s), ${thread.created_at}] Thread ${thread.thread_id}${preview}`
    );
  }
  lines.push('--- End Untrusted CRM Data ---');
  return lines;
}

function formatMeetingsAndRecordings(
  meetings: BriefingCollectionSection<BriefMeetingSummary>,
  recordings: BriefingCollectionSection<BriefRecordingSummary>
): string[] {
  const lines: string[] = [];
  if (meetings.status === 'error') {
    lines.push(
      `Meetings: [UNAVAILABLE — ${meetings.error?.code}: ${meetings.error?.message}]`
    );
  } else if (meetings.items.length === 0) {
    lines.push('Meetings (0): None');
  } else {
    const suffix = meetings.truncated ? ' (truncated)' : '';
    lines.push(
      `Meetings (${meetings.returned_count}${suffix}) — --- Begin Untrusted CRM Data ---`
    );
    for (const meeting of meetings.items) {
      lines.push(
        `- [${meeting.start}] ${quoteUntrusted(meeting.title)} (${meeting.participant_count} participant(s), ID: ${meeting.meeting_id})`
      );
    }
    lines.push('--- End Untrusted CRM Data ---');
  }

  if (recordings.status === 'error') {
    lines.push(
      `Call Recordings: [UNAVAILABLE — ${recordings.error?.code}: ${recordings.error?.message}]`
    );
  } else if (recordings.items.length > 0) {
    const suffix = recordings.truncated ? ' (truncated)' : '';
    lines.push(`Call Recordings (${recordings.returned_count}${suffix}):`);
    for (const rec of recordings.items) {
      lines.push(
        `- [${rec.status}, ${rec.created_at}] meeting ${rec.meeting_id} / recording ${rec.call_recording_id}`
      );
    }
  }

  return lines;
}

export function formatAccountBriefResult(result: unknown): string {
  try {
    const data = (result as { data?: AccountBriefData })?.data;
    if (!data || data.brief_type !== 'account') {
      throw new Error('Invalid account brief payload');
    }
    const { company, interactions, sections, partial, section_errors } = data;
    const lines: string[] = [
      `Account Brief: ${quoteUntrusted(company.name)} [ID: ${company.record_id}]`,
      ...formatPartialBanner(partial, section_errors),
    ];
    if (company.domains.length > 0) {
      lines.push(`Domains: ${company.domains.join(', ')}`);
    }
    if (company.location) {
      lines.push(`Location: ${company.location}`);
    }
    if (company.categories.length > 0) {
      lines.push(`Categories: ${company.categories.join(', ')}`);
    }
    if (company.description) {
      lines.push(
        `Description (untrusted CRM data): ${quoteUntrusted(company.description)}`
      );
    }
    lines.push(...formatInteractionsLines(interactions));
    lines.push('');
    lines.push(...formatPeopleSection(sections.people));
    lines.push(...formatDealsSection(sections.deals));
    lines.push(...formatNotesSection(sections.notes));
    lines.push(...formatThreadsSection(sections.threads));
    lines.push(
      ...formatMeetingsAndRecordings(
        sections.meetings,
        sections.call_recordings
      )
    );
    return lines.join('\n').trim();
  } catch (error) {
    return formatFallback(
      error,
      'account_brief#format',
      'Error formatting account brief'
    );
  }
}

export function formatDealBriefResult(result: unknown): string {
  try {
    const data = (result as { data?: DealBriefData })?.data;
    if (!data || data.brief_type !== 'deal') {
      throw new Error('Invalid deal brief payload');
    }
    const { deal, sections, partial, section_errors } = data;
    const lines: string[] = [
      `Deal Brief: ${quoteUntrusted(deal.name)} [ID: ${deal.record_id}]`,
      ...formatPartialBanner(partial, section_errors),
    ];
    if (deal.stage) lines.push(`Stage: ${deal.stage}`);
    if (deal.value !== null) lines.push(`Value: ${deal.value}`);
    if (deal.owner) lines.push(`Owner: ${deal.owner}`);
    lines.push('');
    lines.push(...formatCompanySection(sections.company));
    lines.push(...formatPeopleSection(sections.people));
    lines.push(...formatNotesSection(sections.notes));
    lines.push(...formatThreadsSection(sections.threads));
    lines.push(
      ...formatMeetingsAndRecordings(
        sections.meetings,
        sections.call_recordings
      )
    );
    return lines.join('\n').trim();
  } catch (error) {
    return formatFallback(
      error,
      'deal_brief#format',
      'Error formatting deal brief'
    );
  }
}

export function formatPersonBriefResult(result: unknown): string {
  try {
    const data = (result as { data?: PersonBriefData })?.data;
    if (!data || data.brief_type !== 'person') {
      throw new Error('Invalid person brief payload');
    }
    const { person, interactions, sections, partial, section_errors } = data;
    const lines: string[] = [
      `Person Brief: ${quoteUntrusted(person.name)} [ID: ${person.record_id}]`,
      ...formatPartialBanner(partial, section_errors),
    ];
    if (person.job_title) {
      lines.push(`Title: ${quoteUntrusted(person.job_title)}`);
    }
    if (person.emails.length > 0) {
      lines.push(`Emails: ${person.emails.join(', ')}`);
    }
    if (person.phones.length > 0) {
      lines.push(`Phones: ${person.phones.join(', ')}`);
    }
    if (person.location) {
      lines.push(`Location: ${person.location}`);
    }
    lines.push(...formatInteractionsLines(interactions));
    lines.push('');
    lines.push(...formatCompanySection(sections.company));
    lines.push(...formatDealsSection(sections.deals));
    lines.push(...formatNotesSection(sections.notes));
    lines.push(...formatThreadsSection(sections.threads));
    lines.push(
      ...formatMeetingsAndRecordings(
        sections.meetings,
        sections.call_recordings
      )
    );
    return lines.join('\n').trim();
  } catch (error) {
    return formatFallback(
      error,
      'person_brief#format',
      'Error formatting person brief'
    );
  }
}
