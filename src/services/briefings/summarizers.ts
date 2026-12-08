import { extractNoteFields } from '@/handlers/tool-configs/universal/core/utils/note-formatters.js';
import type { ThreadData } from '@/api/operations/threads.js';
import {
  MAX_COMMENT_PREVIEW_CHARS,
  MAX_DESCRIPTION_CHARS,
  MAX_MEETING_PARTICIPANTS,
  MAX_NOTE_PREVIEW_CHARS,
  MAX_TITLE_CHARS,
  type BriefCompanySummary,
  type BriefDealSummary,
  type BriefInteractionsSummary,
  type BriefMeetingSummary,
  type BriefNoteSummary,
  type BriefPersonSummary,
  type BriefThreadSummary,
} from '@/services/briefings/types.js';
import { truncateUntrustedText } from '@/services/briefings/helpers.js';

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object'
    ? (value as Record<string, unknown>)
    : {};
}

function firstEntry(
  values: Record<string, unknown>,
  key: string
): Record<string, unknown> | undefined {
  const raw = values[key];
  if (Array.isArray(raw) && raw.length > 0 && typeof raw[0] === 'object') {
    return raw[0] as Record<string, unknown>;
  }
  return undefined;
}

function firstStringValue(
  values: Record<string, unknown>,
  key: string,
  fields: readonly string[] = ['value', 'full_name', 'title']
): string | null {
  const raw = values[key];
  if (typeof raw === 'string' && raw.trim().length > 0) {
    return raw.trim();
  }
  const entry = firstEntry(values, key);
  if (!entry) return null;
  for (const field of fields) {
    const candidate = entry[field];
    if (typeof candidate === 'string' && candidate.trim().length > 0) {
      return candidate.trim();
    }
  }
  return null;
}

function extractStringArray(
  values: Record<string, unknown>,
  key: string,
  fields: readonly string[]
): string[] {
  const raw = values[key];
  if (!Array.isArray(raw)) return [];
  const results: string[] = [];
  for (const item of raw) {
    if (typeof item === 'string' && item.trim().length > 0) {
      results.push(item.trim());
      continue;
    }
    if (!item || typeof item !== 'object') continue;
    const obj = item as Record<string, unknown>;
    for (const field of fields) {
      const candidate = obj[field];
      if (typeof candidate === 'string' && candidate.trim().length > 0) {
        results.push(candidate.trim());
        break;
      }
      if (
        field === 'option' &&
        candidate &&
        typeof candidate === 'object' &&
        typeof (candidate as { title?: unknown }).title === 'string'
      ) {
        results.push((candidate as { title: string }).title.trim());
        break;
      }
    }
  }
  return results;
}

export function extractReferenceIds(
  values: Record<string, unknown>,
  key: string
): string[] {
  const raw = values[key];
  if (!Array.isArray(raw)) return [];
  const ids: string[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const obj = item as Record<string, unknown>;
    const candidate = obj.target_record_id ?? obj.record_id;
    if (typeof candidate === 'string' && candidate.trim().length > 0) {
      ids.push(candidate.trim());
    }
  }
  return [...new Set(ids)];
}

function extractLocation(values: Record<string, unknown>): string | null {
  const entry = firstEntry(values, 'primary_location');
  if (!entry) return null;
  const parts = [entry.locality, entry.region, entry.country_code].filter(
    (part): part is string => typeof part === 'string' && part.trim().length > 0
  );
  if (parts.length > 0) return parts.join(', ');
  return firstStringValue(values, 'primary_location', ['value', 'line_1']);
}

function extractRecordId(record: Record<string, unknown>): string {
  const idObj = asRecord(record.id);
  if (typeof idObj.record_id === 'string' && idObj.record_id.length > 0) {
    return idObj.record_id;
  }
  if (typeof record.record_id === 'string' && record.record_id.length > 0) {
    return record.record_id;
  }
  return 'unknown';
}

function extractCreatedAt(record: Record<string, unknown>): string | null {
  if (typeof record.created_at === 'string' && record.created_at.length > 0) {
    return record.created_at;
  }
  return firstStringValue(asRecord(record.values), 'created_at', ['value']);
}

function extractWebUrl(record: Record<string, unknown>): string | null {
  return typeof record.web_url === 'string' &&
    record.web_url.startsWith('https://')
    ? record.web_url
    : null;
}

