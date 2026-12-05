import { TOOL_DEFINITIONS, findToolConfig } from '@/handlers/tools/registry.js';
import { filterAllowedTools } from '@/config/tool-mode.js';
import { getAllPrompts } from '@/prompts/templates/index.js';
import {
  buildCapabilityManifest,
  type CapabilityManifest,
} from '@/handlers/tool-configs/universal/capabilities.js';
import type { ResourceTemplateType, Tool } from '@modelcontextprotocol/server';

import type { OperationTool } from '@/handlers/tool-types.js';
import { projectOperationTool } from '@/handlers/tools/operation-descriptor.js';

export interface ToolsListPayload {
  tools: Tool[];
}

export interface ResourceTemplatesListPayload {
  resourceTemplates: ResourceTemplateType[];
}

export interface ModernRequestCacheContext {
  mcpReq?: {
    envelope?: unknown;
    inputResponses?: Record<string, unknown>;
    requestState?: () => unknown;
  };
}

export const NON_CACHEABLE_HINT = {
  ttlMs: 0,
  cacheScope: 'private',
} as const;

/**
 * Returns true when a 2026-07-28 modern request carries multi-round-trip
 * retry fields (`inputResponses` or `requestState`), making the response
 * non-cacheable. Legacy 2025-era requests have no envelope and never emit
 * cache fields.
 */
export function isNonCacheableModernRequest(
  extra?: ModernRequestCacheContext
): boolean {
  if (!extra?.mcpReq?.envelope) {
    return false;
  }
  return (
    extra.mcpReq.inputResponses !== undefined ||
    extra.mcpReq.requestState?.() !== undefined
  );
}

const STATIC_RESOURCE_TEMPLATES: readonly ResourceTemplateType[] = [
  {
    uriTemplate: 'attio://companies/{id}',
    name: 'company',
    description: 'Attio company record by record ID',
    mimeType: 'application/json',
  },
  {
    uriTemplate: 'attio://people/{id}',
    name: 'person',
    description: 'Attio person record by record ID',
    mimeType: 'application/json',
  },
  {
    uriTemplate: 'attio://lists/{id}',
    name: 'list',
    description: 'Attio list definition by list ID',
    mimeType: 'application/json',
  },
];

export function getResourceTemplatesPayload(): ResourceTemplatesListPayload {
  return {
    resourceTemplates: STATIC_RESOURCE_TEMPLATES.map((template) => ({
      ...template,
    })),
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
