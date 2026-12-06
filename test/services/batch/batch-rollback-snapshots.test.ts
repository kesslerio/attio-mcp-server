import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { runWithClientContext } from '@/api/client-context.js';
import {
  BatchSnapshotError,
  clearAllBatchSnapshots,
  createBatchSnapshot,
  getBatchSnapshotCount,
  readBatchSnapshot,
} from '@/services/batch/batch-snapshot-store.js';
import { batchOperationsConfig } from '@/handlers/tool-configs/universal/operations/batch-operations.js';
import { batchRollbackConfig } from '@/handlers/tool-configs/universal/operations/batch-rollback.js';
import * as sharedHandlers from '@/handlers/tool-configs/universal/shared-handlers.js';
import { UniversalResourceType } from '@/handlers/tool-configs/universal/types.js';

const recordIdA = 'bf071e1f-6035-429d-b874-d83ea64ea13b';
const recordIdB = 'cf071e1f-6035-429d-b874-d83ea64ea13c';

describe('Opt-in encrypted batch rollback snapshots (#1385)', () => {
  beforeEach(() => {
    clearAllBatchSnapshots();
  });

  afterEach(() => {
    clearAllBatchSnapshots();
    vi.restoreAllMocks();
  });

  it('encrypts snapshots per tenant, enforces TTL expiry, and rejects tampered or cross-tenant snapshot_ids', async () => {
    const t0 = 1_765_000_000_000;
    const { snapshot_id } = await runWithClientContext(
      { ATTIO_API_KEY: 'tenant-A-key' },
      async () =>
        createBatchSnapshot(
          {
            resource_type: UniversalResourceType.COMPANIES,
            entries: [
              {
                record_id: recordIdA,
                targeted_fields: ['name'],
                previous_values: { name: [{ value: 'Old Acme' }] },
              },
            ],
          },
          { ttlMs: 1000, nowMs: t0 }
        )
    );

    expect(snapshot_id.startsWith('bs1.')).toBe(true);

    // Same tenant before expiry succeeds
    await runWithClientContext({ ATTIO_API_KEY: 'tenant-A-key' }, async () => {
      const read = readBatchSnapshot(snapshot_id, { nowMs: t0 + 500 });
      expect(read.payload.entries[0]?.previous_values).toEqual({
        name: [{ value: 'Old Acme' }],
      });
    });

    // Cross-tenant fails closed
    await runWithClientContext({ ATTIO_API_KEY: 'tenant-B-key' }, async () => {
      expect(() => readBatchSnapshot(snapshot_id, { nowMs: t0 + 500 })).toThrow(
        BatchSnapshotError
      );
    });

    // Tampered snapshot_id fails closed
    await runWithClientContext({ ATTIO_API_KEY: 'tenant-A-key' }, async () => {
      expect(() =>
        readBatchSnapshot(`${snapshot_id}tampered`, { nowMs: t0 + 500 })
      ).toThrow(BatchSnapshotError);
    });

    // Expired snapshot fails closed
    await runWithClientContext({ ATTIO_API_KEY: 'tenant-A-key' }, async () => {
      expect(() =>
        readBatchSnapshot(snapshot_id, { nowMs: t0 + 2000 })
      ).toThrow(/expired/i);
    });
  });

  it('does not capture snapshots unless snapshot=true is explicitly passed to records_batch', async () => {
    const getSpy = vi.spyOn(sharedHandlers, 'handleUniversalGetDetails');
    const updateSpy = vi
      .spyOn(sharedHandlers, 'handleUniversalUpdate')
      .mockResolvedValue({
        id: { record_id: recordIdA },
        values: { name: [{ value: 'Updated' }] },
      } as never);

    const res = await batchOperationsConfig.handler({
      resource_type: 'companies',
      operations: [
        {
          operation: 'update',
          record_data: { id: recordIdA, name: 'Updated' },
        },
      ],
    });

    expect(getSpy).not.toHaveBeenCalled();
    expect(updateSpy).toHaveBeenCalledTimes(1);
    expect(getBatchSnapshotCount()).toBe(0);
    expect((res as { snapshot_id?: string }).snapshot_id).toBeUndefined();
  });

  it('captures before-state on snapshot=true, previews diff in dry_run, requires confirm=true, and restores prior values', async () => {
    const getSpy = vi
      .spyOn(sharedHandlers, 'handleUniversalGetDetails')
      .mockResolvedValueOnce({
        id: { record_id: recordIdA },
        values: { name: [{ value: 'Before A' }] },
      } as never)
      .mockResolvedValueOnce({
        id: { record_id: recordIdB },
        values: { name: [{ value: 'Before B' }] },
      } as never);

    const updateSpy = vi
      .spyOn(sharedHandlers, 'handleUniversalUpdate')
      .mockResolvedValue({ id: { record_id: recordIdA }, values: {} } as never);

    const batchRes = (await runWithClientContext(
      { ATTIO_API_KEY: 'tenant-1' },
      async () =>
        batchOperationsConfig.handler({
          resource_type: 'companies',
          snapshot: true,
          operations: [
            {
              operation: 'update',
              record_data: { id: recordIdA, name: 'After A' },
            },
            {
              operation: 'update',
              record_data: { id: recordIdB, name: 'After B' },
            },
          ],
        })
    )) as { snapshot_id?: string; snapshot_expires_at?: string };

    expect(batchRes.snapshot_id).toBeTypeOf('string');
    expect(batchRes.snapshot_expires_at).toBeTypeOf('string');
    expect(getSpy).toHaveBeenCalledTimes(2);
    expect(updateSpy).toHaveBeenCalledTimes(2);

    // Dry-run preview
    getSpy
      .mockResolvedValueOnce({
        id: { record_id: recordIdA },
        values: { name: [{ value: 'After A' }] },
      } as never)
      .mockResolvedValueOnce({
        id: { record_id: recordIdB },
        values: { name: [{ value: 'After B' }] },
      } as never);

    const preview = await runWithClientContext(
      { ATTIO_API_KEY: 'tenant-1' },
      async () =>
        batchRollbackConfig.handler({
          snapshot_id: batchRes.snapshot_id!,
        })
    );
    expect(preview.mode).toBe('dry_run');
    expect(preview.items).toHaveLength(2);
    expect(preview.items[0]?.previous_values).toEqual({
      name: [{ value: 'Before A' }],
    });
    expect(preview.items[0]?.current_values).toEqual({
      name: [{ value: 'After A' }],
    });

    // Rejects dry_run=false without confirm=true
    await expect(
      runWithClientContext({ ATTIO_API_KEY: 'tenant-1' }, async () =>
        batchRollbackConfig.handler({
          snapshot_id: batchRes.snapshot_id!,
          dry_run: false,
        })
      )
    ).rejects.toThrow(/confirm=true/);

    // Apply rollback
    const applied = await runWithClientContext(
      { ATTIO_API_KEY: 'tenant-1' },
      async () =>
        batchRollbackConfig.handler({
          snapshot_id: batchRes.snapshot_id!,
          dry_run: false,
          confirm: true,
        })
    );
    expect(applied.mode).toBe('applied');
    expect(applied.summary).toEqual({ total: 2, restored: 2, failed: 0 });
    expect(updateSpy).toHaveBeenCalledTimes(4);
  });
});
