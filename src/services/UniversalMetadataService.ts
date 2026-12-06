/**
 * UniversalMetadataService - Metadata orchestration facade
 *
 * Rebuilt for Issue #648 to delegate responsibilities to specialised metadata services
 * while preserving the existing API surface for universal handlers.
 */

import { UniversalResourceType } from '../handlers/tool-configs/universal/types.js';
import type { UniversalAttributesParams } from '../handlers/tool-configs/universal/types.js';
import type { JsonObject } from '../types/attio.js';
import {
  getCompanyAttributes,
  discoverCompanyAttributes,
} from '../objects/companies/index.js';
import { getListAttributes } from '../objects/lists.js';
import {
  createDefaultMetadataServices,
  MetadataServicesDeps,
  MetadataDiscoveryService,
  MetadataRecordService,
  MetadataTransformService,
  MetadataMetricsService,
} from './metadata/index.js';
import type {
  DiscoverTypeOptions,
  DiscoveryMetricsSummary,
  MetricsFilter,
} from './metadata/index.js';
import { isConfiguredCustomObjectResourceType } from '../utils/resource-type-detection.js';

class UniversalMetadataFacade {
  constructor(private readonly deps: MetadataServicesDeps) {}

  private get discoveryService(): MetadataDiscoveryService {
    return this.deps.discoveryService;
  }

  private get recordService(): MetadataRecordService {
    return this.deps.recordService;
  }

  private get transformService(): MetadataTransformService {
    return this.deps.transformService;
  }

  private get metricsService(): MetadataMetricsService {
    return this.deps.metricsService;
  }

  async discoverAttributesForResourceType(
    resourceType: string,
    options?: {
      categories?: string[];
      objectSlug?: string;
      useCache?: boolean;
      cacheTtl?: number;
    }
  ): Promise<JsonObject> {
    const discoverOptions: DiscoverTypeOptions = {
      resourceType,
      categories: options?.categories,
      objectSlug: options?.objectSlug,
      useCache: options?.useCache,
      cacheTtl: options?.cacheTtl,
    };

    return this.discoveryService.discoverForType(discoverOptions);
  }

  async discoverTaskAttributes(options?: {
    categories?: string[];
  }): Promise<JsonObject> {
    return this.discoveryService.discoverTasks(options);
  }

  async getAttributesForRecord(
    resourceType: string,
    recordId: string
  ): Promise<JsonObject> {
    return this.recordService.getAttributesForRecord(resourceType, recordId);
  }

  filterAttributesByCategory(
    attributes: Record<string, unknown> | unknown[],
    categories?: string[]
  ): Record<string, unknown> | unknown[] {
    return this.transformService.filterByCategory(attributes, categories);
  }

  async getAttributes(params: UniversalAttributesParams): Promise<JsonObject> {
    const { resource_type, record_id, categories } = params;

    let result: JsonObject;

    switch (resource_type) {
      case UniversalResourceType.COMPANIES: {
        if (record_id) {
          result = await getCompanyAttributes(record_id);
        } else {
          result = await discoverCompanyAttributes();
        }
        break;
      }

      case UniversalResourceType.PEOPLE: {
        if (record_id) {
          result = await this.recordService.getAttributesForRecord(
            resource_type,
            record_id
          );
        } else {
          result = await this.discoverAttributesForResourceType(resource_type, {
            categories,
          });
        }
        break;
      }

      case UniversalResourceType.LISTS: {
        if (!record_id) {
          throw Object.assign(
            new Error(
              'A list identifier (record_id) is required for list attributes. Use lists_get_attributes with a listId, or pass record_id.'
            ),
            { status: 400, code: 'VALIDATION_ERROR' }
          );
        }
        const attributes = await getListAttributes(record_id);
        result = {
          attributes,
          count: attributes.length,
          resource_type: UniversalResourceType.LISTS,
          list_id: record_id,
        };
        break;
      }

      case UniversalResourceType.RECORDS: {
        if (record_id) {
          result = await this.recordService.getAttributesForRecord(
            resource_type,
            record_id
          );
        } else {
          result = await this.discoverAttributesForResourceType(resource_type, {
            categories,
          });
        }
        break;
      }

      case UniversalResourceType.DEALS: {
        if (record_id) {
          result = await this.recordService.getAttributesForRecord(
            resource_type,
            record_id
          );
        } else {
          result = await this.discoverAttributesForResourceType(resource_type, {
            categories,
          });
        }
        break;
      }

      case UniversalResourceType.TASKS: {
        if (record_id) {
          result = await this.recordService.getAttributesForRecord(
            resource_type,
            record_id
          );
        } else {
          result = await this.discoverAttributesForResourceType(resource_type, {
            categories,
          });
        }
        break;
      }

      default:
        throw new Error(
          `Unsupported resource type for get attributes: ${resource_type}`
        );
    }

    const filtered = this.transformService.filterByCategory(result, categories);
    return filtered as JsonObject;
  }

