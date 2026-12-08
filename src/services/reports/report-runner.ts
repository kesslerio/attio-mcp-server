/**
 * Client-side aggregate reporting engine for `reports_run` (#1422).
 *
 * Computes count/sum/avg/min/max rollups with optional field or UTC date-bucket
 * grouping across any Attio standard object, custom object, or list via
 * paginated public REST v2 queries with score-aware 429 backoff and explicit
 * truncation honesty.
 */

import { z } from 'zod';
import { getLazyAttioClient } from '@/api/lazy-client.js';
import { executeScoreAwarePaginatedListRead } from '@/api/operations/list-backoff.js';
import { emitProgress } from '@/utils/mcp-progress.js';

export const REPORTS_DEFAULT_MAX_RECORDS = 500;
export const REPORTS_MAX_RECORDS_CAP = 2000;
export const REPORTS_PAGE_SIZE = 100;
export const REPORTS_DEFAULT_LIMIT_GROUPS = 50;
export const REPORTS_MAX_LIMIT_GROUPS = 200;

export class ReportRunError extends Error {
  readonly status: number;
  readonly statusCode: number;
  constructor(status: number, message: string) {
    super(message);
    this.name = 'ReportRunError';
    this.status = status;
    this.statusCode = status;
  }
}

export const reportMetricSchema = z.strictObject({
  op: z.enum(['count', 'sum', 'avg', 'min', 'max']),
  field: z
    .string()
    .trim()
    .min(1)
    .max(128)
    .optional()
    .describe(
      'Attribute slug to aggregate. Required for sum/avg/min/max; optional for count (counts non-null values when provided, or total records when omitted).'
    ),
  alias: z
    .string()
    .trim()
    .min(1)
    .max(64)
    .optional()
    .describe(
      'Optional output key for this metric (defaults to op or op_field).'
    ),
});

export const reportGroupBySchema = z.strictObject({
  field: z
    .string()
    .trim()
    .min(1)
    .max(128)
    .describe('Attribute slug to group by.'),
  bucket: z
    .enum(['day', 'week', 'month', 'quarter'])
    .optional()
    .describe('Optional UTC date bucket for date/timestamp fields.'),
});

export const reportRunInputSchema = z.strictObject({
  target_type: z
    .enum(['object', 'list'])
    .default('object')
    .describe('Whether target is an Attio object slug or a list ID/slug.'),
  target: z
    .string()
    .trim()
    .min(1)
    .max(128)
    .describe(
      'Object API slug (e.g. "deals", "companies", custom object slug) or list ID/slug.'
    ),
  filters: z
    .record(z.string(), z.unknown())
    .optional()
    .describe(
      'Optional Attio REST v2 filter object passed to the query endpoint.'
    ),
  metrics: z
    .array(reportMetricSchema)
    .min(1)
    .max(10)
    .describe('Aggregate metrics to compute (1 to 10).'),
  group_by: reportGroupBySchema
    .optional()
    .describe('Optional attribute (and optional UTC date bucket) to group by.'),
  max_records: z
    .number()
    .int()
    .min(1)
    .max(REPORTS_MAX_RECORDS_CAP)
    .default(REPORTS_DEFAULT_MAX_RECORDS)
    .describe(
      `Maximum records/entries to scan (default ${REPORTS_DEFAULT_MAX_RECORDS}, hard cap ${REPORTS_MAX_RECORDS_CAP}).`
    ),
  sort_by: z
    .string()
    .trim()
    .min(1)
    .max(64)
    .optional()
    .describe('Optional sort key: metric alias, "count", or "group".'),
  sort_order: z
    .enum(['asc', 'desc'])
    .default('desc')
    .describe('Sort direction for groups (default "desc").'),
  limit_groups: z
    .number()
    .int()
    .min(1)
    .max(REPORTS_MAX_LIMIT_GROUPS)
    .default(REPORTS_DEFAULT_LIMIT_GROUPS)
    .describe(
      `Maximum number of groups returned (default ${REPORTS_DEFAULT_LIMIT_GROUPS}, cap ${REPORTS_MAX_LIMIT_GROUPS}).`
    ),
});

export type ReportMetricSpec = z.infer<typeof reportMetricSchema>;
export type ReportGroupBySpec = z.infer<typeof reportGroupBySchema>;
export type ReportRunInput = z.infer<typeof reportRunInputSchema>;

export const reportGroupRowSchema = z.strictObject({
  group: z.string(),
  count: z.number().int().nonnegative(),
  metrics: z.record(z.string(), z.number().nullable()),
});

