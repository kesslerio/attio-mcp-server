import { describe, expect, it, vi } from 'vitest';
import { emitProgress, runWithProgressContext } from '@/utils/mcp-progress.js';
import {
  reportRunInputSchema,
  runAggregateReport,
} from '@/services/reports/report-runner.js';
import * as lazyClientModule from '@/api/lazy-client.js';

describe('MCP progress notifications (#1432)', () => {
  it('silently no-ops when no progressToken is bound', async () => {
    await expect(
      emitProgress({ progress: 1, total: 10, message: 'no-op' })
    ).resolves.toBeUndefined();
  });

  it('emits monotonic sanitized notifications/progress and swallows transport errors', async () => {
    const sent: Array<Record<string, unknown>> = [];
    const notify = vi.fn().mockImplementation((n) => {
      sent.push(n);
      if (sent.length === 2) {
        return Promise.reject(new Error('client disconnected'));
      }
      return Promise.resolve();
    });

    await runWithProgressContext('tok-1', notify, async () => {
      await emitProgress({
        progress: 5,
        total: 10,
        message: 'Scanned 5\n  records',
      });
      // Non-increasing value should clamp upward monotonically
      await emitProgress({ progress: 5, total: 10, message: 'Still working' });
      await emitProgress({ progress: 10, total: 10, message: 'Done' });
    });

    expect(sent).toEqual([
      {
        method: 'notifications/progress',
        params: {
          progressToken: 'tok-1',
          progress: 5,
          total: 10,
          message: 'Scanned 5 records',
        },
      },
      {
        method: 'notifications/progress',
        params: {
          progressToken: 'tok-1',
          progress: 6,
          total: 10,
          message: 'Still working',
        },
      },
      {
        method: 'notifications/progress',
        params: {
          progressToken: 'tok-1',
          progress: 10,
          total: 10,
          message: 'Done',
        },
      },
    ]);
  });

  it('emits progress notifications during paginated reports_run scans', async () => {
    const post = vi.fn().mockResolvedValue({
      data: {
        data: [
          { values: { value: [{ currency_value: 100 }] } },
          { values: { value: [{ currency_value: 200 }] } },
        ],
      },
    });
    vi.spyOn(lazyClientModule, 'getLazyAttioClient').mockReturnValue({
      post,
    } as never);

    const notify = vi.fn().mockResolvedValue(undefined);
    const input = reportRunInputSchema.parse({
      target: 'deals',
      metrics: [{ op: 'sum', field: 'value' }],
      max_records: 50,
    });

    await runWithProgressContext(42, notify, () => runAggregateReport(input));

    expect(notify).toHaveBeenCalledWith({
      method: 'notifications/progress',
      params: {
        progressToken: 42,
        progress: 2,
        total: 50,
        message: 'Scanned 2 object record(s) from deals',
      },
    });
    vi.restoreAllMocks();
  });
});
