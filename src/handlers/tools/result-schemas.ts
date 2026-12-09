import { z } from 'zod';
import type { Tool } from '@modelcontextprotocol/server';
import {
  accountBriefDataSchema,
  dealBriefDataSchema,
  personBriefDataSchema,
} from '@/services/briefings/types.js';

export const executionErrorCodes = [
  'VALIDATION_ERROR',
  'UNAUTHENTICATED',
  'PERMISSION_DENIED',
  'NOT_FOUND',
  'RATE_LIMITED',
  'UPSTREAM_UNAVAILABLE',
  'INVALID_CURSOR',
  'RESULT_ENCODING_FAILED',
  'INTERNAL_ERROR',
] as const;
const domainIdentifierKeys = [
  'record_id',
  'list_id',
  'task_id',
  'note_id',
] as const;

export type ExecutionErrorCode = (typeof executionErrorCodes)[number];

export const executionErrorSchema = z.strictObject({
  error: z.strictObject({
    code: z.enum(executionErrorCodes),
    message: z.string().min(1),
    retryable: z.boolean(),
  }),
});

/** Runtime and discovery contracts are derived from the same field definitions. */
export const paginationMetadataSchema = z.strictObject({
  supported: z.boolean(),
  truncated: z.boolean(),
});

const COMPACT_ERROR_PROPERTY = {
  type: 'object',
  properties: {
    code: { type: 'string' },
    message: { type: 'string' },
    retryable: { type: 'boolean' },
  },
  required: ['code', 'message', 'retryable'],
  additionalProperties: false,
} as const;

function compactPropertySchema(
  schema: Record<string, unknown>,
  depth: number = 0
): Record<string, unknown> {
  if (!schema || typeof schema !== 'object') return {};

  const type = schema.type;
  if (
    type === 'string' ||
    type === 'number' ||
    type === 'integer' ||
    type === 'boolean' ||
    type === 'null'
  ) {
    const out: Record<string, unknown> = { type };
    if (Array.isArray(schema.enum) && schema.enum.length <= 12) {
      out.enum = schema.enum;
    }
    return out;
  }

  if (Array.isArray(type)) {
    return { type };
  }

  if (type === 'array') {
    if (depth >= 1 || !schema.items || typeof schema.items !== 'object') {
      return { type: 'array' };
    }
    const items = schema.items as Record<string, unknown>;
    const itemType = items.type;
    if (
      itemType === 'string' ||
      itemType === 'number' ||
      itemType === 'integer' ||
      itemType === 'boolean'
    ) {
      return { type: 'array', items: { type: itemType } };
    }
    if (itemType === 'object') {
      return { type: 'array', items: { type: 'object' } };
    }
    return { type: 'array' };
  }

  if (type === 'object') {
    if (depth >= 1) {
      return { type: 'object' };
    }
    const rawProps = schema.properties as
      | Record<string, Record<string, unknown>>
      | undefined;
    if (!rawProps || Object.keys(rawProps).length > 8) {
      return { type: 'object' };
    }
    const props: Record<string, unknown> = {};
    for (const [key, val] of Object.entries(rawProps)) {
      props[key] = compactPropertySchema(val, depth + 1);
    }
    const out: Record<string, unknown> = { type: 'object', properties: props };
    if (Array.isArray(schema.required) && schema.required.length > 0) {
      out.required = schema.required;
    }
    return out;
  }

  if (Array.isArray(schema.anyOf)) {
    const types = new Set<string>();
    for (const branch of schema.anyOf as Record<string, unknown>[]) {
      if (typeof branch?.type === 'string') types.add(branch.type);
    }
    if (types.size > 0 && types.size <= 3) {
      return types.size === 1 ? { type: [...types][0] } : { type: [...types] };
    }
    return {};
  }

  return {};
}