  async discoverAttributes(
    resource_type: string,
    options?: {
      categories?: string[];
      objectSlug?: string;
    }
  ): Promise<JsonObject> {
    switch (resource_type) {
      case UniversalResourceType.COMPANIES: {
        const res = await discoverCompanyAttributes();
        if (!options?.categories?.length) {
          return res;
        }
        return this.transformService.filterByCategory(
          res,
          options.categories
        ) as JsonObject;
      }

      case UniversalResourceType.PEOPLE:
        return this.discoverAttributesForResourceType(resource_type, options);

      case UniversalResourceType.LISTS: {
        if (!options?.objectSlug) {
          throw Object.assign(
            new Error(
              'A list identifier (objectSlug) is required to discover list attributes. Use lists_get_attributes with a listId.'
            ),
            { status: 400, code: 'VALIDATION_ERROR' }
          );
        }
        const attributes = await getListAttributes(options.objectSlug);
        return {
          attributes,
          all: attributes,
          count: attributes.length,
          resource_type: UniversalResourceType.LISTS,
          list_id: options.objectSlug,
        };
      }

      case UniversalResourceType.RECORDS: {
        if (options?.objectSlug) {
          return this.discoverAttributesForResourceType(resource_type, {
            categories: options.categories,
            objectSlug: options.objectSlug,
          });
        }
        return this.discoverAttributesForResourceType(resource_type, options);
      }

      case UniversalResourceType.DEALS: {
        const baseResult = await this.discoverAttributesForResourceType(
          resource_type,
          options
        );

        const { FIELD_MAPPINGS } =
          await import('../handlers/tool-configs/universal/field-mapper.js');
        const dealsMapping = FIELD_MAPPINGS[UniversalResourceType.DEALS];

        if (dealsMapping?.fieldMappings) {
          const mappings: Record<string, string> = {};
          Object.entries(dealsMapping.fieldMappings).forEach(
            ([displayName, apiField]) => {
              if (apiField) {
                mappings[displayName] = apiField;
              }
            }
          );

          mappings['Deal name'] = 'name';
          mappings['Deal stage'] = 'stage';
          mappings['Deal value'] = 'value';
          mappings['Associated company'] = 'associated_company';

          return {
            ...baseResult,
            mappings: {
              ...(baseResult.mappings as JsonObject | undefined),
              ...mappings,
            },
            note: 'Use mappings to convert display names to API field names for records_create',
          };
        }

        return baseResult;
      }

      case UniversalResourceType.TASKS:
        return this.discoverAttributesForResourceType(resource_type, options);

      default:
        if (isConfiguredCustomObjectResourceType(resource_type)) {
          return this.discoverAttributesForResourceType(resource_type, {
            ...options,
            objectSlug: options?.objectSlug ?? resource_type,
          });
        }

        throw new Error(
          `Unsupported resource type for discover attributes: ${resource_type}`
        );
    }
  }

  getPerformanceMetrics(options?: MetricsFilter): DiscoveryMetricsSummary {
    return this.metricsService.getMetrics(options);
  }

  clearPerformanceMetrics(): void {
    this.metricsService.clear();
  }
}

export class UniversalMetadataService {
  private static facade = new UniversalMetadataFacade(
    createDefaultMetadataServices()
  );

  /**
   * Replace the underlying facade (useful for testing custom dependencies)
   */
  static useFacade(facade: UniversalMetadataFacade): void {
    this.facade = facade;
  }

  /**
   * Reset the facade back to default dependencies
   */
  static reset(): void {
    this.facade = new UniversalMetadataFacade(createDefaultMetadataServices());
  }

  static async discoverAttributesForResourceType(
    resourceType: string,
    options?: {
      categories?: string[];
      objectSlug?: string;
      useCache?: boolean;
      cacheTtl?: number;
    }
  ): Promise<Record<string, unknown>> {
    return this.facade.discoverAttributesForResourceType(resourceType, options);
  }

  static async discoverTaskAttributes(options?: {
    categories?: string[];
  }): Promise<Record<string, unknown>> {
    return this.facade.discoverTaskAttributes(options);
  }

  static async getAttributesForRecord(
    resourceType: string,
    recordId: string
  ): Promise<Record<string, unknown>> {
    return this.facade.getAttributesForRecord(resourceType, recordId);
  }

  static filterAttributesByCategory(
    attributes: Record<string, unknown> | unknown[],
    categories?: string[]
  ): Record<string, unknown> | unknown[] {
    return this.facade.filterAttributesByCategory(attributes, categories);
  }

  static async getAttributes(
    params: UniversalAttributesParams
  ): Promise<Record<string, unknown>> {
    return this.facade.getAttributes(params);
  }

  /**
   * Get record details by resource type and record ID
   * Fix for Issue #1068: Enable records_get_details for lists
   */
  static async getRecordDetails(params: {
    resource_type: UniversalResourceType;
    record_id: string;
  }): Promise<Record<string, unknown>> {
    const { resource_type, record_id } = params;

    // Import list service for lists
    const { getListDetails } = await import('../objects/lists/base.js');

    switch (resource_type) {
      case UniversalResourceType.LISTS: {
        // Return list details in proper format (not wrapped in values)
        const list = await getListDetails(record_id);
        return list as unknown as Record<string, unknown>;
      }

      // For other resource types, use existing attribute fetching
      // (can be extended to other resources as needed)
      default:
        throw new Error(
          `getRecordDetails not yet implemented for resource_type: ${resource_type}. ` +
            `Use getAttributes() or getAttributesForRecord() instead.`
        );
    }
  }

  static async discoverAttributes(
    resource_type: string,
    options?: {
      categories?: string[];
      objectSlug?: string;
    }
  ): Promise<Record<string, unknown>> {
    return this.facade.discoverAttributes(resource_type, options);
  }

  static getPerformanceMetrics(
    options?: MetricsFilter
  ): DiscoveryMetricsSummary {
    return this.facade.getPerformanceMetrics(options);
  }

  static clearPerformanceMetrics(): void {
    this.facade.clearPerformanceMetrics();
  }
}

export { UniversalMetadataFacade };
