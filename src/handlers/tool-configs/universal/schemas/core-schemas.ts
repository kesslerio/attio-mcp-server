import {
  resourceTypeProperty,
  paginationProperties,
  cursorProperty,
} from '@/handlers/tool-configs/universal/schemas/common/properties.js';

export const searchRecordsSchema = {
  type: 'object' as const,
  properties: {
    resource_type: resourceTypeProperty,
    query: { type: 'string' as const, description: 'Search query string' },
    filters: {
      type: 'object' as const,
      description:
        'Filters: { filters: [{ attribute: { slug }, condition, value }], matchAny? }',
      additionalProperties: true,
    },
    search_type: {
      type: 'string' as const,
      enum: ['basic', 'content', 'timeframe'] as const,
      description: 'Type of search',
    },
    fields: {
      type: 'array' as const,
      items: { type: 'string' as const },
      description: 'Fields to search (content)',
    },
    match_type: {
      type: 'string' as const,
      enum: ['exact', 'partial', 'fuzzy'] as const,
      description: 'Match mode',
    },
    sort: {
      type: 'string' as const,
      enum: ['relevance', 'created', 'modified', 'name'] as const,
      description: 'Sort order',
    },
    // Date range filtering parameters
    date_from: {
      type: 'string' as const,
      description: 'Start ISO date',
      format: 'date-time',
    },
    date_to: {
      type: 'string' as const,
      description: 'End ISO date',
      format: 'date-time',
    },
    created_after: {
      type: 'string' as const,
      description: 'Created after ISO date',
      format: 'date-time',
    },
    created_before: {
      type: 'string' as const,
      description: 'Created before ISO date',
      format: 'date-time',
    },
    updated_after: {
      type: 'string' as const,
      description: 'Updated after ISO date',
      format: 'date-time',
    },
    updated_before: {
      type: 'string' as const,
      description: 'Updated before ISO date',
      format: 'date-time',
    },
    timeframe: {
      type: 'string' as const,
      enum: [
        'today',
        'yesterday',
        'this_week',
        'last_week',
        'this_month',
        'last_month',
        'last_7_days',
        'last_30_days',
        'last_90_days',
      ] as const,
      description: 'Relative timeframe preset',
    },
    date_field: {
      type: 'string' as const,
      enum: ['created_at', 'updated_at', 'last_interaction'] as const,
      default: 'created_at',
      description: 'Date field (created_at or last_interaction)',
    },
    ...paginationProperties,
    cursor: cursorProperty,
    truncate_at: {
      type: 'integer' as const,
      minimum: 1,
      description: 'Max multi-value items (default 20)',
    },
  },
  required: ['resource_type' as const],
  additionalProperties: false,
};

export const getRecordDetailsSchema = {
  type: 'object' as const,
  properties: {
    resource_type: resourceTypeProperty,
    record_id: {
      type: 'string' as const,
      description: 'Record ID (or use record_ids)',
    },
    record_ids: {
      type: 'array' as const,
      items: { type: 'string' as const },
      minItems: 1,
      maxItems: 25,
      description: 'Batch of 1–25 record IDs',
    },
    fields: {
      type: 'array' as const,
      items: { type: 'string' as const },
      description: 'Fields to include',
    },
    truncate_at: {
      type: 'integer' as const,
      minimum: 1,
      description: 'Max multi-value items (default 20)',
    },
  },
  required: ['resource_type' as const],
  additionalProperties: false,
  examples: [
    {
      resource_type: 'companies',
      record_id: 'company_123456',
      fields: ['name', 'domains'],
    },
  ],
};

export const getRecordInteractionsSchema = {
  type: 'object' as const,
  properties: {
    resource_type: {
      type: 'string' as const,
      enum: ['people', 'companies'],
      description:
        'Resource type (only people and companies have interaction metadata)',
    },
    record_id: {
      type: 'string' as const,
      description: 'Record ID to retrieve interactions for',
    },
  },
  required: ['resource_type' as const, 'record_id' as const],
  additionalProperties: false,
  examples: [
    {
      resource_type: 'people',
      record_id: 'person_123456',
    },
  ],
};

export const createRecordSchema = {
  type: 'object' as const,
  properties: {
    resource_type: resourceTypeProperty,
    record_data: {
      type: 'object' as const,
      description: 'Data to create',
      additionalProperties: true,
    },
    return_details: {
      type: 'boolean' as const,
      default: true,
      description: 'Return full details',
    },
  },
  required: ['resource_type' as const, 'record_data' as const],
  additionalProperties: false,
  examples: [
    {
      resource_type: 'people',
      record_data: {
        name: 'Taylor Swift',
        email_addresses: [{ email_address: 'taylor@example.com' }],
      },
      return_details: true,
    },
  ],
};

export const updateRecordSchema = {
  type: 'object' as const,
  properties: {
    resource_type: resourceTypeProperty,
    record_id: { type: 'string' as const, description: 'Record ID to update' },
    record_data: {
      type: 'object' as const,
      description: 'Updated data',
      additionalProperties: true,
    },
    return_details: {
      type: 'boolean' as const,
      default: true,
      description: 'Return full details',
    },
    overwrite_multiselect: {
      type: 'boolean' as const,
      default: false,
      description: 'Overwrite multiselect via PUT instead of PATCH append',
    },
    expected_values: {
      type: 'object' as const,
      additionalProperties: true,
      description:
        'Expected current values by slug; aborts with 409 if any changed',
    },
  },
  required: [
    'resource_type' as const,
    'record_id' as const,
    'record_data' as const,
  ],
  additionalProperties: false,
  examples: [
    {
      resource_type: 'records',
      record_id: 'record_987654',
      record_data: {
        status: 'Qualified',
      },
      return_details: false,
    },
  ],
};

export const deleteRecordSchema = {
  type: 'object' as const,
  properties: {
    resource_type: resourceTypeProperty,
    record_id: { type: 'string' as const, description: 'Record ID to delete' },
  },
  required: ['resource_type' as const, 'record_id' as const],
  additionalProperties: false,
  examples: [
    {
      resource_type: 'tasks',
      record_id: 'task_abc123',
    },
  ],
};