function extractDaysInStage(values: Record<string, unknown>): number | null {
  const entry = firstEntry(values, 'stage');
  if (!entry || typeof entry.active_from !== 'string') return null;
  const ms = Date.parse(entry.active_from);
  if (Number.isNaN(ms)) return null;
  return Math.max(0, Math.floor((Date.now() - ms) / 86_400_000));
}

export function summarizeCompany(raw: unknown): BriefCompanySummary {
  const record = asRecord(raw);
  const values = asRecord(record.values);
  const name = firstStringValue(values, 'name') ?? 'Unnamed Company';
  const rawDesc = firstStringValue(values, 'description');
  const description = rawDesc
    ? truncateUntrustedText(rawDesc, MAX_DESCRIPTION_CHARS).text
    : null;
  const webUrl = extractWebUrl(record);

  return {
    record_id: extractRecordId(record),
    name: truncateUntrustedText(name, MAX_TITLE_CHARS).text,
    domains: extractStringArray(values, 'domains', ['domain', 'value']),
    description,
    categories: extractStringArray(values, 'categories', [
      'option',
      'title',
      'value',
    ]),
    location: extractLocation(values),
    created_at: extractCreatedAt(record),
    ...(webUrl ? { web_url: webUrl } : {}),
  };
}

export function summarizePerson(raw: unknown): BriefPersonSummary {
  const record = asRecord(raw);
  const values = asRecord(record.values);
  const name =
    firstStringValue(values, 'name', ['full_name', 'value']) ??
    'Unnamed Person';
  const companyEntry =
    firstEntry(values, 'company') ?? firstEntry(values, 'associated_company');
  const companyId =
    companyEntry && typeof companyEntry.target_record_id === 'string'
      ? companyEntry.target_record_id
      : null;
  const companyName =
    companyEntry && typeof companyEntry.target_record_name === 'string'
      ? companyEntry.target_record_name
      : companyEntry && typeof companyEntry.name === 'string'
        ? companyEntry.name
        : null;

  const linkedin = firstStringValue(values, 'linkedin', ['value', 'url']);
  const webUrl = extractWebUrl(record);

  return {
    record_id: extractRecordId(record),
    name: truncateUntrustedText(name, MAX_TITLE_CHARS).text,
    emails: extractStringArray(values, 'email_addresses', [
      'email_address',
      'value',
    ]),
    phones: extractStringArray(values, 'phone_numbers', [
      'phone_number',
      'original_phone_number',
      'value',
    ]),
    job_title: firstStringValue(values, 'job_title'),
    ...(linkedin ? { linkedin } : {}),
    company_name: companyName
      ? truncateUntrustedText(companyName, MAX_TITLE_CHARS).text
      : null,
    company_id: companyId,
    location: extractLocation(values),
    created_at: extractCreatedAt(record),
    ...(webUrl ? { web_url: webUrl } : {}),
  };
}

function extractDealStage(values: Record<string, unknown>): string | null {
  const entry = firstEntry(values, 'stage');
  if (!entry) return null;
  const status = asRecord(entry.status);
  if (typeof status.title === 'string' && status.title.trim().length > 0) {
    return status.title.trim();
  }
  const option = asRecord(entry.option);
  if (typeof option.title === 'string' && option.title.trim().length > 0) {
    return option.title.trim();
  }
  return firstStringValue(values, 'stage', ['title', 'value']);
}

function extractDealValue(
  values: Record<string, unknown>
): number | string | null {
  const entry = firstEntry(values, 'value');
  if (!entry) return null;
  if (typeof entry.currency_value === 'number') {
    const code =
      typeof entry.currency_code === 'string' ? entry.currency_code : '';
    return code ? `${entry.currency_value} ${code}` : entry.currency_value;
  }
  if (typeof entry.value === 'number' || typeof entry.value === 'string') {
    return entry.value;
  }
  return null;
}

function extractDealOwner(values: Record<string, unknown>): string | null {
  const entry = firstEntry(values, 'owner');
  if (!entry) return null;
  if (typeof entry.referenced_actor_id === 'string') {
    const actorType =
      typeof entry.referenced_actor_type === 'string'
        ? entry.referenced_actor_type
        : 'actor';
    return `${actorType}:${entry.referenced_actor_id}`;
  }
  return firstStringValue(values, 'owner', ['value', 'email_address']);
}

