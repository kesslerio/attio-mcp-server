export const upsertRecordSchema = {
  type: 'object' as const,
  properties: {
    resource_type: {
      type: 'string' as const,
      description: 'Object slug (people, companies, deals, or custom slug)',
    },
    match: {
      type: 'object' as const,
      properties: {
        attribute: {
          type: 'string' as const,
          description:
            'Attio attribute slug to exact-match (e.g., email_addresses, domains)',
        },
        value: {
          type: 'string' as const,
          description: 'Exact value to match (case-sensitive)',
        },
      },
      required: ['attribute', 'value'] as const,
      additionalProperties: false,
      description: 'Exact-match key: 1 match updates, 0 creates, >1 aborts',
    },
    values: {
      type: 'object' as const,
      additionalProperties: true,
      description: 'Attributes to set on create or update',
    },
    record_id: {
      type: 'string' as const,
      description: 'Optional existing record UUID to target directly',
    },
    create_if_missing: {
      type: 'boolean' as const,
      default: true,
      description: 'Insert when no match exists (default: true)',
    },
    dry_run: {
      type: 'boolean' as const,
      default: false,
      description: 'Preview changes without writing (default: false)',
    },
  },
  required: ['resource_type' as const, 'match' as const, 'values' as const],
  additionalProperties: false,
};
