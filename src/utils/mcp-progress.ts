/**
 * Request-scoped MCP `notifications/progress` emitter (#1432).
 *
 * Uses AsyncLocalStorage so long-running handlers (reports_run,
 * notes_search_content, transcripts_search, batches, briefings) can emit
 * monotonic, sanitized progress updates whenever the client supplies
 * `_meta.progressToken`, and silently no-op otherwise.
 */

import { AsyncLocalStorage } from 'node:async_hooks';

export type ProgressToken = string | number;

export interface ProgressNotificationParams {
  [key: string]: unknown;
  progressToken: ProgressToken;
  progress: number;
  total?: number;
  message?: string;
}

export type ProgressNotifyFn = (notification: {
  method: 'notifications/progress';
  params: ProgressNotificationParams;
}) => Promise<void> | void;

interface ProgressContextState {
  token: ProgressToken;
  notify: ProgressNotifyFn;
  lastProgress: number;
}

const progressStorage = new AsyncLocalStorage<ProgressContextState>();

const MAX_PROGRESS_MESSAGE_CHARS = 160;

function sanitizeProgressMessage(message?: string): string | undefined {
  if (!message) return undefined;
  const singleLine = message.replace(/\s+/g, ' ').trim();
  if (!singleLine) return undefined;
  return singleLine.length > MAX_PROGRESS_MESSAGE_CHARS
    ? `${singleLine.slice(0, MAX_PROGRESS_MESSAGE_CHARS - 1)}…`
    : singleLine;
}

/**
 * Run `fn` with a request-scoped progress reporter bound to `progressToken`.
 * When `progressToken` or `notify` is absent, runs `fn` directly with zero overhead.
 */
export function runWithProgressContext<T>(
  progressToken: ProgressToken | undefined,
  notify: ProgressNotifyFn | undefined,
  fn: () => Promise<T>
): Promise<T> {
  if (progressToken === undefined || !notify) {
    return fn();
  }
  return progressStorage.run(
    {
      token: progressToken,
      notify,
      lastProgress: -1,
    },
    fn
  );
}

/**
 * Emit a monotonic `notifications/progress` update for the active MCP request.
 * No-ops when no progressToken is bound; never throws on transport errors.
 */
export async function emitProgress(update: {
  progress: number;
  total?: number;
  message?: string;
}): Promise<void> {
  const state = progressStorage.getStore();
  if (!state) return;
  if (!Number.isFinite(update.progress) || update.progress < 0) return;

  // Guarantee monotonic progress per MCP spec
  const nextProgress =
    update.progress <= state.lastProgress
      ? state.lastProgress + 1
      : update.progress;
  state.lastProgress = nextProgress;

  const message = sanitizeProgressMessage(update.message);
  const params: ProgressNotificationParams = {
    progressToken: state.token,
    progress: nextProgress,
    ...(update.total !== undefined && Number.isFinite(update.total)
      ? { total: update.total }
      : {}),
    ...(message ? { message } : {}),
  };

  try {
    await state.notify({
      method: 'notifications/progress',
      params,
    });
  } catch {
    // Progress notifications are best-effort; never fail the tool call.
  }
}
