import { defineOperationTool } from '@/handlers/tools/operation-descriptor.js';
import {
  metadataResultContract,
  attributeOptionsResultContract,
} from '@/handlers/tools/result-schemas.js';
import {
  assertReadSuccess,
  normalizeMetadata,
  normalizeDiscoveryMetadata,
} from '@/handlers/tool-configs/universal/read-result-adapters.js';
import { ErrorService } from '@/services/ErrorService.js';
import {
  UniversalToolConfig,
  UniversalAttributesParams,
  UniversalResourceType,
  UniversalGetAttributeOptionsParams,
} from '@/handlers/tool-configs/universal/types.js';
import {
  getAttributesSchema,
  discoverAttributesSchema,
  getAttributeOptionsSchema,
  validateUniversalToolParams,
} from '@/handlers/tool-configs/universal/schemas.js';
import {
  handleUniversalGetAttributes,
  handleUniversalDiscoverAttributes,
  handleUniversalGetAttributeOptions,
  getSingularResourceType,
} from '@/handlers/tool-configs/universal/shared-handlers.js';
import type { AttributeOptionsResult } from '@/services/metadata/index.js';

function extractResourceTypeFromFormatArgs(
  args: unknown[]
): UniversalResourceType | undefined {
  const first = args[0];
  if (typeof first === 'string') {
    return first as UniversalResourceType;
  }

  if (first && typeof first === 'object' && 'resource_type' in first) {
    const candidate = (first as { resource_type?: unknown }).resource_type;
    if (typeof candidate === 'string') {
      return candidate as UniversalResourceType;
    }
  }

  return undefined;
}

export const getAttributesConfig: UniversalToolConfig<
  UniversalAttributesParams,
  Record<string, unknown> | { error: string; success: boolean }
> = {
  name: 'records_get_attributes',
  ...metadataResultContract,
  structuredOutput: normalizeMetadata,
  handler: async (
    params: UniversalAttributesParams
  ): Promise<Record<string, unknown> | { error: string; success: boolean }> => {
    try {
      const sanitizedParams = validateUniversalToolParams(
        'records_get_attributes',
        params
      );
      return assertReadSuccess(
        await handleUniversalGetAttributes(sanitizedParams)
      );
    } catch (error: unknown) {
      throw ErrorService.createUniversalError(
        'metadata',
        params?.resource_type ?? '',
        error
      );
    }
  },
  formatResult: (
    attributes: Record<string, unknown>,
    ...args: unknown[]
  ): string => {
    const resourceType = extractResourceTypeFromFormatArgs(args);
    if (!attributes) {
      return 'No attributes found';
    }

    const resourceTypeName = resourceType
      ? getSingularResourceType(resourceType)
      : 'record';

    if (Array.isArray(attributes)) {
      return `${resourceTypeName.charAt(0).toUpperCase() + resourceTypeName.slice(1)} attributes (${attributes.length}):\n${attributes
        .map((attr: Record<string, unknown>, index: number) => {
          const name =
            attr.title || attr.api_slug || attr.name || attr.slug || 'Unnamed';
          const type = attr.type || 'unknown';
          return `${index + 1}. ${name} (${type})`;
        })
        .join('\n')}`;
    }

    if (typeof attributes === 'object' && attributes !== null) {
      if (attributes.all && Array.isArray(attributes.all)) {
        return `Available ${resourceTypeName} attributes (${(attributes.all as []).length}):\n${(
          attributes.all as Record<string, unknown>[]
        )
          .map((attr: Record<string, unknown>, index: number) => {
            const name =
              attr.title ||
              attr.api_slug ||
              attr.name ||
              attr.slug ||
              'Unnamed';
            const type = attr.type || 'unknown';
            return `${index + 1}. ${name} (${type})`;
          })
          .join('\n')}`;
      }

      if (attributes.attributes && Array.isArray(attributes.attributes)) {
        return `Available ${resourceTypeName} attributes (${(attributes.attributes as []).length}):\n${(
          attributes.attributes as Record<string, unknown>[]
        )
          .map((attr: Record<string, unknown>, index: number) => {
            const name = attr.name || attr.api_slug || attr.slug || 'Unnamed';
            const type = attr.type || 'unknown';
            return `${index + 1}. ${name} (${type})`;
          })
          .join('\n')}`;
      }

      const keys = Object.keys(attributes);
      if (keys.length > 0) {
        return `${resourceTypeName.charAt(0).toUpperCase() + resourceTypeName.slice(1)} attributes (${keys.length}):\n${keys
          .map((key, index) => {
            const value = attributes[key];
            if (typeof value === 'string') {
              return `${index + 1}. ${key}: "${value}"`;
            }
            return `${index + 1}. ${key}`;
          })
          .join('\n')}`;
      }
    }

    return `${resourceTypeName.charAt(0).toUpperCase() + resourceTypeName.slice(1)} attributes available`;
  },
};

