import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  buildDisambiguationElicitation,
  clientSupportsFormElicitation,
  CONFIRM_ELICITATION_KEY,
  evaluateToolElicitationGate,
} from '@/utils/mcp-elicitation.js';

describe('MCP Elicitation gate (#1428)', () => {
  const ORIGINAL_READ_ONLY = process.env.MCP_READ_ONLY_MODE;
  const ORIGINAL_DISABLE_DELETES = process.env.MCP_DISABLE_DELETES;
  const ORIGINAL_ELICIT_DELETES = process.env.MCP_ELICIT_DELETES;

  beforeEach(() => {
    delete process.env.MCP_READ_ONLY_MODE;
    delete process.env.MCP_DISABLE_DELETES;
    delete process.env.MCP_ELICIT_DELETES;
  });

  afterEach(() => {
    for (const [k, v] of [
      ['MCP_READ_ONLY_MODE', ORIGINAL_READ_ONLY],
      ['MCP_DISABLE_DELETES', ORIGINAL_DISABLE_DELETES],
      ['MCP_ELICIT_DELETES', ORIGINAL_ELICIT_DELETES],
    ] as const) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  });

  it('passes through unchanged for headless clients without elicitation capability', () => {
    expect(clientSupportsFormElicitation({}, undefined)).toBe(false);
    const gate = evaluateToolElicitationGate({
      toolName: 'records_merge',
      args: {
        resource_type: 'companies',
        keep_record_id: 'k1',
        leftover_record_id: 'l1',
        dry_run: false,
      },
      extra: { mcpReq: { envelope: { clientCapabilities: {} } } },
    });
    expect(gate).toEqual({ action: 'proceed' });
  });

  it('elicits confirmation for records_merge when dry_run=false and confirm is omitted, then promotes confirm=true on accept', () => {
    const elicitationExtra = {
      mcpReq: {
        envelope: { clientCapabilities: { elicitation: {} } },
      },
    };
    const first = evaluateToolElicitationGate({
      toolName: 'records_merge',
      args: {
        resource_type: 'companies',
        keep_record_id: 'k1',
        leftover_record_id: 'l1',
        dry_run: false,
      },
      extra: elicitationExtra,
    });
    expect(first.action).toBe('elicit');
    if (first.action === 'elicit') {
      expect(
        first.result.inputRequests?.[CONFIRM_ELICITATION_KEY]
      ).toBeDefined();
    }

    const accepted = evaluateToolElicitationGate({
      toolName: 'records_merge',
      args: {
        resource_type: 'companies',
        keep_record_id: 'k1',
        leftover_record_id: 'l1',
        dry_run: false,
      },
      extra: {
        mcpReq: {
          envelope: { clientCapabilities: { elicitation: {} } },
          inputResponses: {
            [CONFIRM_ELICITATION_KEY]: {
              action: 'accept',
              content: { confirm: true },
            },
          },
        },
      },
    });
    expect(accepted.action).toBe('proceed');
    if (accepted.action === 'proceed') {
      expect(accepted.updatedArgs?.confirm).toBe(true);
    }

    const declined = evaluateToolElicitationGate({
      toolName: 'records_merge',
      args: {
        resource_type: 'companies',
        keep_record_id: 'k1',
        leftover_record_id: 'l1',
        dry_run: false,
      },
      extra: {
        mcpReq: {
          envelope: { clientCapabilities: { elicitation: {} } },
          inputResponses: {
            [CONFIRM_ELICITATION_KEY]: { action: 'decline' },
          },
        },
      },
    });
    expect(declined.action).toBe('cancelled');
  });

  it('elicits confirmation for records_batch_rollback and opt-in MCP_ELICIT_DELETES while respecting governance', () => {
    const elicitationExtra = {
      mcpReq: { envelope: { clientCapabilities: { elicitation: {} } } },
    };

    const rollbackGate = evaluateToolElicitationGate({
      toolName: 'records_batch_rollback',
      args: { snapshot_id: 'snap-1', dry_run: false },
      extra: elicitationExtra,
    });
    expect(rollbackGate.action).toBe('elicit');

    process.env.MCP_ELICIT_DELETES = 'true';
    const deleteGate = evaluateToolElicitationGate({
      toolName: 'records_delete',
      args: { resource_type: 'tasks', record_id: 't1' },
      extra: elicitationExtra,
    });
    expect(deleteGate.action).toBe('elicit');

    // Governance takes precedence: when MCP_DISABLE_DELETES=true, skip elicitation so dispatcher returns PERMISSION_DENIED
    process.env.MCP_DISABLE_DELETES = 'true';
    const blockedGate = evaluateToolElicitationGate({
      toolName: 'records_delete',
      args: { resource_type: 'tasks', record_id: 't1' },
      extra: elicitationExtra,
    });
    expect(blockedGate.action).toBe('proceed');
  });

  it('builds a disambiguation picker elicitation for ambiguous matches', () => {
    const res = buildDisambiguationElicitation({
      message: 'Multiple contacts matched jane@acme.com',
      options: [
        { id: 'p1', label: 'Jane Doe (VP Sales)' },
        { id: 'p2', label: 'Jane Doe (Consultant)' },
      ],
    });
    expect(res.inputRequests?.select_record).toBeDefined();
  });
});
