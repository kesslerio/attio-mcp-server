/**
 * MCP `completion/complete` handler (#1433).
 *
 * Provides deterministic, prefix-filtered argument completions for prompts and
 * resource templates with zero upstream Attio API calls (works offline and
 * without credentials).
 */

import type { Server } from '@modelcontextprotocol/server';

const MAX_COMPLETION_VALUES = 100;

/** Static completion catalogs keyed by argument name (lowercase). */
const ARGUMENT_COMPLETIONS: Readonly<Record<string, readonly string[]>> = {
  resource_type: ['companies', 'people', 'deals', 'tasks', 'notes', 'records'],
  object: ['companies', 'people', 'deals', 'tasks'],
  object_slug: ['companies', 'people', 'deals', 'tasks'],
  parent_object: ['companies', 'people', 'deals', 'tasks'],
  target: ['companies', 'people', 'deals', 'tasks', 'objects', 'lists'],
  target_type: ['object', 'list'],
  type: ['companies', 'people', 'deals', 'lists', 'tasks', 'notes'],
  format: ['table', 'json', 'ids', 'markdown', 'plaintext'],
  bucket: ['day', 'week', 'month', 'quarter'],
  sort_order: ['asc', 'desc'],
  mode: ['replace', 'append', 'prepend'],
  timeframe: [
    'today',
    'yesterday',
    'this_week',
    'last_week',
    'this_month',
    'last_month',
    'this_quarter',
    'this_year',
  ],
  stage: [
    'Lead',
    'Qualified',
    'Discovery',
    'Proposal',
    'Negotiation',
    'Closed Won',
    'Closed Lost',
  ],
  event_type: [
    'record.created',
    'record.updated',
    'record.deleted',
    'record.merged',
    'list-entry.created',
    'list-entry.updated',
    'list-entry.deleted',
    'note.created',
    'note.updated',
    'note.deleted',
    'task.created',
    'task.updated',
    'task.deleted',
  ],
};

export interface CompletionResultPayload {
  [key: string]: unknown;
  values: string[];
  total: number;
  hasMore: boolean;
}

/**
 * Resolve prefix-filtered static completions for a prompt or resource argument.
 */
export function resolveStaticCompletions(params: {
  refType: 'ref/prompt' | 'ref/resource';
  refIdentifier: string;
  argumentName: string;
  argumentValue: string;
}): CompletionResultPayload {
  const normalizedArg = params.argumentName.trim().toLowerCase();
  const prefix = params.argumentValue.trim().toLowerCase();

  let candidates: readonly string[] = ARGUMENT_COMPLETIONS[normalizedArg] ?? [];

  if (
    params.refType === 'ref/resource' &&
    params.refIdentifier.startsWith('attio://') &&
    normalizedArg === 'type'
  ) {
    candidates = ARGUMENT_COMPLETIONS.type;
  }

  const matched = prefix
    ? candidates.filter((c) => c.toLowerCase().startsWith(prefix))
    : [...candidates];

  const values = matched.slice(0, MAX_COMPLETION_VALUES);
  return {
    values,
    total: matched.length,
    hasMore: matched.length > values.length,
  };
}

/**
 * Register MCP `completion/complete` handler on the server instance.
 */
export function registerCompletionHandlers(server: Server): void {
  server.setRequestHandler('completion/complete', async (request) => {
    const { ref, argument } = request.params;
    const refIdentifier =
      ref.type === 'ref/prompt' ? ref.name : (ref.uri ?? '');

    const completion = resolveStaticCompletions({
      refType: ref.type,
      refIdentifier,
      argumentName: argument.name,
      argumentValue: argument.value,
    });

    return { completion };
  });
}
