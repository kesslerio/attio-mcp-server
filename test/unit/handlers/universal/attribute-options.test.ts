import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

vi.mock('../../../../src/services/metadata/index.js', () => ({
  AttributeOptionsService: {
    getOptions: vi.fn(),
    getListOptions: vi.fn(),
  },
}));

vi.mock('../../../../src/services/UniversalMetadataService.js', () => ({
  UniversalMetadataService: {
    discoverAttributes: vi.fn(),
    discoverAttributesForResourceType: vi.fn(),
  },
}));

vi.mock('../../../../src/objects/lists.js', () => ({
  getListAttributes: vi.fn(),
  getListDetails: vi.fn(),
}));

import * as sharedHandlers from '../../../../src/handlers/tool-configs/universal/shared-handlers.js';
import {
  getAttributeOptionsConfig,
  getAttributeOptionsDefinition,
} from '../../../../src/handlers/tool-configs/universal/core/metadata-operations.js';
import { validateUniversalToolParams } from '../../../../src/handlers/tool-configs/universal/schemas.js';
import { UniversalResourceType } from '../../../../src/handlers/tool-configs/universal/types.js';
import { AttributeOptionsService } from '../../../../src/services/metadata/index.js';
import { UniversalMetadataService } from '../../../../src/services/UniversalMetadataService.js';
import { getListAttributes } from '../../../../src/objects/lists.js';

