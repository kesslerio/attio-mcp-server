import { validateSearchInput } from '@/services/search/search-input-validation.js';
/**
 * SearchCoordinator - Coordinates search type routing and execution
 *
 * Issue #935: Extracted from UniversalSearchService.ts to reduce file size
 * Handles search type detection and routing to appropriate services
 */

import type { UniversalRecordResult } from '@/types/attio.js';
import {
  UniversalResourceType,
  SearchType,
  MatchType,
  SortType,
} from '@/handlers/tool-configs/universal/types.js';
import type { TimeframeQuery } from '@/utils/filters/types.js';
import { QueryApiService } from '@/services/search/QueryApiService.js';
import { RecordsSearchService } from '@/services/search/RecordsSearchService.js';
import { StrategyFactory } from '@/services/search/StrategyFactory.js';

/**
 * Parameters for search routing
 */
export interface SearchRoutingParams {
  resource_type: UniversalResourceType;
  query?: string;
  filters?: Record<string, unknown>;
  limit?: number;
  offset?: number;
  upstreamCursor?: string;
  search_type?: SearchType;
  fields?: string[];
  match_type?: MatchType;
  sort?: SortType;
  sort_by?: string;
  sort_order?: 'asc' | 'desc';
  relationship_target_type?: UniversalResourceType;
  relationship_target_id?: string;
  timeframe_attribute?: string;
  start_date?: string;
  end_date?: string;
  date_operator?: 'greater_than' | 'less_than' | 'between' | 'equals';
  invert_range?: boolean;
  content_fields?: string[];
  use_or_logic?: boolean;
}

function resolveTimeframeOperator(
  startDate?: string,
  endDate?: string,
  requestedOperator?: TimeframeQuery['operator']
): TimeframeQuery['operator'] {
  if (requestedOperator === 'equals' && startDate && !endDate) {
    return 'equals';
  }

  if (startDate && endDate) {
    return 'between';
  }

  if (startDate) {
    return 'greater_than';
  }

  if (endDate) {
    return 'less_than';
  }

  return requestedOperator ?? 'between';
}

/**
 * Coordinates search execution by routing to appropriate services
 */
export class SearchCoordinator {
  /**
   * Route search to appropriate service based on search type
   * Issue #935: Performance tracking is handled at the UniversalSearchService level
   */
  static async executeSearch(
    params: SearchRoutingParams
  ): Promise<UniversalRecordResult[]> {
    validateSearchInput(params);
    const {
      resource_type,
      query,
      filters,
      limit,
      offset,
      upstreamCursor,
      search_type,
      fields,
      match_type,
      sort,
      relationship_target_type,
      relationship_target_id,
      timeframe_attribute,
      start_date,
      end_date,
      date_operator,
      invert_range,
      content_fields,
      use_or_logic,
    } = params;

    // Handle special search types first
    switch (search_type) {
      case SearchType.RELATIONSHIP:
        if (relationship_target_type && relationship_target_id) {
          const related = await QueryApiService.searchByRelationship(
            resource_type,
            relationship_target_type,
            relationship_target_id,
            limit,
            offset,
            upstreamCursor
          );
          return Object.defineProperty(related.data, 'upstreamCursor', {
            value: related.upstreamCursor ?? undefined,
          });
        }
        throw new Error(
          'Relationship search requires target_type and target_id parameters'
        );

      case SearchType.TIMEFRAME:
        if (timeframe_attribute) {
          const timeframeConfig: TimeframeQuery = {
            resourceType: resource_type,
            attribute: timeframe_attribute,
            startDate: start_date,
            endDate: end_date,
            ...(invert_range ? { invertRange: true } : {}),
            operator: resolveTimeframeOperator(
              start_date,
              end_date,
              date_operator
            ),
          };
          const page = await QueryApiService.searchByTimeframe(
            resource_type,
            timeframeConfig,
            limit,
            offset,
            upstreamCursor
          );
          return Object.defineProperty(page.data, 'upstreamCursor', {
            value: page.upstreamCursor ?? undefined,
          });
        }
        throw new Error(
          'Timeframe search requires timeframe_attribute parameter'
        );

      case SearchType.CONTENT:
        // Use Query API if content_fields is explicitly provided
        if (content_fields && content_fields.length > 0) {
          if (!query) {
            throw new Error('Content search requires query parameter');
          }
          const contentPage = await QueryApiService.searchByContent(
            resource_type,
            query,
            content_fields,
            use_or_logic !== false,
            limit,
            offset
          );
          return contentPage.data;
        }
        // Fall through to strategy-based content search
        break;
    }

    // Use strategy pattern for resource-specific searches
    const strategy = await StrategyFactory.getStrategy(resource_type);
    if (strategy) {
      return await strategy.search({
        query,
        filters,
        limit,
        offset,
        search_type,
        fields,
        match_type,
        sort,
        timeframeParams: {
          timeframe_attribute,
          start_date,
          end_date,
          date_operator,
        },
      });
    }

    // Fallback for resources without strategies
    // This handles both 'records' type AND custom objects
    switch (resource_type) {
      case UniversalResourceType.RECORDS:
        return RecordsSearchService.searchRecordsObjectType(
          limit,
          offset,
          filters
        );

      default:
        // Custom objects: route through generic records API with object slug
        // This enables support for user-defined custom objects (Issue #918)
        return RecordsSearchService.searchCustomObject(
          resource_type,
          limit,
          offset,
          filters
        );
    }
  }
}