export function summarizeDeal(raw: unknown): BriefDealSummary {
  const record = asRecord(raw);
  const values = asRecord(record.values);
  const name = firstStringValue(values, 'name') ?? 'Unnamed Deal';

  const daysInStage = extractDaysInStage(values);
  const webUrl = extractWebUrl(record);

  return {
    record_id: extractRecordId(record),
    name: truncateUntrustedText(name, MAX_TITLE_CHARS).text,
    stage: extractDealStage(values),
    ...(daysInStage !== null ? { days_in_stage: daysInStage } : {}),
    value: extractDealValue(values),
    owner: extractDealOwner(values),
    associated_company_ids: extractReferenceIds(values, 'associated_company'),
    associated_people_ids: extractReferenceIds(values, 'associated_people'),
    created_at: extractCreatedAt(record),
    ...(webUrl ? { web_url: webUrl } : {}),
  };
}

export function summarizeNote(raw: Record<string, unknown>): BriefNoteSummary {
  const fields = extractNoteFields(raw);
  const title = truncateUntrustedText(fields.title, MAX_TITLE_CHARS).text;
  const body = truncateUntrustedText(fields.content, MAX_NOTE_PREVIEW_CHARS);
  return {
    note_id: fields.id,
    title,
    created_at: fields.timestamp,
    preview: body.text,
    truncated: body.truncated,
  };
}

export function summarizeThread(thread: ThreadData): BriefThreadSummary {
  const first = thread.comments[0];
  const latest =
    thread.comments.length > 1
      ? thread.comments[thread.comments.length - 1]
      : undefined;

  return {
    thread_id: thread.thread_id,
    is_resolved: thread.is_resolved,
    comment_count: thread.comment_count,
    created_at: thread.created_at,
    opening_comment_preview: first
      ? truncateUntrustedText(
          first.content_plaintext,
          MAX_COMMENT_PREVIEW_CHARS
        ).text
      : null,
    latest_comment_preview: latest
      ? truncateUntrustedText(
          latest.content_plaintext,
          MAX_COMMENT_PREVIEW_CHARS
        ).text
      : null,
  };
}

function formatMeetingTime(
  time: { datetime: string } | { date: string }
): string {
  return 'datetime' in time ? time.datetime : time.date;
}

export function summarizeMeeting(meeting: {
  id: { meeting_id: string };
  title: string;
  start: { datetime: string } | { date: string };
  end: { datetime: string } | { date: string };
  is_all_day: boolean;
  participants: Array<{
    email_address: string | null;
    name?: string | null;
  }>;
}): BriefMeetingSummary {
  const participantLabels = meeting.participants
    .slice(0, MAX_MEETING_PARTICIPANTS)
    .map((p) => p.name || p.email_address || 'unknown');

  return {
    meeting_id: meeting.id.meeting_id,
    title: truncateUntrustedText(
      meeting.title || 'Untitled Meeting',
      MAX_TITLE_CHARS
    ).text,
    start: formatMeetingTime(meeting.start),
    end: formatMeetingTime(meeting.end),
    is_all_day: meeting.is_all_day,
    participant_count: meeting.participants.length,
    participants: participantLabels,
  };
}

function extractInteractionDate(
  values: Record<string, unknown>,
  key: string
): string | null {
  const entry = firstEntry(values, key);
  if (!entry || typeof entry.interacted_at !== 'string') return null;
  return entry.interacted_at;
}

export function extractInteractionsSummary(
  raw: unknown
): BriefInteractionsSummary {
  const values = asRecord(asRecord(raw).values);
  return {
    first_email: extractInteractionDate(values, 'first_email_interaction'),
    last_email: extractInteractionDate(values, 'last_email_interaction'),
    first_meeting: extractInteractionDate(values, 'first_calendar_interaction'),
    last_meeting: extractInteractionDate(values, 'last_calendar_interaction'),
    next_meeting: extractInteractionDate(values, 'next_calendar_interaction'),
    first_interaction: extractInteractionDate(values, 'first_interaction'),
    last_interaction: extractInteractionDate(values, 'last_interaction'),
    next_interaction: extractInteractionDate(values, 'next_interaction'),
  };
}