export function resultContract(success: z.ZodType) {
  const successJson = z.toJSONSchema(success, {
    target: 'draft-7',
    override: ({ zodSchema, jsonSchema }) => {
      if (zodSchema === recordIdSchema) {
        jsonSchema.anyOf = domainIdentifierKeys.map((key) => ({
          required: [key],
        }));
      }
    },
  }) as Record<string, unknown>;

  const rawSuccessProps: Record<string, Record<string, unknown>> = {};
  let successRequired: string[] = [];

  if (successJson.properties && typeof successJson.properties === 'object') {
    Object.assign(
      rawSuccessProps,
      successJson.properties as Record<string, Record<string, unknown>>
    );
    if (Array.isArray(successJson.required)) {
      successRequired = successJson.required as string[];
    }
  } else if (Array.isArray(successJson.anyOf)) {
    const branchRequiredSets: Set<string>[] = [];
    for (const branch of successJson.anyOf as Record<string, unknown>[]) {
      if (branch?.properties && typeof branch.properties === 'object') {
        for (const [k, v] of Object.entries(
          branch.properties as Record<string, Record<string, unknown>>
        )) {
          if (!rawSuccessProps[k]) {
            rawSuccessProps[k] = v;
          } else {
            const existing = compactPropertySchema(rawSuccessProps[k], 0);
            const incoming = compactPropertySchema(v, 0);
            const types = new Set<string>();
            for (const t of [existing.type, incoming.type]) {
              if (typeof t === 'string') types.add(t);
              else if (Array.isArray(t)) {
                for (const item of t) {
                  if (typeof item === 'string') types.add(item);
                }
              }
            }
            rawSuccessProps[k] =
              types.size > 1 ? { type: [...types] } : incoming;
          }
        }
      }
      if (Array.isArray(branch?.required)) {
        branchRequiredSets.push(new Set(branch.required as string[]));
      }
    }
    if (branchRequiredSets.length > 0) {
      successRequired = [...branchRequiredSets[0]].filter((key) =>
        branchRequiredSets.every((s) => s.has(key))
      );
    }
  }

  const compactProps: Record<string, unknown> = {};
  const successKeys = Object.keys(rawSuccessProps);
  for (const key of successKeys) {
    compactProps[key] = compactPropertySchema(rawSuccessProps[key], 0);
  }

  const allowsAdditional = successJson.additionalProperties !== false;

  return {
    resultSchema: z.union([success, executionErrorSchema]),
    outputSchema: {
      $schema: 'http://json-schema.org/draft-07/schema#',
      type: 'object' as const,
      properties: {
        ...compactProps,
        error: COMPACT_ERROR_PROPERTY,
      },
      ...(allowsAdditional ? {} : { additionalProperties: false }),
      // Exclusive success vs. error envelope without duplicating property trees.
      if: { required: ['error'] },
      then: {
        required: ['error'],
        ...(successKeys.length > 0
          ? { not: { anyOf: successKeys.map((key) => ({ required: [key] })) } }
          : {}),
      },
      else: {
        ...(successRequired.length > 0 ? { required: successRequired } : {}),
        not: { required: ['error'] },
      },
    } as NonNullable<Tool['outputSchema']>,
  };
}

const identifier = z.string().min(1);
const recordIdSchema = z
  .object({
    workspace_id: identifier.optional(),
    object_id: identifier.optional(),
    record_id: identifier.optional(),
    list_id: identifier.optional(),
    task_id: identifier.optional(),
    note_id: identifier.optional(),
  })
  .catchall(z.json())
  .refine(
    (id) => domainIdentifierKeys.some((key) => Boolean(id[key])),
    'A record, list, task, or note identifier is required'
  );

// Keep extensible Attio attributes and list-native fields, including note bodies.
export const recordDataSchema = z
  .object({
    id: recordIdSchema,
    values: z.record(z.string(), z.json()).optional(),
    created_at: z.string().optional(),
    name: z.string().optional(),
    api_slug: z.string().optional(),
    object_slug: z.string().optional(),
  })
  .catchall(z.json());

export const recordDetailsResultContract = resultContract(
  z.strictObject({ data: recordDataSchema })
);
export const recordSearchResultContract = resultContract(
  z.strictObject({
    data: z.array(recordDataSchema),
    count: z.number().int().nonnegative(),
    next_cursor: z.string().max(512).nullable(),
    pagination: paginationMetadataSchema.optional(),
  })
);

