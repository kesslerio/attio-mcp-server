import { TOOL_DEFINITIONS, findToolConfig } from '@/handlers/tools/registry.js';
import { filterAllowedTools } from '@/config/tool-mode.js';
import { getAllPrompts } from '@/prompts/templates/index.js';
import {
  buildCapabilityManifest,
  type CapabilityManifest,
} from '@/handlers/tool-configs/universal/capabilities.js';
import {
  STATIC_CAPABILITIES_RESOURCE_URI,
  type StaticCatalogResourceUri,
} from '@/utils/uri-parser.js';
import type {
  Resource,
  ResourceTemplateType,
  Tool,
} from '@modelcontextprotocol/server';

import type { OperationTool } from '@/handlers/tool-types.js';
import { projectOperationTool } from '@/handlers/tools/operation-descriptor.js';

export interface ToolsListPayload {
  tools: Tool[];
}

export interface ResourcesListPayload {
  resources: Resource[];
}

export interface ResourceTemplatesListPayload {
  resourceTemplates: ResourceTemplateType[];
}

export interface StaticResourceCatalog {
  schemaVersion: number;
  uri: StaticCatalogResourceUri;
  mode: CapabilityManifest['mode'];
  authorization: CapabilityManifest['authorization'];
  toolCount: number;
  tools: CapabilityManifest['tools'];
  resourceTemplates: ResourceTemplateType[];
  browsing: {
    discoveryMode: 'static';
    templatesGuaranteeExistenceOrAccess: false;
    note: string;
  };
}

export interface ModernRequestCacheContext {
  mcpReq?: {
    envelope?: unknown;
    inputResponses?: Record<string, unknown>;
    requestState?: () => unknown;
  };
}

export const STATIC_CACHEABLE_HINT = {
  ttlMs: 60_000,
  cacheScope: 'public',
} as const;

export const NON_CACHEABLE_HINT = {
  ttlMs: 0,
  cacheScope: 'private',
} as const;

/**
 * Returns true when a request arrived over the modern 2026-07-28 envelope.
 * Legacy 2025-era requests have no envelope and never emit cache fields.
 */
export function isModernRequest(extra?: ModernRequestCacheContext): boolean {
  return Boolean(extra?.mcpReq?.envelope);
}

/**
 * Returns true when a 2026-07-28 modern request carries multi-round-trip
 * retry fields (`inputResponses` or `requestState`), making the response
 * non-cacheable. Legacy 2025-era requests have no envelope and never emit
 * cache fields.
 */
export function isNonCacheableModernRequest(
  extra?: ModernRequestCacheContext
): boolean {
  if (!isModernRequest(extra)) {
    return false;
  }
  return (
    extra?.mcpReq?.inputResponses !== undefined ||
    extra?.mcpReq?.requestState?.() !== undefined
  );
}

const STATIC_RESOURCES: readonly Resource[] = [
  {
    uri: STATIC_CAPABILITIES_RESOURCE_URI,
    name: 'capabilities',
    description:
      'Static capability manifest, permitted tool schemas, and addressable resource URI templates for the active server mode. Contains no workspace data or credentials.',
    mimeType: 'application/json',
  },
];

const STATIC_RESOURCE_TEMPLATES: readonly ResourceTemplateType[] = [
  {
    uriTemplate: 'attio://companies/{id}',
    name: 'company',
    description:
      'Addressable Attio company record URI by record ID; existence and authorization are checked on read',
    mimeType: 'application/json',
  },
  {
    uriTemplate: 'attio://people/{id}',
    name: 'person',
    description:
      'Addressable Attio person record URI by record ID; existence and authorization are checked on read',
    mimeType: 'application/json',
  },
  {
    uriTemplate: 'attio://lists/{id}',
    name: 'list',
    description:
      'Addressable Attio list definition URI by list ID; existence and authorization are checked on read',
    mimeType: 'application/json',
  },
];

import { MCP_APP_RESOURCES } from '@/ui/index.js';

export function getStaticResourcesPayload(): ResourcesListPayload {
  return {
    resources: [
      ...STATIC_RESOURCES.map((resource) => ({ ...resource })),
      ...MCP_APP_RESOURCES.map((resource) => ({ ...resource })),
    ],
  };
}

export function getResourceTemplatesPayload(): ResourceTemplatesListPayload {
  return {
    resourceTemplates: STATIC_RESOURCE_TEMPLATES.map((template) => ({
      ...template,
    })),
  };
}

/**
 * Static capabilities and resource catalog served at `attio://catalog/capabilities`.
 *
 * Derived directly from the active mode's permitted tool descriptors and static
 * URI templates. Requires no credentials and makes zero CRM calls.
 */
export function getStaticResourceCatalog(): StaticResourceCatalog {
  const manifest = getCapabilityManifest();
  return {
    schemaVersion: manifest.schemaVersion,
    uri: STATIC_CAPABILITIES_RESOURCE_URI,
    mode: manifest.mode,
    authorization: { ...manifest.authorization },
    toolCount: manifest.toolCount,
    tools: manifest.tools,
    resourceTemplates: getResourceTemplatesPayload().resourceTemplates,
    browsing: {
      discoveryMode: 'static',
      templatesGuaranteeExistenceOrAccess: false,
      note: 'Resource discovery is static and makes no CRM calls. URI templates describe addressability only and never promise that a record exists or is authorized. Use explicit search and list tools to browse workspace records, then read authorized URIs directly.',
    },
  };
}

export interface PromptSummary {
  id: string;
  name: string;
  description: string;
  category: string;
}

export interface PromptsListPayload {
  prompts: PromptSummary[];
}

export function getPermittedToolDescriptors(): OperationTool[] {
  const allTools: OperationTool[] = [];

  for (const toolDefs of Object.values(TOOL_DEFINITIONS)) {
    if (!toolDefs) {
      continue;
    }

    if (Array.isArray(toolDefs)) {
      allTools.push(...(toolDefs as OperationTool[]));
      continue;
    }

    if (typeof toolDefs === 'object') {
      allTools.push(...(Object.values(toolDefs) as OperationTool[]));
    }
  }

  const allowed = filterAllowedTools(allTools) as OperationTool[];
  return allowed.map((tool) => {
    const outputSchema = findToolConfig(tool.name)?.toolConfig.outputSchema;
    return { ...tool, ...(outputSchema ? { outputSchema } : {}) };
  });
}

export function getToolsListPayload(): ToolsListPayload {
  const descriptors = getPermittedToolDescriptors();
  const permitted = new Set(descriptors.map((tool) => tool.name));
  return {
    tools: descriptors.map((tool) => projectOperationTool(tool, permitted)),
  };
}

/**
 * The permitted capability manifest for the active server mode.
 *
 * It is a projection of the very same mode-filtered descriptors that
 * `tools/list` advertises, so the manifest and the advertised surface cannot
 * disagree, and building it needs no credential and no Attio call.
 */
export function getCapabilityManifest(): CapabilityManifest {
  return buildCapabilityManifest(getPermittedToolDescriptors());
}

export function getPromptsListPayload(): PromptsListPayload {
  const prompts = getAllPrompts();
  return {
    prompts: prompts.map((prompt) => ({
      id: prompt.id,
      name: prompt.title,
      description: prompt.description,
      category: prompt.category,
    })),
  };
}
