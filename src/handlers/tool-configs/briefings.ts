import type { Tool } from '@modelcontextprotocol/server';
import { z } from 'zod';
import { TOOL_NAMES } from '@/constants/tool-names.js';
import type { ToolConfig } from '@/handlers/tool-types.js';
import { defineOperationTool } from '@/handlers/tools/operation-descriptor.js';
import {
  accountBriefResultContract,
  dealBriefResultContract,
  personBriefResultContract,
  type resultContract,
} from '@/handlers/tools/result-schemas.js';
import {
  BRIEFING_DEFAULT_CAP,
  BRIEFING_MAX_CAP,
  BriefingReadError,
} from '@/services/briefings/types.js';
import {
  buildAccountBrief,
  buildDealBrief,
  buildPersonBrief,
} from '@/services/briefings/index.js';
import {
  formatAccountBriefResult,
  formatDealBriefResult,
  formatPersonBriefResult,
} from '@/services/briefings/formatters.js';

const capField = (label: string) =>
  z
    .number()
    .int()
    .min(0)
    .max(BRIEFING_MAX_CAP)
    .default(BRIEFING_DEFAULT_CAP)
    .describe(
      `Maximum ${label} to include (0 skips the section, max ${BRIEFING_MAX_CAP}, default ${BRIEFING_DEFAULT_CAP}).`
    );

const accountBriefInput = z.strictObject({
  company_id: z.guid().describe('Attio company record UUID.'),
  max_people: capField('linked people'),
  max_deals: capField('linked deals'),
  max_notes: capField('recent notes'),
  max_threads: capField('comment threads'),
  max_meetings: capField('recent meetings'),
});

const dealBriefInput = z.strictObject({
  deal_id: z.guid().describe('Attio deal record UUID.'),
  max_people: capField('associated people'),
  max_notes: capField('recent notes'),
  max_threads: capField('comment threads'),
  max_meetings: capField('recent meetings'),
});

const personBriefInput = z.strictObject({
  person_id: z.guid().describe('Attio person record UUID.'),
  max_deals: capField('linked deals'),
  max_notes: capField('recent notes'),
  max_threads: capField('comment threads'),
  max_meetings: capField('recent meetings'),
});

function parseArgs<T>(schema: z.ZodType<T>, args: unknown): T {
  const result = schema.safeParse(args);
  if (result.success) return result.data;
  const field = result.error.issues[0]?.path[0];
  throw new BriefingReadError(
    400,
    field
      ? `Invalid or missing ${String(field)}. Provide a valid Attio UUID and numeric caps between 0 and ${BRIEFING_MAX_CAP}.`
      : 'Invalid briefing arguments. Check the tool input schema.'
  );
}

function defineBriefingTool<T>({
  name,
  resourceTypes,
  capability,
  constraints,
  alternatives,
  input,
  example,
  contract,
  read,
  formatResult,
}: {
  name: string;
  resourceTypes: string[];
  capability: string;
  constraints: string;
  alternatives: readonly string[];
  input: z.ZodType<T>;
  example: unknown;
  contract: ReturnType<typeof resultContract>;
  read: (args: T) => Promise<unknown>;
  formatResult: (result: unknown) => string;
}) {
  const config = {
    name,
    ...contract,
    handler: (args: unknown) => read(parseArgs(input, args)),
    structuredOutput: (result: Record<string, unknown>) => result,
    formatResult,
  } satisfies ToolConfig;

  const definition = defineOperationTool({
    name,
    inputSchema: {
      ...z.toJSONSchema(input, { target: 'draft-7', io: 'input' }),
      examples: [example],
    } as Tool['inputSchema'],
    facts: {
      operation: {
        action: 'read',
        resourceTypes,
        customObjectSlugs: false,
        authRequired: true,
        readOnly: true,
        destructive: false,
        idempotent: true,
        pagination: {
          kind: 'none',
          supported: false,
          cap: BRIEFING_MAX_CAP,
        },
      },
      guidance: {
        capability,
        boundaries: 'mutate CRM records, notes, threads, or meetings.',
        constraints,
        recovery:
          'Check section_errors for missing read scopes or use records_search to verify the UUID.',
        alternatives,
      },
    },
  });

  return { config, definition };
}

const EXAMPLE_UUID = '550e8400-e29b-41d4-a716-446655440000';

const accountBriefTool = defineBriefingTool({
  name: TOOL_NAMES.ACCOUNT_BRIEF,
  resourceTypes: ['companies'],
  capability:
    'Assemble a token-budgeted account briefing for one company with linked people, deals, notes, threads, and meetings.',
  constraints:
    'Requires company_id UUID; caps default to 5 (0–25). Reports partial section failures explicitly in section_errors.',
  alternatives: [
    'records_get_details',
    'notes_list',
    'threads_list',
    'meetings_list',
  ],
  input: accountBriefInput,
  example: { company_id: EXAMPLE_UUID, max_notes: 5, max_meetings: 3 },
  contract: accountBriefResultContract,
  read: buildAccountBrief,
  formatResult: formatAccountBriefResult,
});

const dealBriefTool = defineBriefingTool({
  name: TOOL_NAMES.DEAL_BRIEF,
  resourceTypes: ['deals'],
  capability:
    'Assemble a token-budgeted deal briefing with stage, value, associated company/people, notes, threads, and meetings.',
  constraints:
    'Requires deal_id UUID; caps default to 5 (0–25). Reports partial section failures explicitly in section_errors.',
  alternatives: [
    'records_get_details',
    'notes_list',
    'threads_list',
    'meetings_list',
  ],
  input: dealBriefInput,
  example: { deal_id: EXAMPLE_UUID, max_notes: 5, max_threads: 5 },
  contract: dealBriefResultContract,
  read: buildDealBrief,
  formatResult: formatDealBriefResult,
});

const personBriefTool = defineBriefingTool({
  name: TOOL_NAMES.PERSON_BRIEF,
  resourceTypes: ['people'],
  capability:
    'Assemble a token-budgeted person briefing with company, deals, interaction timestamps, notes, threads, and meetings.',
  constraints:
    'Requires person_id UUID; caps default to 5 (0–25). Reports partial section failures explicitly in section_errors.',
  alternatives: [
    'records_get_details',
    'records_get_interactions',
    'notes_list',
    'meetings_list',
  ],
  input: personBriefInput,
  example: { person_id: EXAMPLE_UUID, max_deals: 5, max_meetings: 3 },
  contract: personBriefResultContract,
  read: buildPersonBrief,
  formatResult: formatPersonBriefResult,
});

const briefingTools = [accountBriefTool, dealBriefTool, personBriefTool];

export const briefingToolConfigs = Object.fromEntries(
  briefingTools.map(({ config }) => [config.name, config])
);
export const briefingToolDefinitions = briefingTools.map(
  ({ definition }) => definition
);