describe('Attribute options handling', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('resolves display names to API slugs when fetching options', async () => {
    const getOptionsMock = vi
      .mocked(AttributeOptionsService.getOptions)
      .mockRejectedValueOnce(
        new Error('No Attribute was found for path param slug "Deal stage"')
      )
      .mockResolvedValueOnce({
        options: [{ title: 'Qualified', is_archived: false }],
        attributeType: 'status',
      });

    vi.mocked(UniversalMetadataService.discoverAttributes).mockResolvedValue({
      all: [{ api_slug: 'stage', title: 'Deal stage' }],
    } as unknown as Record<string, unknown>);

    const result = await sharedHandlers.handleUniversalGetAttributeOptions({
      resource_type: UniversalResourceType.DEALS,
      attribute: 'Deal stage',
    });

    expect(getOptionsMock).toHaveBeenNthCalledWith(
      1,
      'deals',
      'Deal stage',
      undefined
    );
    expect(getOptionsMock).toHaveBeenNthCalledWith(
      2,
      'deals',
      'stage',
      undefined
    );
    expect(result.options[0]?.title).toBe('Qualified');
  });

  it('returns clearer not-found errors with suggestions', async () => {
    vi.mocked(AttributeOptionsService.getOptions).mockRejectedValue(
      new Error('Attribute "Deal stagee" on "deals" does not support options.')
    );
    vi.mocked(UniversalMetadataService.discoverAttributes).mockResolvedValue({
      all: [
        { api_slug: 'stage', title: 'Deal stage' },
        { api_slug: 'owner', title: 'Deal owner' },
      ],
    } as unknown as Record<string, unknown>);

    await expect(
      sharedHandlers.handleUniversalGetAttributeOptions({
        resource_type: UniversalResourceType.DEALS,
        attribute: 'Deal stagee',
      })
    ).rejects.toThrow(/Attribute "Deal stagee" not found on deals/);
  });

  it('formats results using the last known params when args are missing', async () => {
    vi.mocked(UniversalMetadataService.discoverAttributes).mockResolvedValue({
      all: [{ api_slug: 'stage', title: 'Deal stage' }],
    } as unknown as Record<string, unknown>);

    vi.mocked(AttributeOptionsService.getOptions).mockResolvedValue({
      options: [{ title: 'Qualified', is_archived: false }],
      attributeType: 'status',
    });

    const handlerResult = await getAttributeOptionsConfig.handler({
      resource_type: UniversalResourceType.DEALS,
      attribute: 'Deal stage',
    });

    const formatted = getAttributeOptionsConfig.formatResult(handlerResult);
    expect(formatted).toContain('Deal stage');
    expect(formatted).toContain('Options for');
  });

  it('supports custom object slugs without static mapping configuration', async () => {
    vi.mocked(AttributeOptionsService.getOptions).mockResolvedValueOnce({
      options: [
        { title: 'Starter', is_archived: false },
        { title: 'Enterprise', is_archived: false },
      ],
      attributeType: 'select',
    });

    const validated = validateUniversalToolParams(
      'records_get_attribute_options',
      {
        resource_type: 'subscriptions',
        attribute: 'plan_tier',
      }
    );
    expect(validated.resource_type).toBe('subscriptions');

    const result = await getAttributeOptionsConfig.handler({
      resource_type: 'subscriptions',
      attribute: 'plan_tier',
    });

    expect(AttributeOptionsService.getOptions).toHaveBeenCalledWith(
      'subscriptions',
      'plan_tier',
      undefined
    );
    expect(result).toEqual({
      options: [
        { title: 'Starter', is_archived: false },
        { title: 'Enterprise', is_archived: false },
      ],
      attributeType: 'select',
    });
  });

  it('supports list select and status options when resource_type is "lists" with list_id', async () => {
    vi.mocked(AttributeOptionsService.getListOptions).mockResolvedValueOnce({
      options: [
        { title: 'Prospecting', is_archived: false },
        { title: 'Won', is_archived: false },
      ],
      attributeType: 'status',
    });

    const result = await getAttributeOptionsConfig.handler({
      resource_type: 'lists',
      list_id: 'sales-pipeline',
      attribute: 'stage',
      show_archived: true,
    });

    expect(AttributeOptionsService.getListOptions).toHaveBeenCalledWith(
      'sales-pipeline',
      'stage',
      true
    );
    expect(result).toEqual({
      options: [
        { title: 'Prospecting', is_archived: false },
        { title: 'Won', is_archived: false },
      ],
      attributeType: 'status',
    });

    const formatted = getAttributeOptionsConfig.formatResult(result, {
      resource_type: 'lists',
      list_id: 'sales-pipeline',
      attribute: 'stage',
    });
    expect(formatted).toContain('list "sales-pipeline"');
    expect(formatted).toContain('(status)');
  });

  it('resolves list attribute display names via getListAttributes', async () => {
    vi.mocked(AttributeOptionsService.getListOptions)
      .mockRejectedValueOnce(new Error('Attribute not found'))
      .mockResolvedValueOnce({
        options: [{ title: 'Active', is_archived: false }],
        attributeType: 'status',
      });
    vi.mocked(getListAttributes).mockResolvedValueOnce([
      { api_slug: 'pipeline_stage', title: 'Pipeline Stage' },
    ]);

    const result = await sharedHandlers.handleUniversalGetAttributeOptions({
      resource_type: 'lists',
      list_id: 'sales-pipeline',
      attribute: 'Pipeline Stage',
    });

    expect(getListAttributes).toHaveBeenCalledWith('sales-pipeline');
    expect(AttributeOptionsService.getListOptions).toHaveBeenNthCalledWith(
      2,
      'sales-pipeline',
      'pipeline_stage',
      undefined
    );
    expect(result.options[0]?.title).toBe('Active');
  });

  it('propagates 403 permission errors immediately without swallowing into discovery', async () => {
    const forbidden = Object.assign(new Error('Forbidden'), { status: 403 });
    vi.mocked(AttributeOptionsService.getOptions).mockRejectedValueOnce(
      forbidden
    );

    await expect(
      sharedHandlers.handleUniversalGetAttributeOptions({
        resource_type: 'subscriptions',
        attribute: 'plan_tier',
      })
    ).rejects.toMatchObject({ status: 403 });
    expect(UniversalMetadataService.discoverAttributes).not.toHaveBeenCalled();
  });

  it('validates list_id requirements and rejects notes or unsafe identifiers', () => {
    expect(() =>
      validateUniversalToolParams('records_get_attribute_options', {
        resource_type: 'lists',
        attribute: 'stage',
      })
    ).toThrow(/list_id/);

    expect(() =>
      validateUniversalToolParams('records_get_attribute_options', {
        resource_type: 'companies',
        list_id: 'sales-pipeline',
        attribute: 'channel',
      })
    ).toThrow(/list_id is only valid/);

    expect(() =>
      validateUniversalToolParams('records_get_attribute_options', {
        resource_type: 'notes',
        attribute: 'title',
      })
    ).toThrow(/notes does not support/);

    expect(() =>
      validateUniversalToolParams('records_get_attribute_options', {
        resource_type: '../lists',
        attribute: 'stage',
      })
    ).toThrow(/Invalid resource_type/);
  });

  it('declares customObjectSlugs: true and includes lists in operation facts', () => {
    expect(
      getAttributeOptionsDefinition.facts.operation.customObjectSlugs
    ).toBe(true);
    expect(
      getAttributeOptionsDefinition.facts.operation.resourceTypes
    ).toContain('lists');
  });
});