export const discoverAttributesConfig: UniversalToolConfig<
  { resource_type: UniversalResourceType; categories?: string[] },
  Record<string, unknown> | { error: string; success: boolean }
> = {
  name: 'records_discover_attributes',
  ...metadataResultContract,
  structuredOutput: (result, _resourceType, args) =>
    (args as { record_id?: string } | undefined)?.record_id
      ? normalizeMetadata(result)
      : normalizeDiscoveryMetadata(result),
  handler: async (params: {
    resource_type: UniversalResourceType;
    categories?: string[];
    record_id?: string;
  }): Promise<
    Record<string, unknown> | { error: string; success: boolean }
  > => {
    try {
      if (params?.record_id) {
        const sanitized = validateUniversalToolParams(
          'records_get_attributes',
          params
        );
        return assertReadSuccess(await handleUniversalGetAttributes(sanitized));
      }
      const sanitizedParams = validateUniversalToolParams(
        'records_discover_attributes',
        params
      );
      return assertReadSuccess(
        await handleUniversalDiscoverAttributes(sanitizedParams.resource_type, {
          categories: sanitizedParams.categories,
        })
      );
    } catch (error: unknown) {
      throw ErrorService.createUniversalError(
        'metadata',
        params?.resource_type ?? '',
        error
      );
    }
  },
  formatResult: (schema: unknown, ...args: unknown[]): string => {
    const resourceType = extractResourceTypeFromFormatArgs(args);
    if (!schema) {
      return 'No attribute schema found';
    }

    const resourceTypeName = resourceType
      ? getSingularResourceType(resourceType)
      : 'record';

    if (Array.isArray(schema)) {
      return `Available ${resourceTypeName} attributes (${schema.length}):\n${schema
        .map((attr: Record<string, unknown>, index: number) => {
          const name =
            attr.title || attr.api_slug || attr.name || attr.slug || 'Unnamed';
          const type = attr.type || 'unknown';
          const required = attr.required ? ' (required)' : '';
          return `${index + 1}. ${name} (${type})${required}`;
        })
        .join('\n')}`;
    }

    if (typeof schema === 'object' && schema !== null) {
      const schemaRecord = schema as Record<string, unknown>;
      if (schemaRecord.all && Array.isArray(schemaRecord.all)) {
        return `Available ${resourceTypeName} attributes (${schemaRecord.all.length}):\n${schemaRecord.all
          .map((attr: Record<string, unknown>, index: number) => {
            const name =
              attr.title ||
              attr.api_slug ||
              attr.name ||
              attr.slug ||
              'Unnamed';
            const type = attr.type || 'unknown';
            const required = attr.required ? ' (required)' : '';
            return `${index + 1}. ${name} (${type})${required}`;
          })
          .join('\n')}`;
      }

      if (schemaRecord.attributes && Array.isArray(schemaRecord.attributes)) {
        return `Available ${resourceTypeName} attributes (${schemaRecord.attributes.length}):\n${schemaRecord.attributes
          .map((attr: Record<string, unknown>, index: number) => {
            const name =
              attr.title ||
              attr.api_slug ||
              attr.name ||
              attr.slug ||
              'Unnamed';
            const type = attr.type || 'unknown';
            const required = attr.required ? ' (required)' : '';
            return `${index + 1}. ${name} (${type})${required}`;
          })
          .join('\n')}`;
      }

      if (schemaRecord.standard || schemaRecord.custom) {
        const standard =
          (schemaRecord.standard as Record<string, unknown>[]) || [];
        const custom = (schemaRecord.custom as Record<string, unknown>[]) || [];
        const total = standard.length + custom.length;

        let result = `Available ${resourceTypeName} attributes (${total} total):\n`;

        if (standard.length > 0) {
          result += `\nStandard attributes (${standard.length}):\n${standard
            .map((attr: Record<string, unknown>, index: number) => {
              const name =
                attr.title ||
                attr.api_slug ||
                attr.name ||
                attr.slug ||
                'Unnamed';
              const type = attr.type || 'unknown';
              return `${index + 1}. ${name} (${type})`;
            })
            .join('\n')}`;
        }

        if (custom.length > 0) {
          result += `\n\nCustom attributes (${custom.length}):\n${custom
            .map((attr: Record<string, unknown>, index: number) => {
              const name =
                attr.title ||
                attr.api_slug ||
                attr.name ||
                attr.slug ||
                'Unnamed';
              const type = attr.type || 'unknown';
              return `${standard.length + index + 1}. ${name} (${type})`;
            })
            .join('\n')}`;
        }

        return result;
      }
    }

    return `${resourceTypeName.charAt(0).toUpperCase() + resourceTypeName.slice(1)} attribute schema available`;
  },
};

