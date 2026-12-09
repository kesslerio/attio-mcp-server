import type { Tool } from '@modelcontextprotocol/server';
import type {
  OperationTool,
  ToolOperationFacts,
} from '@/handlers/tool-types.js';
import {
  formatCapabilityGuidance,
  type CapabilityGuidance,
} from '@/handlers/tools/standards/index.js';
import { TOOL_UI_RESOURCE_URI } from '@/ui/index.js';

/** Define facts beside a tool's schema, with no independently authored hints. */
export function defineOperationTool<
  T extends {
    facts: ToolOperationFacts;
    annotations?: Record<string, unknown>;
  },
>(definition: T) {
  return {
    ...definition,
    get description(): string {
      return formatCapabilityGuidance(definition.facts.guidance);
    },
    get annotations(): Record<string, unknown> {
      const { operation } = definition.facts;
      return {
        ...definition.annotations,
        readOnlyHint: operation.readOnly,
        destructiveHint: operation.destructive,
        idempotentHint: operation.idempotent,
        openWorldHint: definition.annotations?.openWorldHint ?? true,
      };
    },
  };
}

/** Restrict selection advice to the same permitted set as discovery itself. */
export function permittedOperationGuidance(
  tool: OperationTool,
  permitted: ReadonlySet<string>
): CapabilityGuidance | null {
  if (!tool.facts) return null;
  return {
    ...tool.facts.guidance,
    alternatives: (tool.facts.guidance.alternatives ?? []).filter(
      (name) => name === 'tools/list' || permitted.has(name)
    ),
  };
}

function stripSchemaExamples(node: unknown): unknown {
  if (Array.isArray(node)) {
    return node.map(stripSchemaExamples);
  }
  if (!node || typeof node !== 'object') {
    return node;
  }
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(node as Record<string, unknown>)) {
    if (key === 'example' || key === 'examples' || key === '$schema') continue;
    out[key] = stripSchemaExamples(value);
  }
  return out;
}

function formatConciseToolDescription(guidance: CapabilityGuidance): string {
  const cap = guidance.capability.trim();
  const base = cap.endsWith('.') ? cap : `${cap}.`;
  return base;
}

/** Strip internal facts and render concise MCP descriptor fields for tools/list (R2). */
export function projectOperationTool(
  descriptor: OperationTool,
  permitted: ReadonlySet<string>
): Tool {
  const { facts, ...tool } = descriptor;
  const guidance = permittedOperationGuidance(descriptor, permitted);
  const uiResourceUri = TOOL_UI_RESOURCE_URI[descriptor.name];
  const existingMeta = (tool as { _meta?: Record<string, unknown> })._meta;
  const compactInputSchema = tool.inputSchema
    ? (stripSchemaExamples(tool.inputSchema) as Tool['inputSchema'])
    : tool.inputSchema;
  return {
    ...tool,
    ...(compactInputSchema ? { inputSchema: compactInputSchema } : {}),
    ...(guidance
      ? { description: formatConciseToolDescription(guidance) }
      : {}),
    ...(uiResourceUri
      ? {
          _meta: {
            ...existingMeta,
            ui: { resourceUri: uiResourceUri },
          },
        }
      : {}),
    annotations: {
      openWorldHint: true,
      ...tool.annotations,
      ...(facts
        ? {
            readOnlyHint: facts.operation.readOnly,
            destructiveHint: facts.operation.destructive,
            idempotentHint: facts.operation.idempotent,
          }
        : {}),
    },
  };
}