// Mutation projections retain their existing JSON-text shape during phase one.
export const recordWriteResultContract = resultContract(recordDataSchema);
export const recordDeleteResultContract = resultContract(
  z.strictObject({ success: z.literal(true), record_id: identifier })
);
const upsertDataSchema = z.strictObject({
  action: z.enum(['created', 'updated', 'noop', 'dry_run']),
  planned_action: z.enum(['created', 'updated', 'noop']).optional(),
  resource_type: identifier,
  record_id: identifier.optional(),
  matched_on: z.union([
    z.strictObject({ attribute: identifier, value: identifier }),
    z.strictObject({ record_id: identifier }),
  ]),
  changed_fields: z.array(identifier),
  message: z.string(),
  concurrent_duplicates: z.array(identifier).optional(),
});
export const upsertResultContract = resultContract(
  z.union([
    upsertDataSchema.extend({
      action: z.enum(['created', 'updated', 'noop']),
      record_id: identifier,
    }),
    upsertDataSchema.extend({ action: z.literal('dry_run') }),
  ])
);
const mergeField = z.strictObject({
  attribute: identifier,
  kind: z.enum(['fill', 'conflict', 'dangerous_empty_fill']),
  primary_value: z.json().optional(),
  leftover_value: z.json().optional(),
  reason: z.string().optional(),
});
const mergePlan = z.strictObject({
  primary_record_id: identifier,
  leftover_record_id: identifier,
  fills: z.array(mergeField),
  conflicts: z.array(mergeField),
  dangerous_fills: z.array(mergeField),
  linked_mismatches: z.array(
    z.strictObject({
      attribute: identifier,
      primary_value: z.json().optional(),
      leftover_value: z.json().optional(),
    })
  ),
  requires_linked_mismatch_override: z.boolean(),
  flagged_attribute_slugs: z.array(identifier),
  fingerprint: identifier,
});
export const mergeResultContract = resultContract(
  z.union([
    z.strictObject({
      mode: z.literal('dry_run'),
      plan: mergePlan,
      message: z.string(),
    }),
    z.strictObject({
      mode: z.literal('complete'),
      status: z.literal(200),
      new_record_id: identifier,
      original_record_ids: z.array(identifier),
      warning: z.string(),
      plan: mergePlan,
      message: z.string().optional(),
    }),
    z.strictObject({
      mode: z.literal('wait'),
      status: z.literal(202),
      new_record_id: identifier,
      original_record_ids: z.array(identifier),
      warning: z.string(),
      plan: mergePlan,
      message: z.string().optional(),
    }),
  ])
);

// Universal read families preserve native maps/groups rather than guessing that
// any object with a `data` property is an API wrapper.
const attributeDataSchema = z
  .object({
    id: z.union([identifier, z.record(z.string(), z.json())]).optional(),
    api_slug: z.string().optional(),
    title: z.string().optional(),
    name: z.string().optional(),
    type: z.string().optional(),
  })
  .catchall(z.json());
const metadataDataSchema = z
  .object({
    attributes: z.array(attributeDataSchema).optional(),
    all: z.array(attributeDataSchema).optional(),
    standard: z.array(z.union([z.string(), attributeDataSchema])).optional(),
    custom: z.array(z.union([z.string(), attributeDataSchema])).optional(),
    mappings: z.record(z.string(), z.string()).optional(),
    resource_type: z.string().optional(),
    count: z.number().int().nonnegative().optional(),
  })
  .catchall(z.json());
export const metadataResultContract = resultContract(
  z.union([
    z.strictObject({
      data: z.array(attributeDataSchema),
      count: z.number().int().nonnegative(),
      pagination: paginationMetadataSchema.optional(),
    }),
    z.strictObject({
      data: z.union([metadataDataSchema, z.record(z.string(), z.json())]),
      pagination: paginationMetadataSchema.optional(),
    }),
  ])
);
const optionDataSchema = z
  .object({
    id: z.union([identifier, z.record(z.string(), z.json())]).optional(),
    title: z.string(),
    value: z.string().optional(),
    is_archived: z.boolean().optional(),
    status_type: z.string().optional(),
  })
  .catchall(z.json());