export const getAttributesDefinition = defineOperationTool({
  name: 'records_get_attributes',
  facts: {
    operation: {
      authRequired: true,
      pagination: { kind: 'none', supported: false, cap: null },
      action: 'metadata',
      resourceTypes: [
        'companies',
        'people',
        'deals',
        'tasks',
        'lists',
        'records',
      ],
      customObjectSlugs: false,
      readOnly: true,
      destructive: false,
      idempotent: true,
    },
    guidance: {
      capability: 'Read attribute metadata for a resource type.',
      boundaries: 'modify schema definitions or record data.',
      constraints: 'Requires resource_type; categories narrows the groups.',
      recovery: 'Use records_discover_attributes for grouped discovery.',
      alternatives: ['records_discover_attributes'],
    },
  },
  inputSchema: getAttributesSchema,
});

export const discoverAttributesDefinition = defineOperationTool({
  name: 'records_discover_attributes',
  facts: {
    operation: {
      authRequired: true,
      pagination: { kind: 'none', supported: false, cap: null },
      action: 'metadata',
      resourceTypes: [
        'companies',
        'people',
        'deals',
        'tasks',
        'lists',
        'records',
      ],
      customObjectSlugs: false,
      readOnly: true,
      destructive: false,
      idempotent: true,
    },
    guidance: {
      capability:
        'Discover standard/custom attributes for a standard resource.',
      boundaries: 'alter schema, create fields, or read record values.',
      constraints:
        'Requires resource_type; categories selects subsets; validation rejects custom resource slugs and notes.',
      recovery:
        'For select or status fields, list valid values before writing.',
      alternatives: ['records_get_attribute_options'],
    },
  },
  inputSchema: discoverAttributesSchema,
});

/**
 * Tool config for getting attribute options (select, multi-select, status)
 */
let lastGetAttributeOptionsParams: UniversalGetAttributeOptionsParams | null =
  null;
export const getAttributeOptionsConfig: UniversalToolConfig<
  UniversalGetAttributeOptionsParams,
  AttributeOptionsResult | { error: string; success: boolean }
