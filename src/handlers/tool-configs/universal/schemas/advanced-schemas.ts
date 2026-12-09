import {
  resourceTypeProperty,
  paginationProperties,
} from '@/handlers/tool-configs/universal/schemas/common/properties.js';
import {
  UniversalResourceType,
  RelationshipType,
  ContentSearchType,
  BatchOperationType,
} from '@/handlers/tool-configs/universal/types.js';

export const searchByRelationshipSchema = {
  type: 'object' as const,
  properties: {
    relationship_type: {
      type: 'string' as const,
      enum: Object.values(RelationshipType),
      description: 'Relationship type',
    },
    source_id: { type: 'string' as const, description: 'Source record ID' },
    target_resource_type: {
      type: 'string' as const,
      enum: Object.values(UniversalResourceType),
      description: 'Target resource type',
    },
    listId: {
      type: 'string' as const,
      description: '(Optional) List ID (must be a valid UUID if provided)',
    },
    ...paginationProperties,
  },
  required: ['relationship_type' as const, 'source_id' as const],
  additionalProperties: false,
  examples: [
    {
      relationship_type: RelationshipType.COMPANY_TO_PEOPLE,
      source_id: 'company_123456',
      target_resource_type: 'people',
      limit: 5,
    },
  ],
};

export const searchByContentSchema = {
  type: 'object' as const,
  properties: {
    resource_type: resourceTypeProperty,
    content_type: {
      type: 'string' as const,
      enum: Object.values(ContentSearchType),
      description: 'Type of content to search',
    },
    search_query: {
      type: 'string' as const,
      description: 'Query to search within content',
    },
    ...paginationProperties,
  },
  required: [
    'resource_type' as const,
    'content_type' as const,
    'search_query' as const,
  ],
  additionalProperties: false,
  examples: [
    {
      resource_type: 'notes',
      content_type: ContentSearchType.NOTES,
      search_query: 'follow-up call',
      limit: 3,
    },
  ],
};

export const batchOperationsSchema = {
  type: 'object' as const,
  properties: {
    resource_type: resourceTypeProperty,
    // New flexible format: operations array
    operations: {
      type: 'array' as const,
      maxItems: 100,
      items: {
        type: 'object' as const,
        properties: {
          operation: {
            type: 'string' as const,
            enum: ['create', 'update', 'delete'],
            description: 'Operation type for this specific operation',
          },
          record_data: {
            type: 'object' as const,
            additionalProperties: true,
            description: 'Record data for the operation',
          },
        },
        required: ['operation', 'record_data'],
        additionalProperties: false,
      },
      description: 'Array of operations to perform',
    },
    // Legacy format: single operation type applied to multiple records
    operation_type: {
      type: 'string' as const,
      enum: Object.values(BatchOperationType),
      description: 'Batch operation type (legacy format)',
    },
    records: {
      type: 'array' as const,
      items: { type: 'object' as const, additionalProperties: true },
      description: 'Record data for create/update (legacy format)',
    },
    record_ids: {
      type: 'array' as const,
      items: { type: 'string' as const },
      description: 'Record IDs for delete/get (legacy format)',
    },
    snapshot: {
      type: 'boolean' as const,
      default: false,
      description:
        'Opt-in: capture an encrypted, tenant-bound before-state snapshot (1h TTL) for update operations and return snapshot_id for records_batch_rollback. Off by default.',
    },
    ...paginationProperties,
  },
  required: ['resource_type' as const],
  additionalProperties: false,
  examples: [
    {
      resource_type: 'companies',
      operation_type: BatchOperationType.CREATE,
      records: [
        { name: 'Example Ltd.', domain: 'example.com' },
        { name: 'Sample Inc.', domain: 'sample.io' },
      ],
    },
  ],
};