export const attributeOptionsResultContract = resultContract(
  z.strictObject({
    data: z.array(optionDataSchema),
    count: z.number().int().nonnegative(),
    attribute_type: z.enum(['select', 'status']),
  })
);
export const detailedInfoResultContract = resultContract(
  z.strictObject({
    data: recordDataSchema,
  })
);
const interactionDataSchema = z.strictObject({
  date: z.string().nullable(),
  interaction_type: z.string().nullable(),
  owner_actor_type: z.string().nullable(),
  owner_actor_id: z.string().nullable(),
});
export const interactionsResultContract = resultContract(
  z.strictObject({
    data: z.strictObject({
      record_id: identifier,
      resource_type: identifier,
      record_name: z.string().nullable(),
      interactions: z.record(z.string(), interactionDataSchema.nullable()),
    }),
  })
);
const batchItemContext = {
  index: z.number().int().nonnegative(),
  query: z.string().optional(),
  record_id: identifier.optional(),
};
const batchItemSchema = z.union([
  z.strictObject({
    ...batchItemContext,
    success: z.literal(true),
    result: z.union([
      recordDataSchema,
      z.array(recordDataSchema),
      z.strictObject({
        success: z.literal(true),
        record_id: identifier,
      }),
    ]),
  }),
  z.strictObject({
    ...batchItemContext,
    success: z.literal(false),
    error: executionErrorSchema.shape.error,
  }),
]);
export const batchResultContract = resultContract(
  z.strictObject({
    data: z.array(batchItemSchema),
    count: z.number().int().nonnegative(),
    summary: z.strictObject({
      total: z.number().int().nonnegative(),
      successful: z.number().int().nonnegative(),
      failed: z.number().int().nonnegative(),
    }),
    snapshot_id: z.string().optional(),
    snapshot_expires_at: z.string().optional(),
  })
);
/**
 * U4 surface coverage: lists, workspace members, health/diagnostics, and the
 * connector pair reuse the same envelope helpers as every other family.
 *
 * U5 continuation (KTD6): `next_cursor` carries an opaque sealed token for
 * supported families or null, and `pagination` discloses whether continuation
 * is supported at all plus whether this response omitted bounded results.
 */
export function collection(data: z.ZodType) {
  return z.strictObject({
    data: z.array(data),
    count: z.number().int().nonnegative(),
    next_cursor: z.string().max(512).nullable(),
    pagination: paginationMetadataSchema.optional(),
  });
}

export function singular(data: z.ZodType) {
  return z.strictObject({ data });
}

const listIdentifier = z.object({ list_id: identifier }).catchall(z.json());

export const listDataSchema = z
  .object({
    id: listIdentifier,
    title: z.string().optional(),
    name: z.string().optional(),
    description: z.string().optional(),
    object_slug: z.string().optional(),
    workspace_id: identifier.optional(),
    created_at: z.string().optional(),
    updated_at: z.string().optional(),
    entry_count: z.number().int().nonnegative().optional(),
  })
  .catchall(z.json());

export const listEntryDataSchema = z
  .object({
    id: z
      .object({ entry_id: identifier.optional() })
      .catchall(z.json())
      .optional(),
    entry_id: identifier.optional(),
    list_id: identifier.optional(),
    record_id: identifier.optional(),
    parent_record_id: identifier.optional(),
    target_object: z.string().optional(),
    created_at: z.string().optional(),
    updated_at: z.string().optional(),
    values: z.record(z.string(), z.json()).optional(),
  })
  .catchall(z.json())
  .refine(
    (entry) =>
      Boolean(
        entry.list_id ||
        entry.entry_id ||
        (entry.id && typeof entry.id.entry_id === 'string')
      ),
    'A list entry must retain list_id or entry_id'
  );

/** List configuration writes report the normalized flat projection. */
export const listConfigDataSchema = z.strictObject({
  list_id: identifier,
  name: z.string(),
  parent_object: z.string(),
  fields_summary: z.record(z.string(), z.json()),
  dry_run: z.boolean().optional(),
});

/** Membership outcomes keep the camelCase domain shape callers already read. */
export const listMembershipDataSchema = z.strictObject({
  listId: identifier,
  listName: z.string(),
  entryId: identifier,
  entryValues: z.record(z.string(), z.json()).optional(),
});