> = {
  name: 'records_get_attribute_options',
  ...attributeOptionsResultContract,
  structuredOutput: (result) => {
    assertReadSuccess(result);
    if (!('options' in result))
      throw new Error('Invalid attribute options result');
    return {
      data: result.options,
      count: result.options.length,
      attribute_type: result.attributeType,
    };
  },
  handler: async (
    params: UniversalGetAttributeOptionsParams
  ): Promise<AttributeOptionsResult | { error: string; success: boolean }> => {
    try {
      const sanitizedParams = validateUniversalToolParams(
        'records_get_attribute_options',
        params
      );
      lastGetAttributeOptionsParams = sanitizedParams;
      return await handleUniversalGetAttributeOptions(sanitizedParams);
    } catch (error: unknown) {
      throw ErrorService.createUniversalError(
        'metadata',
        params?.resource_type ?? '',
        error
      );
    }
  },
  formatResult: (
    result: AttributeOptionsResult | { error: string; success: boolean },
    ...args: unknown[]
  ): string => {
    // Handle error response
    if ('error' in result && 'success' in result) {
      return `Error: ${result.error}`;
    }

    // Extract params from args - handle both new format (full args object) and legacy (resource_type string)
    let resourceType: string | undefined;
    let listId: string | undefined;
    let attribute = 'attribute'; // fallback

    const firstArg = args[0];
    if (typeof firstArg === 'object' && firstArg !== null) {
      // New format: args[0] is the full params object
      const params = firstArg as UniversalGetAttributeOptionsParams;
      resourceType = params.resource_type;
      listId = params.list_id;
      attribute = params.attribute || 'attribute';
    } else if (typeof firstArg === 'string') {
      // Legacy format: args[0] is resource_type string
      resourceType = firstArg;
    } else if (lastGetAttributeOptionsParams) {
      resourceType = lastGetAttributeOptionsParams.resource_type;
      listId = lastGetAttributeOptionsParams.list_id;
      attribute = lastGetAttributeOptionsParams.attribute || attribute;
    }

    const resourceTypeName =
      resourceType === UniversalResourceType.LISTS && listId
        ? `list "${listId}"`
        : resourceType
          ? getSingularResourceType(resourceType as UniversalResourceType)
          : 'record';

    const { options, attributeType } = result;

    if (!options || !Array.isArray(options) || options.length === 0) {
      return (
        `No options found for attribute "${attribute}" on ${resourceTypeName}.\n\n` +
        `This could mean:\n` +
        `- The attribute has no configured options yet\n` +
        `- The attribute is not a select, multi-select, or status type\n\n` +
        `Hint: Use records_discover_attributes to verify the attribute type.`
      );
    }

    // Separate active and archived options
    const activeOptions = options.filter((opt) => !opt.is_archived);
    const archivedOptions = options.filter((opt) => opt.is_archived);

    const typeLabel = attributeType === 'status' ? 'status' : 'select';
    let output = `Options for "${attribute}" (${typeLabel}) attribute on ${resourceTypeName}:\n\n`;

    if (activeOptions.length > 0) {
      output += `Active options (${activeOptions.length}):\n`;
      activeOptions.forEach((opt, index) => {
        output += `  ${index + 1}. "${opt.title}"\n`;
      });
    }

    if (archivedOptions.length > 0) {
      output += `\nArchived options (${archivedOptions.length}):\n`;
      archivedOptions.forEach((opt, index) => {
        output += `  ${activeOptions.length + index + 1}. "${opt.title}" (archived)\n`;
      });
    }

    output += `\nTotal: ${options.length} option${options.length !== 1 ? 's' : ''}`;
    if (archivedOptions.length > 0) {
      output += ` (${activeOptions.length} active, ${archivedOptions.length} archived)`;
    }

    // Add helpful hint
    const exampleOption = activeOptions[0]?.title || options[0]?.title;
    output += `\n\nHint: Use the option title (e.g., "${exampleOption}") when setting this attribute value.`;

    return output;
  },
};

export const getAttributeOptionsDefinition = defineOperationTool({
  name: 'records_get_attribute_options',
  facts: {
    operation: {
      authRequired: true,
      pagination: { kind: 'none', supported: false, cap: null },
      action: 'metadata',
      resourceTypes: [
        'companies',
        'people',
        'deals',
        'tasks',
        'lists',
        'records',
      ],
      customObjectSlugs: true,
      readOnly: true,
      destructive: false,
      idempotent: true,
    },
    guidance: {
      capability:
        'List valid options for select, multi-select, and status attributes on standard objects, custom objects, or lists.',
      boundaries: 'return options for text, number, or other non-option types.',
      constraints:
        'Requires resource_type (standard object, custom object slug, or "lists") and attribute slug or ID; supply list_id when resource_type is "lists"; notes have no attribute options endpoint.',
      recovery:
        'Discover valid object or list attribute slugs, then retry with the API slug.',
      alternatives: [
        'objects_list',
        'lists_get_attributes',
        'records_discover_attributes',
      ],
    },
  },
  inputSchema: getAttributeOptionsSchema,
});
