/**
 * Advanced operations aggregator (barrel)
 * Exposes tool configs and definitions for universal advanced operations
 */
import { defineOperationTool } from '@/handlers/tools/operation-descriptor.js';

import { advancedSearchConfig } from '@/handlers/tool-configs/universal/operations/advanced-search.js';
import { searchByRelationshipConfig } from '@/handlers/tool-configs/universal/operations/relationship-search.js';
import { searchByContentConfig } from '@/handlers/tool-configs/universal/operations/content-search.js';
import { searchByTimeframeConfig } from '@/handlers/tool-configs/universal/operations/timeframe-search.js';
import { batchOperationsConfig } from '@/handlers/tool-configs/universal/operations/batch-operations.js';
import {
  batchRollbackConfig,
  batchRollbackDefinition,
} from '@/handlers/tool-configs/universal/operations/batch-rollback.js';

import {
  searchByRelationshipSchema,
  batchOperationsSchema,
} from '@/handlers/tool-configs/universal/schemas.js';

export const advancedOperationsToolConfigs = {
  records_search_by_relationship: searchByRelationshipConfig,
  records_batch: batchOperationsConfig,
  records_batch_rollback: batchRollbackConfig,
};

export const advancedOperationsToolDefinitions = {
  records_search_by_relationship: defineOperationTool({
    name: 'records_search_by_relationship',
    facts: {
      operation: {
        customObjectSlugs: false,
        authRequired: true,
        action: 'search',
        resourceTypes: ['companies', 'people', 'deals'],
        readOnly: true,
        destructive: false,
        idempotent: true,
        pagination: { kind: 'none', supported: false, cap: null },
      },
      guidance: {
        capability:
          'Find people by company, companies by person, or deals by company or person.',
        boundaries: 'change list memberships; use the list entry tools.',
        constraints:
          'Requires relationship_type and source_id; task and list relationships are unsupported; limit and offset are ignored.',
        recovery: 'Resolve identifiers with records_search first.',
        alternatives: ['records_get_list_memberships', 'list_entries_list'],
      },
    },
    inputSchema: searchByRelationshipSchema,
  }),
  records_batch: defineOperationTool({
    name: 'records_batch',
    facts: {
      operation: {
        authRequired: true,
        action: 'batch',
        resourceTypes: [
          'companies',
          'people',
          'deals',
          'tasks',
          'records',
          'notes',
        ],
        customObjectSlugs: false,
        readOnly: false,
        destructive: true,
        idempotent: false,
        pagination: { kind: 'none', supported: false, cap: null },
      },
      guidance: {
        capability:
          'Run indexed concurrent create/update/delete; legacy get/search also supported.',
        boundaries: 'replay successes or bypass host approval.',
        constraints:
          'Max 100; unordered; separate dependent writes. Partial failures stay data. Notes: create/delete, never update. Custom slugs rejected.',
        recovery:
          'Inspect each outcome before retry; use records_create or records_update for single writes.',
        alternatives: ['records_batch_search', 'records_create'],
      },
    },
    inputSchema: batchOperationsSchema,
  }),
  records_batch_rollback: batchRollbackDefinition,
};

export {
  advancedSearchConfig,
  searchByRelationshipConfig,
  searchByContentConfig,
  searchByTimeframeConfig,
  batchOperationsConfig,
  batchRollbackConfig,
};
