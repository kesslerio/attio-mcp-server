/**
 * MCP Elicitation helper (`inputRequired` / `acceptedContent`) for interactive
 * confirmations and disambiguation (#1428).
 *
 * - Activates ONLY when the connected client advertises `elicitation` capability
 *   (either per-request `_meta` envelope on 2026-07-28 or `initialize` on 2025-era).
 * - Headless / non-elicitation clients retain the existing `dry_run` +
 *   `plan_fingerprint` / structured error fallback unchanged.
 * - Never bypasses MCP write governance (`MCP_READ_ONLY_MODE`,
 *   `MCP_DISABLE_DELETES`, `MCP_PROTECTED_FIELDS`).
 */

import {
  acceptedContent,
  inputRequired,
  inputResponse,
  type CallToolResult,
  type InputRequiredResult,
  type Server,
} from '@modelcontextprotocol/server';
import { z } from 'zod';
import { TOOL_NAMES } from '@/constants/tool-names.js';
import {
  isDeleteOnlyTool,
  isDeletesDisabled,
  isReadOnlyMode,
  parseReadOnlyFlag,
} from '@/config/write-governance.js';
import { resolveToolName } from '@/config/tool-aliases.js';

export const CONFIRM_ELICITATION_KEY = 'confirm_action';

const confirmSchema = z.object({
  confirm: z
    .boolean()
    .describe('Check to confirm executing this CRM mutation.'),
});

export interface ElicitationRequestExtra {
  mcpReq?: {
    envelope?: {
      clientCapabilities?: {
        elicitation?: unknown;
      };
    };
    inputResponses?: Record<string, unknown>;
  };
}

/**
 * Returns true when the connected client declared form-mode elicitation support.
 */
export function clientSupportsFormElicitation(
  extra?: ElicitationRequestExtra,
  server?: Pick<Server, 'getClientCapabilities'>
): boolean {
  const envCap = extra?.mcpReq?.envelope?.clientCapabilities?.elicitation;
  if (envCap !== undefined && envCap !== false && envCap !== null) {
    return true;
  }
  const initCap = server?.getClientCapabilities?.()?.elicitation;
  return initCap !== undefined && initCap !== null;
}

export type ConfirmationState = 'pending' | 'accepted' | 'declined';

/**
 * Inspect `inputResponses` for a previously issued confirmation elicitation.
 */
export function readConfirmationResponse(
  inputResponses: Record<string, unknown> | undefined,
  key = CONFIRM_ELICITATION_KEY
): ConfirmationState {
  if (!inputResponses || !(key in inputResponses)) {
    return 'pending';
  }
  const accepted = acceptedContent(inputResponses, key, confirmSchema);
  if (accepted) {
    return accepted.confirm === true ? 'accepted' : 'declined';
  }
  const view = inputResponse(inputResponses, key);
  if (
    view.kind === 'elicit' &&
    (view.action === 'decline' || view.action === 'cancel')
  ) {
    return 'declined';
  }
  return 'pending';
}

/**
 * Build an `inputRequired` form elicitation asking the user to confirm a mutation.
 */
export function buildConfirmationElicitation(
  message: string,
  key = CONFIRM_ELICITATION_KEY
): InputRequiredResult {
  return inputRequired({
    inputRequests: {
      [key]: inputRequired.elicit({
        message,
        requestedSchema: {
          type: 'object',
          properties: {
            confirm: {
              type: 'boolean',
              title: 'Confirm mutation',
              description: message,
              default: false,
            },
          },
          required: ['confirm'],
        },
      }),
    },
  });
}

/**
 * Build an `inputRequired` form elicitation asking the user to pick one record
 * ID when an upsert or lookup encounters multiple ambiguous candidates.
 */
export function buildDisambiguationElicitation(params: {
  message: string;
  options: readonly { id: string; label: string }[];
  key?: string;
}): InputRequiredResult {
  const key = params.key ?? 'select_record';
  return inputRequired({
    inputRequests: {
      [key]: inputRequired.elicit({
        message: params.message,
        requestedSchema: {
          type: 'object',
          properties: {
            selected_record_id: {
              type: 'string',
              title: 'Select record',
              enum: params.options.map((o) => o.id),
              enumNames: params.options.map((o) => o.label),
            },
          },
          required: ['selected_record_id'],
        },
      }),
    },
  });
}

export type ElicitationGateOutcome =
  | { action: 'proceed'; updatedArgs?: Record<string, unknown> }
  | { action: 'elicit'; result: InputRequiredResult }
  | { action: 'cancelled'; result: CallToolResult };

/**
 * Evaluate whether an interactive client should be elicited for confirmation
 * before executing a high-impact mutation (`records_merge`, `records_batch_rollback`,
 * or opt-in `MCP_ELICIT_DELETES=true` on delete tools).
 */
export function evaluateToolElicitationGate(params: {
  toolName: string;
  args: Record<string, unknown>;
  extra?: ElicitationRequestExtra;
  server?: Pick<Server, 'getClientCapabilities'>;
}): ElicitationGateOutcome {
  if (!clientSupportsFormElicitation(params.extra, params.server)) {
    return { action: 'proceed' };
  }

  const { name: canonical } = resolveToolName(params.toolName);

  // Governance always takes precedence — let dispatcher return PERMISSION_DENIED.
  if (isReadOnlyMode()) {
    return { action: 'proceed' };
  }
  if (isDeletesDisabled() && isDeleteOnlyTool(canonical)) {
    return { action: 'proceed' };
  }

  const args = params.args;
  const inputResponses = params.extra?.mcpReq?.inputResponses;

  const isMergeConfirmNeeded =
    canonical === TOOL_NAMES.MERGE_RECORDS &&
    args.dry_run === false &&
    args.confirm !== true;

  const isRollbackConfirmNeeded =
    canonical === 'records_batch_rollback' &&
    args.dry_run === false &&
    args.confirm !== true;

  const isDeleteConfirmNeeded =
    parseReadOnlyFlag(process.env.MCP_ELICIT_DELETES) &&
    isDeleteOnlyTool(canonical);

  if (
    !isMergeConfirmNeeded &&
    !isRollbackConfirmNeeded &&
    !isDeleteConfirmNeeded
  ) {
    return { action: 'proceed' };
  }

  const state = readConfirmationResponse(inputResponses);
  if (state === 'declined') {
    return {
      action: 'cancelled',
      result: {
        content: [
          {
            type: 'text',
            text: `Cancelled ${canonical}: user declined confirmation.`,
          },
        ],
        isError: false,
      },
    };
  }

  if (state === 'accepted') {
    if (isMergeConfirmNeeded || isRollbackConfirmNeeded) {
      return {
        action: 'proceed',
        updatedArgs: { ...args, confirm: true },
      };
    }
    return { action: 'proceed' };
  }

  const promptMessage = isMergeConfirmNeeded
    ? `Confirm merging records in "${String(args.resource_type ?? 'unknown')}" (keep: ${String(args.keep_record_id ?? '?')}, leftover: ${String(args.leftover_record_id ?? '?')})?`
    : isRollbackConfirmNeeded
      ? `Confirm rolling back batch snapshot "${String(args.snapshot_id ?? '?')}"?`
      : `Confirm destructive delete via ${canonical}?`;

  return {
    action: 'elicit',
    result: buildConfirmationElicitation(promptMessage),
  };
}
