/**
 * v3.0 tool name resolution.
 *
 * All v2 call-only migration aliases were removed in v3.0.0.
 * `resolveToolName` is kept as a pass-through compatibility boundary for
 * callers that normalize tool names prior to policy/registry checks.
 */

import { assertToolNameMigrationIntegrity } from '@/constants/tool-names.js';

export interface ToolAliasDefinition {
  target: string;
  reason?: string;
  since?: string;
  removal?: string;
}

assertToolNameMigrationIntegrity();

export const TOOL_ALIAS_REGISTRY: Readonly<
  Record<string, ToolAliasDefinition>
> = Object.freeze({});

export interface ToolAliasResolution {
  name: string;
  alias?: { alias: string; definition: ToolAliasDefinition };
}

export function resolveToolName(toolName: string): ToolAliasResolution {
  return { name: toolName };
}

export function getToolAliasRegistry(): Readonly<
  Record<string, ToolAliasDefinition>
> {
  return TOOL_ALIAS_REGISTRY;
}

export function getToolAliasEntries(): Array<[string, ToolAliasDefinition]> {
  return [];
}