export const listCollectionResultContract = resultContract(
  collection(listDataSchema)
);
export const listDetailsResultContract = resultContract(
  singular(listDataSchema)
);
export const listEntryCollectionResultContract = resultContract(
  collection(listEntryDataSchema)
);
export const listEntryResultContract = resultContract(
  singular(listEntryDataSchema)
);
export const listEntryDeleteResultContract = resultContract(
  z.strictObject({
    success: z.literal(true),
    list_id: identifier,
    entry_id: identifier,
  })
);
// Add/update return the entry; remove returns the affected identifiers only.
export const listEntryMutationResultContract = resultContract(
  z.union([
    singular(listEntryDataSchema),
    z.strictObject({
      success: z.literal(true),
      list_id: identifier,
      entry_id: identifier,
    }),
  ])
);
export const listMembershipCollectionResultContract = resultContract(
  collection(listMembershipDataSchema)
);
export const listConfigResultContract = resultContract(
  singular(listConfigDataSchema)
);

export const workspaceMemberDataSchema = z
  .object({
    id: z.object({ workspace_member_id: identifier }).catchall(z.json()),
    first_name: z.string().optional(),
    last_name: z.string().optional(),
    email_address: z.string().optional(),
    avatar_url: z.string().nullable().optional(),
    access_level: z.string().optional(),
    created_at: z.string().optional(),
    updated_at: z.string().optional(),
  })
  .catchall(z.json());

export const workspaceMemberCollectionResultContract = resultContract(
  collection(workspaceMemberDataSchema)
);
export const workspaceMemberResultContract = resultContract(
  singular(workspaceMemberDataSchema)
);

/**
 * Strict projection of Attio GET /v2/self identity metadata.
 * Strict keys prevent unvalidated upstream fields or secrets from passing.
 */
export const workspaceIdentityDataSchema = z.strictObject({
  active: z.boolean(),
  workspace_id: identifier.optional(),
  workspace_name: z.string().optional(),
  workspace_slug: z.string().optional(),
  workspace_logo_url: z.string().nullable().optional(),
  authorized_by_workspace_member_id: identifier.optional(),
  token_level: z.enum(['workspace', 'user']).optional(),
  token_type: z.string().optional(),
  client_id: z.string().optional(),
  iss: z.string().optional(),
  iat: z.number().optional(),
  exp: z.number().nullable().optional(),
  scopes: z.array(z.string()),
});

export const workspaceIdentityResultContract = resultContract(
  singular(workspaceIdentityDataSchema)
);

// Health and static diagnostics stay credential-free and secret-free (KTD5).
/**
 * Capability manifest data contract (KTD8).
 *
 * A manifest entry carries JSON Schema documents as plain data instead of
 * expanding them, so a manifest that describes itself stays finite and can
 * never recurse. `z.json()` keeps the document open without a second schema
 * catalog, which is exactly the point of the projection.
 */
const jsonSchemaDocument = z.record(z.string(), z.json());

const capabilityEntrySchema = z.strictObject({
  name: identifier,
  description: z.string(),
  inputSchema: jsonSchemaDocument.optional(),
  outputSchema: jsonSchemaDocument.optional(),
  annotations: jsonSchemaDocument.optional(),
  operation: z
    .strictObject({
      action: z.enum([
        'read',
        'search',
        'metadata',
        'diagnostic',
        'write',
        'merge',
        'batch',
      ]),
      resourceTypes: z.array(z.string()),
      customObjectSlugs: z.boolean(),
      authRequired: z.boolean(),
      readOnly: z.boolean(),
      destructive: z.boolean(),
      idempotent: z.boolean(),
      pagination: z.strictObject({
        kind: z.enum(['none', 'offset', 'cursor', 'page']),
        supported: z.boolean(),
        cap: z.number().int().nullish(),
      }),
    })
    .optional(),
  guidance: z
    .strictObject({
      capability: z.string().min(1),
      boundaries: z.string().min(1),
      constraints: z.string().optional(),
      recovery: z.string().optional(),
      alternatives: z.array(z.string()).optional(),
      summary: z.string().min(1),
    })
    .optional(),
  unannotated: z.literal(true).optional(),
});