export const reportRunResultData = z.strictObject({
  target_type: z.enum(['object', 'list']),
  target: z.string(),
  scanned_count: z.number().int().nonnegative(),
  max_records: z.number().int().positive(),
  truncated: z.boolean(),
  has_more: z.boolean(),
  group_count: z.number().int().nonnegative(),
  total_groups: z.number().int().nonnegative(),
  groups_truncated: z.boolean(),
  totals: z.record(z.string(), z.number().nullable()),
  groups: z.array(reportGroupRowSchema),
});

export type ReportGroupRow = z.infer<typeof reportGroupRowSchema>;
export type ReportRunResultData = z.infer<typeof reportRunResultData>;

interface NormalizedMetric {
  op: ReportMetricSpec['op'];
  field?: string;
  key: string;
}

interface MetricAccumulator {
  count: number;
  sum: number;
  min: number;
  max: number;
}

interface GroupAccumulator {
  recordCount: number;
  metrics: Map<string, MetricAccumulator>;
}

const SAFE_TARGET_PATTERN = /^[A-Za-z0-9_-]+$/;

function assertValidTarget(target: string): void {
  if (!SAFE_TARGET_PATTERN.test(target)) {
    throw new ReportRunError(
      400,
      `Invalid target "${target}". Expected an Attio object slug or list ID/slug containing only letters, digits, underscores, or hyphens.`
    );
  }
}

function normalizeMetrics(
  metrics: readonly ReportMetricSpec[]
): NormalizedMetric[] {
  const seen = new Set<string>();
  return metrics.map((spec) => {
    if (spec.op !== 'count' && !spec.field) {
      throw new ReportRunError(
        400,
        `Metric "${spec.op}" requires a "field" attribute slug.`
      );
    }
    const baseKey =
      spec.alias ?? (spec.field ? `${spec.op}_${spec.field}` : spec.op);
    let key = baseKey;
    let suffix = 2;
    while (seen.has(key)) {
      key = `${baseKey}_${suffix++}`;
    }
    seen.add(key);
    return { op: spec.op, field: spec.field, key };
  });
}

function getFieldEntries(
  item: Record<string, unknown>,
  field: string,
  targetType: 'object' | 'list'
): unknown[] {
  const entryValues = item.entry_values as Record<string, unknown> | undefined;
  const recordValues = item.values as Record<string, unknown> | undefined;
  const raw =
    targetType === 'list'
      ? (entryValues?.[field] ?? recordValues?.[field])
      : recordValues?.[field];

  if (raw === undefined || raw === null) {
    return [];
  }
  return Array.isArray(raw) ? raw : [raw];
}

