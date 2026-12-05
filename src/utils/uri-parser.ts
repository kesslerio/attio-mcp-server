import { ResourceType } from '@/types/attio.js';

/** Static MCP resource URI publishing the mode-filtered capability and schema catalog. */
export const STATIC_CAPABILITIES_RESOURCE_URI =
  'attio://catalog/capabilities' as const;

export type StaticCatalogResourceUri = typeof STATIC_CAPABILITIES_RESOURCE_URI;

export type ParsedResourceTarget =
  | { kind: 'static'; uri: StaticCatalogResourceUri }
  | { kind: 'crm'; resourceType: ResourceType; id: string };

/**
 * Returns true when the URI addresses a static, CRM-independent catalog resource.
 */
export function isStaticCatalogUri(
  uri: string
): uri is StaticCatalogResourceUri {
  return uri === STATIC_CAPABILITIES_RESOURCE_URI;
}

/**
 * Parse an Attio resource URI into either a static catalog target or a CRM record/list target.
 *
 * @param uri - The URI to parse
 * @returns Parsed resource target
 * @throws Error if URI format or resource type is invalid
 */
export function parseResourceTarget(uri: string): ParsedResourceTarget {
  if (isStaticCatalogUri(uri)) {
    return { kind: 'static', uri };
  }
  const [resourceType, id] = parseResourceUri(uri);
  return { kind: 'crm', resourceType, id };
}

/**
 * Parse an Attio resource URI into resource type and ID
 *
 * @param uri - The URI to parse (format: attio://{type}/{id})
 * @returns Tuple of [resourceType, resourceId]
 * @throws Error if URI format is invalid
 */
export function parseResourceUri(uri: string): [ResourceType, string] {
  const match = uri.match(/^attio:\/\/([^/]+)\/([A-Za-z0-9._~-]+)$/);

  if (!match || match[2] === '.' || match[2] === '..') {
    throw new Error('Invalid resource URI format');
  }

  const [, typeStr, id] = match;

  // Validate resource type
  if (!Object.values(ResourceType).includes(typeStr as ResourceType)) {
    throw new Error('Unsupported resource type');
  }

  return [typeStr as ResourceType, id];
}

/**
 * Creates an Attio resource URI from a type and ID
 *
 * @param type - The resource type
 * @param id - The resource ID
 * @returns Formatted URI
 */
export function formatResourceUri(type: ResourceType, id: string): string {
  return `attio://${type}/${id}`;
}