export const capabilityManifestDataSchema = z.strictObject({
  schemaVersion: z.number().int().positive(),
  mode: z.enum(['full', 'search-only', 'read-only']),
  disable_deletes: z.boolean().optional(),
  activeToolsets: z.array(z.string()).optional(),
  availableToolsets: z.array(z.string()).optional(),
  toolCount: z.number().int().nonnegative(),
  authorization: z.strictObject({
    enforcedAt: z.literal('call-time'),
    // The manifest describes configured functionality only; it can never
    // carry what the credential that arrives happens to allow.
    publishesCredentialGrants: z.literal(false),
    note: z.string().min(1),
  }),
  // Present when a surface publishes an explicit section projection (health).
  projection: z
    .strictObject({
      sections: z.array(z.string().min(1)).min(1),
      schemaSource: z.string().min(1),
      note: z.string().min(1),
    })
    .optional(),
  tools: z.array(capabilityEntrySchema),
});

export const capabilitiesResultContract = resultContract(
  singular(capabilityManifestDataSchema)
);

export const healthDataSchema = z.strictObject({
  ok: z.literal(true),
  name: identifier,
  environment: z.string(),
  timestamp: z.string(),
  needs_api_key: z.boolean(),
  echo: z.string().optional(),
  // Same manifest the discovery tool publishes, projected for clients that
  // can only reach the credential-free health surface (KTD8).
  capabilities: capabilityManifestDataSchema.optional(),
});

export const healthResultContract = resultContract(singular(healthDataSchema));

export const diagnosticsDataSchema = z.strictObject({
  timestamp: z.string(),
  runtime: z.strictObject({
    platform: z.string(),
    nodeVersion: z.string(),
    startCommand: z.string(),
  }),
  environment: z.strictObject({
    hasAttioWorkspaceId: z.boolean(),
    mcpLogLevel: z.string(),
    mcpServerMode: z.string(),
    attioMcpToolMode: z.string(),
    nodeEnv: z.string(),
  }),
  context: z.strictObject({
    hasContext: z.boolean(),
    hasWeakMapStorage: z.boolean(),
    hasFallbackStorage: z.boolean(),
  }),
});

export const diagnosticsResultContract = resultContract(
  singular(diagnosticsDataSchema)
);

const connectorItemSchema = z.strictObject({
  id: identifier,
  title: z.string(),
  url: z.string(),
  snippet: z.string().optional(),
  metadata: z.record(z.string(), z.json()).optional(),
});

export const connectorItemDataSchema = connectorItemSchema;

export const connectorFetchDataSchema = z.strictObject({
  id: identifier,
  title: z.string(),
  url: z.string(),
  text: z.string(),
  metadata: z.record(z.string(), z.json()).optional(),
});

export const connectorSearchResultContract = resultContract(
  collection(connectorItemSchema)
);
export const connectorFetchResultContract = resultContract(
  singular(connectorFetchDataSchema)
);

// Search successes always contain record arrays; writes/get/delete cannot pass
// as batch-search successes even though both families retain per-item errors.
export const batchSearchResultContract = resultContract(
  z.strictObject({
    data: z.array(
      z.union([
        z.strictObject({
          ...batchItemContext,
          query: z.string(),
          success: z.literal(true),
          result: z.array(recordDataSchema),
        }),
        z.strictObject({
          ...batchItemContext,
          query: z.string(),
          success: z.literal(false),
          error: executionErrorSchema.shape.error,
        }),
      ])
    ),
    count: z.number().int().nonnegative(),
    summary: z.strictObject({
      total: z.number().int().nonnegative(),
      successful: z.number().int().nonnegative(),
      failed: z.number().int().nonnegative(),
    }),
  })
);

// Compound read-only briefing result contracts (Issue #1382).
export const accountBriefResultContract = resultContract(
  singular(accountBriefDataSchema)
);
export const dealBriefResultContract = resultContract(
  singular(dealBriefDataSchema)
);
export const personBriefResultContract = resultContract(
  singular(personBriefDataSchema)
);
