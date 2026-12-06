import { getErrorStatus } from '@/utils/error-utilities.js';
import type { ExecutionErrorCode } from '@/handlers/tools/result-schemas.js';
import { ConversationReadError } from '@/api/operations/conversations.js';
import { ThreadReadError } from '@/api/operations/threads.js';
import {
  BriefingReadError,
  type BriefingCollectionSection,
  type BriefingSectionError,
  type BriefingSingularSection,
} from '@/services/briefings/types.js';

/**
 * Execute async tasks with a strict upper bound on in-flight concurrency.
 */
export async function runBoundedTasks<T>(
  tasks: ReadonlyArray<() => Promise<T>>,
  concurrency: number
): Promise<T[]> {
  if (tasks.length === 0) return [];
  const limit = Math.max(1, Math.min(concurrency, tasks.length));
  const results = new Array<T>(tasks.length);
  let nextIndex = 0;

  async function worker(): Promise<void> {
    while (nextIndex < tasks.length) {
      const current = nextIndex;
      nextIndex += 1;
      results[current] = await tasks[current]();
    }
  }

  await Promise.all(Array.from({ length: limit }, () => worker()));
  return results;
}

/**
 * Map any error into a sanitized, secret-free section error suitable for
 * structuredContent and companion prose.
 */
export function classifySectionError(
  error: unknown,
  sectionName: string
): BriefingSectionError {
  const status = getErrorStatus(error);
  const authoredMessage =
    error instanceof ConversationReadError ||
    error instanceof ThreadReadError ||
    error instanceof BriefingReadError
      ? error.message
      : undefined;

  if (status === 401) {
    return {
      code: 'UNAUTHENTICATED',
      message:
        authoredMessage ??
        `Authentication required to read ${sectionName} from Attio.`,
      retryable: false,
    };
  }
  if (status === 403) {
    return {
      code: 'PERMISSION_DENIED',
      message:
        authoredMessage ??
        `Permission denied reading ${sectionName}. Check required Attio read scopes.`,
      retryable: false,
    };
  }
  if (status === 404) {
    return {
      code: 'NOT_FOUND',
      message:
        authoredMessage ??
        `Requested ${sectionName} resource was not found or is not accessible.`,
      retryable: false,
    };
  }
  if (status === 429) {
    return {
      code: 'RATE_LIMITED',
      message:
        authoredMessage ??
        `Attio rate-limited the ${sectionName} lookup. Retry shortly.`,
      retryable: true,
    };
  }
  if (status === 400 || status === 422) {
    return {
      code: 'VALIDATION_ERROR',
      message:
        authoredMessage ??
        `Attio rejected the ${sectionName} query parameters.`,
      retryable: false,
    };
  }
  if (status !== undefined && status >= 500) {
    return {
      code: 'UPSTREAM_UNAVAILABLE',
      message:
        authoredMessage ??
        `Attio returned an upstream error while reading ${sectionName}. Retry later.`,
      retryable: true,
    };
  }

  const code: ExecutionErrorCode = 'UPSTREAM_UNAVAILABLE';
  return {
    code,
    message:
      authoredMessage ??
      `Unable to read ${sectionName} from Attio. Retry later.`,
    retryable: true,
  };
}

export async function runCollectionSection<T>(
  sectionName: string,
  cap: number,
  fetcher: () => Promise<{ items: T[]; truncated?: boolean }>
): Promise<BriefingCollectionSection<T>> {
  if (cap <= 0) {
    return {
      status: 'ok',
      items: [],
      returned_count: 0,
      truncated: false,
    };
  }
  try {
    const result = await fetcher();
    const truncated = Boolean(result.truncated) || result.items.length > cap;
    const items = result.items.slice(0, cap);
    return {
      status: 'ok',
      items,
      returned_count: items.length,
      truncated,
    };
  } catch (error) {
    return {
      status: 'error',
      items: [],
      returned_count: 0,
      truncated: false,
      error: classifySectionError(error, sectionName),
    };
  }
}

export async function runSingularSection<T>(
  sectionName: string,
  fetcher: () => Promise<T | null>
): Promise<BriefingSingularSection<T>> {
  try {
    const item = await fetcher();
    return {
      status: 'ok',
      item,
    };
  } catch (error) {
    return {
      status: 'error',
      item: null,
      error: classifySectionError(error, sectionName),
    };
  }
}

/**
 * Collapse whitespace and enforce a strict character cap for untrusted text.
 */
export function truncateUntrustedText(
  text: string,
  maxChars: number
): { text: string; truncated: boolean } {
  const collapsed = text.replace(/\s+/g, ' ').trim();
  if (collapsed.length <= maxChars) {
    return { text: collapsed, truncated: false };
  }
  return {
    text: `${collapsed.slice(0, Math.max(0, maxChars - 3)).trimEnd()}...`,
    truncated: true,
  };
}

export function collectSectionErrors(
  sections: Record<
    string,
    { status: 'ok' | 'error'; error?: BriefingSectionError }
  >
): Record<string, BriefingSectionError> {
  const errors: Record<string, BriefingSectionError> = {};
  for (const [name, section] of Object.entries(sections)) {
    if (section.status === 'error' && section.error) {
      errors[name] = section.error;
    }
  }
  return errors;
}
