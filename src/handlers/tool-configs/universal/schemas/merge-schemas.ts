export const mergeRecordsSchema = {
  type: 'object' as const,
  properties: {
    resource_type: {
      type: 'string' as const,
      description:
        'Object slug to merge (deals, people, companies, or custom object)',
    },
    record_id: {
      type: 'string' as const,
      description: 'Primary record UUID',
    },
    secondary_record_id: {
      type: 'string' as const,
      description: 'Secondary record UUID to merge into primary',
    },
    dry_run: {
      type: 'boolean' as const,
      default: true,
      description: 'Preview conflict plan without writing (default: true)',
    },
    confirm: {
      type: 'boolean' as const,
      default: false,
      description: 'Set true with dry_run=false to execute merge',
    },
    keep_from_leftover: {
      type: 'array' as const,
      items: { type: 'string' as const },
      default: [],
      description: 'Attribute slugs to copy from secondary to primary',
    },
    skip_leftover_attributes: {
      type: 'array' as const,
      items: { type: 'string' as const },
      default: [],
      description: 'Attribute slugs to clear on secondary before merge',
    },
    override_linked_mismatch: {
      type: 'boolean' as const,
      default: false,
      description: 'Allow differing linked company/person/deal references',
    },
    plan_fingerprint: {
      type: 'string' as const,
      description: 'Fingerprint from dry-run plan (required to execute)',
    },
  },
  required: [
    'resource_type' as const,
    'record_id' as const,
    'secondary_record_id' as const,
  ],
  additionalProperties: false,
};
