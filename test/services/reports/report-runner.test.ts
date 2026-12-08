import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  aggregateReportItems,
  extractNumericValue,
  extractRawGroupValue,
  formatUtcDateBucket,
  reportRunInputSchema,
  reportRunResultData,
  runAggregateReport,
} from '@/services/reports/report-runner.js';
import * as lazyClientModule from '@/api/lazy-client.js';
import { executeToolRequest } from '@/handlers/tools/dispatcher/core.js';
import { getToolsListPayload } from '@/utils/mcp-discovery.js';

describe('reports_run aggregation engine (#1422)', () => {
  const ORIGINAL_READ_ONLY = process.env.MCP_READ_ONLY_MODE;

  beforeEach(() => {
    delete process.env.MCP_READ_ONLY_MODE;
  });

  afterEach(() => {
    if (ORIGINAL_READ_ONLY === undefined) {
      delete process.env.MCP_READ_ONLY_MODE;
    } else {
      process.env.MCP_READ_ONLY_MODE = ORIGINAL_READ_ONLY;
    }
    vi.restoreAllMocks();
  });

  it('extracts numeric and currency values across Attio attribute shapes', () => {
    expect(
      extractNumericValue(
        { values: { arr: [{ currency_value: 25000 }] } },
        'arr',
        'object'
      )
    ).toBe(25000);
    expect(
      extractNumericValue(
        { values: { seats: [{ value: '42' }] } },
        'seats',
        'object'
      )
    ).toBe(42);
    expect(
      extractNumericValue(
        { entry_values: { score: [{ number: 9.5 }] } },
        'score',
        'list'
      )
    ).toBe(9.5);
    expect(
      extractNumericValue(
        { values: { arr: [{ value: 'not-a-num' }] } },
        'arr',
        'object'
      )
    ).toBeNull();
  });

  it('extracts group keys from status, option, scalar, and missing fields', () => {
    expect(
      extractRawGroupValue(
        { values: { stage: [{ status: { title: 'Negotiation' } }] } },
        'stage',
        'object'
      )
    ).toBe('Negotiation');
    expect(
      extractRawGroupValue(
        { values: { tier: [{ option: { title: 'Enterprise' } }] } },
        'tier',
        'object'
      )
    ).toBe('Enterprise');
    expect(extractRawGroupValue({ values: {} }, 'stage', 'object')).toBeNull();
  });

  it('buckets timestamps in UTC across day, week, month, and quarter', () => {
    expect(formatUtcDateBucket('2026-07-15T23:30:00Z', 'day')).toBe(
      '2026-07-15'
    );
    expect(formatUtcDateBucket('2026-07-15T23:30:00Z', 'week')).toBe(
      '2026-W29'
    );
    expect(formatUtcDateBucket('2026-07-15T23:30:00Z', 'month')).toBe(
      '2026-07'
    );
    expect(formatUtcDateBucket('2026-07-15T23:30:00Z', 'quarter')).toBe(
      '2026-Q3'
    );
    expect(formatUtcDateBucket('not-a-date', 'month')).toBe('(invalid_date)');
  });

  it('computes count, sum, avg, min, max and group_by rollups accurately', () => {
    const deals = [
      {
        values: {
          stage: [{ status: { title: 'Closed Won' } }],
          value: [{ currency_value: 10000 }],
        },
      },
      {
        values: {
          stage: [{ status: { title: 'Closed Won' } }],
          value: [{ currency_value: 30000 }],
        },
      },
      {
        values: {
          stage: [{ status: { title: 'Discovery' } }],
          value: [{ currency_value: 5000 }],
        },
      },
      {
        values: {
          stage: [],
          value: [],
        },
      },
    ];

    const input = reportRunInputSchema.parse({
      target_type: 'object',
      target: 'deals',
      metrics: [
        { op: 'count', alias: 'n' },
        { op: 'sum', field: 'value', alias: 'total_arr' },
        { op: 'avg', field: 'value', alias: 'avg_arr' },
        { op: 'min', field: 'value', alias: 'min_arr' },
        { op: 'max', field: 'value', alias: 'max_arr' },
      ],
      group_by: { field: 'stage' },
      sort_by: 'total_arr',
      sort_order: 'desc',
    });

    const result = aggregateReportItems(deals, input, {
      truncated: false,
      has_more: false,
    });

    expect(reportRunResultData.parse(result)).toEqual(result);
    expect(result.scanned_count).toBe(4);
    expect(result.totals).toEqual({
      n: 4,
      total_arr: 45000,
      avg_arr: 15000,
      min_arr: 5000,
      max_arr: 30000,
    });
    expect(result.groups).toEqual([
      {
        group: 'Closed Won',
        count: 2,
        metrics: {
          n: 2,
          total_arr: 40000,
          avg_arr: 20000,
          min_arr: 10000,
          max_arr: 30000,
        },
      },
      {
        group: 'Discovery',
        count: 1,
        metrics: {
          n: 1,
          total_arr: 5000,
          avg_arr: 5000,
          min_arr: 5000,
          max_arr: 5000,
        },
      },
      {
        group: '(empty)',
        count: 1,
        metrics: {
          n: 1,
          total_arr: null,
          avg_arr: null,
          min_arr: null,
          max_arr: null,
        },
      },
    ]);
  });

  it('handles empty result sets cleanly with null numeric aggregates', () => {
    const input = reportRunInputSchema.parse({
      target: 'deals',
      metrics: [
        { op: 'count' },
        { op: 'sum', field: 'value' },
        { op: 'avg', field: 'value' },
      ],
    });
    const result = aggregateReportItems([], input, {
      truncated: false,
      has_more: false,
    });
    expect(result.scanned_count).toBe(0);
    expect(result.totals).toEqual({
      count: 0,
      sum_value: null,
      avg_value: null,
    });
    expect(result.groups).toEqual([]);
  });

  it('paginates with explicit truncated/has_more honesty when max_records cap is hit', async () => {
    const post = vi
      .fn()
      .mockImplementation(
        (_url: string, body: { limit: number; offset: number }) => {
          // Simulate 5 total records in Attio while max_records=3
          const all = [10, 20, 30, 40, 50].map((v) => ({
            values: { amount: [{ value: v }] },
          }));
          return Promise.resolve({
            data: { data: all.slice(body.offset, body.offset + body.limit) },
          });
        }
      );
    vi.spyOn(lazyClientModule, 'getLazyAttioClient').mockReturnValue({
      post,
    } as never);

    const input = reportRunInputSchema.parse({
      target_type: 'object',
      target: 'deals',
      metrics: [{ op: 'sum', field: 'amount', alias: 'total' }],
      max_records: 3,
    });

    const result = await runAggregateReport(input);
    expect(result.scanned_count).toBe(3);
    expect(result.truncated).toBe(true);
    expect(result.has_more).toBe(true);
    expect(result.totals.total).toBe(60);
    expect(post).toHaveBeenCalledWith(
      '/objects/deals/records/query',
      expect.objectContaining({ limit: 4, offset: 0 })
    );
  });

  it('supports list target_type via /lists/{target}/entries/query and dispatches in MCP_READ_ONLY_MODE', async () => {
    process.env.MCP_READ_ONLY_MODE = 'true';

    const tools = getToolsListPayload().tools;
    const reportsTool = tools.find((t) => t.name === 'reports_run');
    expect(reportsTool).toBeDefined();
    expect(reportsTool?.annotations?.readOnlyHint).toBe(true);
    expect(reportsTool?.annotations?.destructiveHint).toBe(false);
    expect(reportsTool?.annotations?.openWorldHint).toBe(true);

    const post = vi.fn().mockResolvedValue({
      data: {
        data: [
          {
            entry_values: {
              stage: [{ status: { title: 'Qualified' } }],
              arr: [{ currency_value: 12000 }],
            },
          },
        ],
      },
    });
    vi.spyOn(lazyClientModule, 'getLazyAttioClient').mockReturnValue({
      post,
    } as never);

    const response = await executeToolRequest({
      method: 'tools/call',
      params: {
        name: 'reports_run',
        arguments: {
          target_type: 'list',
          target: 'prospecting_list',
          metrics: [
            { op: 'count', alias: 'entries' },
            { op: 'sum', field: 'arr', alias: 'pipeline' },
          ],
          group_by: { field: 'stage' },
        },
      },
    });

    expect(response.isError).toBe(false);
    expect(post).toHaveBeenCalledWith(
      '/lists/prospecting_list/entries/query',
      expect.objectContaining({ offset: 0 })
    );
    const structured = response.structuredContent as {
      data: { totals: Record<string, number | null>; truncated: boolean };
    };
    expect(structured.data.totals).toEqual({ entries: 1, pipeline: 12000 });
    expect(structured.data.truncated).toBe(false);
  });

  it('rejects non-count metrics missing field and invalid target slugs', async () => {
    const missingFieldRes = await executeToolRequest({
      method: 'tools/call',
      params: {
        name: 'reports_run',
        arguments: {
          target: 'deals',
          metrics: [{ op: 'sum' }],
        },
      },
    });
    expect(missingFieldRes.isError).toBe(true);

    const badTargetRes = await executeToolRequest({
      method: 'tools/call',
      params: {
        name: 'reports_run',
        arguments: {
          target: '../secrets',
          metrics: [{ op: 'count' }],
        },
      },
    });
    expect(badTargetRes.isError).toBe(true);
  });
});
