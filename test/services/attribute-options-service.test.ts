import { beforeEach, describe, expect, it, vi } from 'vitest';

const mockGetSelectOptions = vi.fn();
const mockGetStatusOptions = vi.fn();
const mockGetListSelectOptions = vi.fn();
const mockGetListStatusOptions = vi.fn();

vi.mock('@/api/attio-client.js', () => ({
  getSelectOptions: (...args: unknown[]) => mockGetSelectOptions(...args),
  getStatusOptions: (...args: unknown[]) => mockGetStatusOptions(...args),
  getListSelectOptions: (...args: unknown[]) =>
    mockGetListSelectOptions(...args),
  getListStatusOptions: (...args: unknown[]) =>
    mockGetListStatusOptions(...args),
}));

import { AttributeOptionsService } from '@/services/metadata/AttributeOptionsService.js';

describe('AttributeOptionsService (Issue #1373)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('returns select options for custom objects from /options', async () => {
    mockGetSelectOptions.mockResolvedValueOnce([
      { title: 'Pro', is_archived: false },
    ]);

    const result = await AttributeOptionsService.getOptions(
      'subscriptions',
      'plan_tier',
      false
    );

    expect(mockGetSelectOptions).toHaveBeenCalledWith(
      'subscriptions',
      'plan_tier',
      false
    );
    expect(mockGetStatusOptions).not.toHaveBeenCalled();
    expect(result).toEqual({
      options: [{ title: 'Pro', is_archived: false }],
      attributeType: 'select',
    });
  });

  it('falls back to /statuses for custom object status attributes', async () => {
    mockGetSelectOptions.mockResolvedValueOnce([]);
    mockGetStatusOptions.mockResolvedValueOnce([
      { title: 'Active', is_archived: false },
    ]);

    const result = await AttributeOptionsService.getOptions(
      'subscriptions',
      'lifecycle_status',
      true
    );

    expect(mockGetStatusOptions).toHaveBeenCalledWith(
      'subscriptions',
      'lifecycle_status',
      true
    );
    expect(result).toEqual({
      options: [{ title: 'Active', is_archived: false }],
      attributeType: 'status',
    });
  });

  it('returns select options for lists from /lists/{list}/attributes/{attr}/options', async () => {
    mockGetListSelectOptions.mockResolvedValueOnce([
      { title: 'Tier 1', is_archived: false },
    ]);

    const result = await AttributeOptionsService.getListOptions(
      'sales-pipeline',
      'priority',
      false
    );

    expect(mockGetListSelectOptions).toHaveBeenCalledWith(
      'sales-pipeline',
      'priority',
      false
    );
    expect(mockGetListStatusOptions).not.toHaveBeenCalled();
    expect(result).toEqual({
      options: [{ title: 'Tier 1', is_archived: false }],
      attributeType: 'select',
    });
  });

  it('falls back to /lists/{list}/attributes/{attr}/statuses for list status attributes', async () => {
    mockGetListSelectOptions.mockRejectedValueOnce(
      Object.assign(new Error('Not a select attribute'), {
        response: { status: 400 },
      })
    );
    mockGetListStatusOptions.mockResolvedValueOnce([
      { title: 'Demo Scheduled', is_archived: false },
      { title: 'Closed Won', is_archived: false },
    ]);

    const result = await AttributeOptionsService.getListOptions(
      'sales-pipeline',
      'stage',
      true
    );

    expect(mockGetListStatusOptions).toHaveBeenCalledWith(
      'sales-pipeline',
      'stage',
      true
    );
    expect(result).toEqual({
      options: [
        { title: 'Demo Scheduled', is_archived: false },
        { title: 'Closed Won', is_archived: false },
      ],
      attributeType: 'status',
    });
  });

  it('propagates 403 permission errors immediately without calling /statuses', async () => {
    const forbidden = Object.assign(new Error('Forbidden'), {
      response: { status: 403 },
    });
    mockGetListSelectOptions.mockRejectedValueOnce(forbidden);

    await expect(
      AttributeOptionsService.getListOptions('sales-pipeline', 'stage')
    ).rejects.toBe(forbidden);
    expect(mockGetListStatusOptions).not.toHaveBeenCalled();
  });

  it('preserves 404 status when both /options and /statuses return 404', async () => {
    const notFound = Object.assign(new Error('Not Found'), {
      response: { status: 404 },
    });
    mockGetSelectOptions.mockRejectedValueOnce(notFound);
    mockGetStatusOptions.mockRejectedValueOnce(notFound);

    await expect(
      AttributeOptionsService.getOptions('missing_object', 'missing_attr')
    ).rejects.toMatchObject({ status: 404 });
  });
});