function parseFiniteNumber(value: unknown): number | null {
  if (typeof value === 'number') {
    return Number.isFinite(value) ? value : null;
  }
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (!trimmed) return null;
    const parsed = Number(trimmed);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

/** Extract a finite numeric value from an Attio attribute value object or primitive. */
export function extractNumericValue(
  item: Record<string, unknown>,
  field: string,
  targetType: 'object' | 'list'
): number | null {
  const entries = getFieldEntries(item, field, targetType);
  for (const entry of entries) {
    const direct = parseFiniteNumber(entry);
    if (direct !== null) return direct;
    if (entry && typeof entry === 'object' && !Array.isArray(entry)) {
      const obj = entry as Record<string, unknown>;
      for (const key of ['currency_value', 'value', 'number', 'amount']) {
        const candidate = parseFiniteNumber(obj[key]);
        if (candidate !== null) return candidate;
      }
    }
  }
  return null;
}

/** Extract a display/group string from an Attio attribute value object or primitive. */
export function extractRawGroupValue(
  item: Record<string, unknown>,
  field: string,
  targetType: 'object' | 'list'
): string | null {
  const entries = getFieldEntries(item, field, targetType);
  for (const entry of entries) {
    if (entry === null || entry === undefined) continue;
    if (
      typeof entry === 'string' ||
      typeof entry === 'number' ||
      typeof entry === 'boolean'
    ) {
      const s = String(entry).trim();
      if (s) return s;
      continue;
    }
    if (typeof entry === 'object' && !Array.isArray(entry)) {
      const obj = entry as Record<string, unknown>;
      const status = obj.status as Record<string, unknown> | undefined;
      if (typeof status?.title === 'string' && status.title.trim()) {
        return status.title.trim();
      }
      const option = obj.option as Record<string, unknown> | undefined;
      if (typeof option?.title === 'string' && option.title.trim()) {
        return option.title.trim();
      }
      for (const key of [
        'value',
        'full_name',
        'email_address',
        'domain',
        'referenced_actor_id',
        'target_record_id',
        'active_from',
      ]) {
        const v = obj[key];
        if (
          typeof v === 'string' ||
          typeof v === 'number' ||
          typeof v === 'boolean'
        ) {
          const s = String(v).trim();
          if (s) return s;
        }
      }
    }
  }
  return null;
}

/** Format an ISO/date string into a UTC bucket (`day`, `week`, `month`, `quarter`). */
export function formatUtcDateBucket(
  rawValue: string,
  bucket: NonNullable<ReportGroupBySpec['bucket']>
): string {
  const parsed = new Date(rawValue);
  if (Number.isNaN(parsed.getTime())) {
    return '(invalid_date)';
  }
  const year = parsed.getUTCFullYear();
  const month = parsed.getUTCMonth() + 1;
  const day = parsed.getUTCDate();
  const pad2 = (n: number) => String(n).padStart(2, '0');

  if (bucket === 'day') {
    return `${year}-${pad2(month)}-${pad2(day)}`;
  }
  if (bucket === 'month') {
    return `${year}-${pad2(month)}`;
  }
  if (bucket === 'quarter') {
    const q = Math.floor((month - 1) / 3) + 1;
    return `${year}-Q${q}`;
  }

  // ISO-8601 week in UTC
  const utcDate = new Date(Date.UTC(year, month - 1, day));
  const dayNum = utcDate.getUTCDay() || 7;
  utcDate.setUTCDate(utcDate.getUTCDate() + 4 - dayNum);
  const weekYear = utcDate.getUTCFullYear();
  const yearStart = new Date(Date.UTC(weekYear, 0, 1));
  const weekNo = Math.ceil(
    ((utcDate.getTime() - yearStart.getTime()) / 86_400_000 + 1) / 7
  );
  return `${weekYear}-W${pad2(weekNo)}`;
}

function createGroupAccumulator(
  metrics: readonly NormalizedMetric[]
): GroupAccumulator {
  const map = new Map<string, MetricAccumulator>();
  for (const m of metrics) {
    map.set(m.key, {
      count: 0,
      sum: 0,
      min: Number.POSITIVE_INFINITY,
      max: Number.NEGATIVE_INFINITY,
    });
  }
  return { recordCount: 0, metrics: map };
}

function recordItemIntoAccumulator(
  acc: GroupAccumulator,
  item: Record<string, unknown>,
  metrics: readonly NormalizedMetric[],
  targetType: 'object' | 'list'
): void {
  acc.recordCount += 1;
  for (const m of metrics) {
    const slot = acc.metrics.get(m.key)!;
    if (m.op === 'count') {
      if (!m.field) {
        slot.count += 1;
      } else {
        const hasVal =
          extractNumericValue(item, m.field, targetType) !== null ||
          extractRawGroupValue(item, m.field, targetType) !== null;
        if (hasVal) slot.count += 1;
      }
      continue;
    }

    const num = extractNumericValue(item, m.field!, targetType);
    if (num === null) continue;
    slot.count += 1;
    slot.sum += num;
    if (num < slot.min) slot.min = num;
    if (num > slot.max) slot.max = num;
  }
}

function roundMetric(value: number): number {
  return Math.round(value * 1_000_000) / 1_000_000;
}

function finalizeMetrics(
  acc: GroupAccumulator,
  metrics: readonly NormalizedMetric[]
): Record<string, number | null> {
  const out: Record<string, number | null> = {};
  for (const m of metrics) {
    const slot = acc.metrics.get(m.key)!;
    if (m.op === 'count') {
      out[m.key] = slot.count;
    } else if (slot.count === 0) {
      out[m.key] = null;
    } else if (m.op === 'sum') {
      out[m.key] = roundMetric(slot.sum);
    } else if (m.op === 'avg') {
      out[m.key] = roundMetric(slot.sum / slot.count);
    } else if (m.op === 'min') {
      out[m.key] = roundMetric(slot.min);
    } else {
      out[m.key] = roundMetric(slot.max);
    }
  }
  return out;
}

function sortGroupRows(
  rows: ReportGroupRow[],
  sortBy: string,
  sortOrder: 'asc' | 'desc'
): void {
  const dir = sortOrder === 'asc' ? 1 : -1;
  rows.sort((a, b) => {
    if (sortBy === 'group') {
      return a.group.localeCompare(b.group) * dir;
    }
    const av = sortBy === 'count' ? a.count : (a.metrics[sortBy] ?? null);
    const bv = sortBy === 'count' ? b.count : (b.metrics[sortBy] ?? null);
    if (av === null && bv === null) return a.group.localeCompare(b.group);
    if (av === null) return 1;
    if (bv === null) return -1;
    if (av !== bv) return (av - bv) * dir;
    return a.group.localeCompare(b.group);
  });
}

/**
 * Pure aggregation helper (exported for direct unit testing).
 */
export function aggregateReportItems(
  items: readonly Record<string, unknown>[],
  input: ReportRunInput,
  pagination: { truncated: boolean; has_more: boolean }
): ReportRunResultData {
  const metrics = normalizeMetrics(input.metrics);
  const totalAcc = createGroupAccumulator(metrics);
  const groupAccs = new Map<string, GroupAccumulator>();

  for (const item of items) {
    recordItemIntoAccumulator(totalAcc, item, metrics, input.target_type);
    if (input.group_by) {
      const raw = extractRawGroupValue(
        item,
        input.group_by.field,
        input.target_type
      );
      const groupKey =
        raw === null
          ? '(empty)'
          : input.group_by.bucket
            ? formatUtcDateBucket(raw, input.group_by.bucket)
            : raw;
      let bucketAcc = groupAccs.get(groupKey);
      if (!bucketAcc) {
        bucketAcc = createGroupAccumulator(metrics);
        groupAccs.set(groupKey, bucketAcc);
      }
      recordItemIntoAccumulator(bucketAcc, item, metrics, input.target_type);
    }
  }

  const allGroups: ReportGroupRow[] = Array.from(groupAccs.entries()).map(
    ([group, acc]) => ({
      group,
      count: acc.recordCount,
      metrics: finalizeMetrics(acc, metrics),
    })
  );

  const defaultSortKey = input.group_by?.bucket
    ? 'group'
    : (metrics[0]?.key ?? 'count');
  const sortBy = input.sort_by ?? defaultSortKey;
  sortGroupRows(allGroups, sortBy, input.sort_order);

  const totalGroups = allGroups.length;
  const groupsTruncated = totalGroups > input.limit_groups;
  const limitedGroups = groupsTruncated
    ? allGroups.slice(0, input.limit_groups)
    : allGroups;

  return {
    target_type: input.target_type,
    target: input.target,
    scanned_count: items.length,
    max_records: input.max_records,
    truncated: pagination.truncated,
    has_more: pagination.has_more,
    group_count: limitedGroups.length,
    total_groups: totalGroups,
    groups_truncated: groupsTruncated,
    totals: finalizeMetrics(totalAcc, metrics),
    groups: limitedGroups,
  };
}

/**
 * Execute a paginated client-side aggregate report against Attio REST v2.
 */
export async function runAggregateReport(
  input: ReportRunInput
): Promise<ReportRunResultData> {
  assertValidTarget(input.target);
  normalizeMetrics(input.metrics);

  const client = getLazyAttioClient();
  const endpoint =
    input.target_type === 'list'
      ? `/lists/${encodeURIComponent(input.target)}/entries/query`
      : `/objects/${encodeURIComponent(input.target)}/records/query`;

  const collected: Record<string, unknown>[] = [];
  let offset = 0;
  let hasMore = false;

  while (collected.length < input.max_records) {
    const remaining = input.max_records - collected.length;
    // Request 1 extra item when it fits within REPORTS_PAGE_SIZE so we know
    // definitively whether more records exist past max_records.
    const probeExtra = remaining < REPORTS_PAGE_SIZE ? 1 : 0;
    const requestLimit = Math.min(REPORTS_PAGE_SIZE, remaining + probeExtra);

    const page = await executeScoreAwarePaginatedListRead<
      Record<string, unknown>
    >(
      async (limit: number, pageOffset: number) => {
        const body: Record<string, unknown> = { limit, offset: pageOffset };
        if (input.filters && Object.keys(input.filters).length > 0) {
          body.filter = input.filters;
        }
        const response = await client.post(endpoint, body);
        const data = response?.data?.data;
        return Array.isArray(data) ? (data as Record<string, unknown>[]) : [];
      },
      {
        limit: requestLimit,
        offset,
        operationName: `reports_run:${input.target_type}:${input.target}`,
      }
    );

    if (page.length === 0) {
      hasMore = false;
      break;
    }

    if (collected.length + page.length > input.max_records) {
      collected.push(...page.slice(0, input.max_records - collected.length));
      hasMore = true;
      break;
    }

    collected.push(...page);
    offset += page.length;
    await emitProgress({
      progress: collected.length,
      total: input.max_records,
      message: `Scanned ${collected.length} ${input.target_type} record(s) from ${input.target}`,
    });

    if (page.length < requestLimit) {
      hasMore = false;
      break;
    }

    if (collected.length >= input.max_records) {
      // Filled max_records on an exact page boundary; conservatively report hasMore=true.
      hasMore = true;
      break;
    }
  }

  return aggregateReportItems(collected, input, {
    truncated: hasMore,
    has_more: hasMore,
  });
}
