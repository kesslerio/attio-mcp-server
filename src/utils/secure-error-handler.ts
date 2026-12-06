/**
 * Secure error handler for API operations
 *
 * This module provides centralized error handling with automatic sanitization
 * for all API operations to prevent information disclosure.
 */

import {
  sanitizeErrorMessage,
  createSanitizedError,
} from '@/utils/error-sanitizer.js';
import { error as logError, OperationType } from '@/utils/logger.js';
import {
  getErrorMessage,
  ensureError,
  getErrorStatus,
} from '@/utils/error-utilities.js';
import {
  executionErrorSchema,
  executionErrorCodes,
  type ExecutionErrorCode,
} from '@/handlers/tools/result-schemas.js';
import type { CallToolResult } from '@modelcontextprotocol/server';
import { NetworkError } from '@/errors/api-errors.js';

const DEFAULT_STATUS_CODE = 500;

/**
 * Interface for Axios-like errors with response structure
 */
interface AxiosErrorLike {
  response?: {
    status: number;
    statusText?: string;
    data?: unknown;
  };
  request?: unknown;
  message: string;
}

/**
 * Interface for errors that have a status property
 */
interface ErrorWithStatus {
  status: number;
}

/**
 * Interface for errors that have a statusCode property
 */
interface ErrorWithStatusCode {
  statusCode: number;
}

/**
 * Type guard to check if an error has a status property
 */
const isStatusError = (error: unknown): error is ErrorWithStatus =>
  typeof error === 'object' &&
  error !== null &&
  'status' in error &&
  typeof (error as Record<string, unknown>).status === 'number';

/**
 * Type guard to check if an error has a statusCode property
 */
const isStatusCodeError = (error: unknown): error is ErrorWithStatusCode =>
  typeof error === 'object' &&
  error !== null &&
  'statusCode' in error &&
  typeof (error as Record<string, unknown>).statusCode === 'number';

/**
 * Type guard to check if an error is Axios-like
 */
const isAxiosLike = (error: unknown): error is AxiosErrorLike =>
  typeof error === 'object' &&
  error !== null &&
  'message' in error &&
  (('response' in error &&
    typeof (error as Record<string, unknown>).response === 'object') ||
    'request' in error);

const resolveStatusCode = (
  error: unknown,
  fallback: number | undefined = undefined
): number | undefined => {
  // Utilities know how to extract statuses from Axios, Attio API, and our wrapped
  // StructuredHttpError instances. Always check them first to respect that
  // centralised logic before falling back to heuristic property inspection.
  const statusFromUtilities = getErrorStatus(error);
  if (typeof statusFromUtilities === 'number') {
    return statusFromUtilities;
  }

  // Use type guards for better type safety
  if (isStatusCodeError(error)) {
    return error.statusCode;
  }

  if (isStatusError(error)) {
    return error.status;
  }

  // Check for Axios-like response structure
  if (isAxiosLike(error) && error.response) {
    return error.response.status;
  }

  return fallback;
};

const mapStatusToErrorType = (statusCode: number): string => {
  if (statusCode === 400) return 'validation_error';
  if (statusCode === 401) return 'authentication_error';
  if (statusCode === 403) return 'authorization_error';
  if (statusCode === 404) return 'not_found';
  if (statusCode === 429) return 'rate_limit';
  if (statusCode >= 500) return 'server_error';
  return 'internal_error';
};

const ERROR_SUGGESTIONS: Record<string, string> = {
  authentication_error: 'Verify the configured Attio credentials and retry.',
  authorization_error:
    'Confirm the workspace permissions allow this tool operation.',
  validation_error: 'Review the tool arguments for missing or invalid fields.',
  not_found: 'Check the provided identifiers or search filters and try again.',
  rate_limit: 'Wait a few seconds before retrying the request.',
  server_error:
    'Retry shortly. If the problem persists please contact support with the reference ID.',
  internal_error:
    'Retry the request. Contact support with the reference ID if it continues.',
  retry_exhausted:
    'The upstream service kept failing. Retry later or reach out to support with the reference ID.',
  batch_error:
    'Some items failed in the batch. Inspect the provided reference ID for details.',
  sanitized_error:
    'Retry the request. Contact support with the reference ID if it recurs.',
};

const DEFAULT_SUGGESTION =
  'Retry the request later. If it continues to fail contact support with the reference ID.';

/**
 * Error context for enhanced error handling
 */
export interface ErrorContext {
  operation: string;
  module: string;
  resourceType?: string;
  recordId?: string;
  userId?: string;
  correlationId?: string;
  requestId?: string;
  [key: string]: unknown;
}

/**
 * Enhanced error class with context and sanitization
 */
export class SecureApiError extends Error {
  public readonly statusCode: number;
  public readonly errorType: string;
  public readonly context: ErrorContext;
  public readonly originalError?: Error;
  public readonly safeMetadata?: Record<string, unknown>;

  constructor(
    message: string,
    statusCode: number,
    errorType: string,
    context: ErrorContext,
    originalError?: Error
  ) {
    // Always use sanitized message
    const sanitized = sanitizeErrorMessage(message, {
      includeContext: true,
      module: context.module,
      operation: context.operation,
    });

    super(sanitized);
    this.name = 'SecureApiError';
    this.statusCode = statusCode;
    this.errorType = errorType;
    this.context = context;
    this.originalError = originalError;

    // Extract safe metadata that can be exposed
    this.safeMetadata = {
      operation: context.operation,
      resourceType: context.resourceType,
      timestamp: new Date().toISOString(),
      ...(context.correlationId
        ? { correlationId: context.correlationId }
        : {}),
      ...(context.requestId ? { requestId: context.requestId } : {}),
    };

    // Maintain proper prototype chain
    Object.setPrototypeOf(this, SecureApiError.prototype);
  }

  /**
   * Get a safe JSON representation for API responses
   */
  toJSON(): Record<string, unknown> {
    return {
      error: {
        message: this.message,
        type: this.errorType,
        statusCode: this.statusCode,
        metadata: this.safeMetadata,
      },
    };
  }
}

/**
 * Wrap an async function with secure error handling
 *
 * @param fn - The async function to wrap
 * @param context - Error context for logging and sanitization
 * @returns Wrapped function with automatic error sanitization
 *
 * @example
 * ```typescript
 * const context = { operation: 'fetchData', module: 'DataService' };
 * const safeFetch = withSecureErrorHandling(
 *   async (id: string) => await api.getData(id),
 *   context
 * );
 *
 * try {
 *   const result = await safeFetch('user-123');
 * } catch (error) {
 *   // error is now a SecureApiError with sanitized message
 * }
 * ```
 */
export function withSecureErrorHandling<
  TArgs extends readonly unknown[],
  TReturn,
>(
  fn: (...args: TArgs) => Promise<TReturn>,
  context: ErrorContext
): (...args: TArgs) => Promise<TReturn> {
  return async (...args: TArgs): Promise<TReturn> => {
    try {
      return await fn(...args);
    } catch (error: unknown) {
      // Log the full error internally
      logError(
        context.module,
        `Operation failed: ${context.operation}`,
        error,
        context,
        context.operation,
        OperationType.API_CALL
      );

      // Determine status code
      const statusCode = resolveStatusCode(error) ?? DEFAULT_STATUS_CODE;
      const errorType = mapStatusToErrorType(statusCode);

      // Create secure error with sanitized message
      throw new SecureApiError(
        getErrorMessage(error, 'An unexpected error occurred'),
        statusCode,
        errorType,
        context,
        ensureError(error)
      );
    }
  };
}

/**
 * Create a secure error response for MCP tools
 */
export interface SecureErrorResponse {
  success: false;
  error: {
    message: string;
    type: string;
    statusCode?: number;
    suggestion?: string;
    correlationId?: string;
    requestId?: string;
  };
}

export interface SecureErrorResponseOptions extends Partial<ErrorContext> {
  suggestion?: string;
  errorType?: string;
}

export interface SecureToolErrorOptions extends SecureErrorResponseOptions {
  fallbackMessage?: string;
  includeReferenceInMessage?: boolean;
  clientMessage?: string;
  /**
   * When true, `clientMessage` is a server-authored, secret-free policy message
   * that is preserved verbatim instead of being replaced by a generic canned
   * message in production.
   */
  trustedClientMessage?: boolean;
  uncertainMutation?: boolean;
}

function classifyToolExecutionError(
  error: unknown,
  errorType?: string
): ExecutionErrorCode {
  // Wrappers retain context, while the deepest cause retains the API status.
  const chain: Record<string, unknown>[] = [];
  let current = error;
  for (
    let depth = 0;
    depth < 8 && current && typeof current === 'object';
    depth++
  ) {
    if (chain.includes(current as Record<string, unknown>)) break;
    const item = current as Record<string, unknown>;
    chain.push(item);
    const details = item.details as Record<string, unknown> | undefined;
    const context = item.context as Record<string, unknown> | undefined;
    current =
      item.cause ??
      item.original ??
      details?.original ??
      context?.originalError;
  }
  for (const item of chain.reverse()) {
    if (executionErrorCodes.includes(item.code as ExecutionErrorCode))
      return item.code as ExecutionErrorCode;
    const status =
      resolveStatusCode(item, undefined) ??
      (typeof item.code === 'number' ? item.code : undefined);
    if (status === 400 || status === 422) return 'VALIDATION_ERROR';
    if (status === 401) return 'UNAUTHENTICATED';
    if (status === 403) return 'PERMISSION_DENIED';
    if (status === 404) return 'NOT_FOUND';
    if (status === 429) return 'RATE_LIMITED';
    if (status && status >= 500) return 'UPSTREAM_UNAVAILABLE';
    if (NetworkError.isNetworkError(item) || item.name === 'timeout_error')
      return 'UPSTREAM_UNAVAILABLE';
    if (
      /(?:api key|credentials?).*(?:required|missing|not configured)/i.test(
        getErrorMessage(item)
      )
    )
      return 'UNAUTHENTICATED';
    if (
      item.errorType === 'USER_ERROR' ||
      ['ZodError', 'validation_error', 'invalid_filter_error'].includes(
        String(item.name)
      )
    )
      return 'VALIDATION_ERROR';
  }
  if (errorType === 'normalization_error') return 'VALIDATION_ERROR';
  if (errorType === 'authorization_error') return 'PERMISSION_DENIED';
  if (
    errorType === 'authentication_error' ||
    /(?:api key|credentials?).*(?:required|missing|not configured)/i.test(
      getErrorMessage(error)
    )
  )
    return 'UNAUTHENTICATED';
  return 'INTERNAL_ERROR';
}

export function isToolExecutionRetryable(
  error: unknown,
  options: Pick<SecureToolErrorOptions, 'uncertainMutation' | 'errorType'> = {}
): boolean {
  return (
    !options.uncertainMutation &&
    ['RATE_LIMITED', 'UPSTREAM_UNAVAILABLE'].includes(
      classifyToolExecutionError(error, options.errorType)
    )
  );
}

export function isMutationCompletionUncertain(error: unknown): boolean {
  const status =
    error && typeof error === 'object'
      ? (error as AxiosErrorLike).response?.status
      : undefined;
  return (
    !(
      typeof status === 'number' &&
      status >= 400 &&
      status < 500 &&
      status !== 408 &&
      status !== 429
    ) || classifyToolExecutionError(error) === 'RESULT_ENCODING_FAILED'
  );
}

/**
 * Create a standardized secure error response
 *
 * @param error - The error to convert
 * @param context - Additional context
 * @returns Secure error response
 *
 * @example
 * ```typescript
 * try {
 *   await api.createUser(userData);
 * } catch (error) {
 *   const response = createSecureErrorResponse(error, {
 *     operation: 'createUser',
 *     module: 'UserService'
 *   });
 *   return response; // { success: false, error: { message, type, statusCode } }
 * }
 * ```
 */
export function createSecureErrorResponse(
  error: unknown,
  context: SecureErrorResponseOptions = {}
): SecureErrorResponse {
  const resolveSuggestion = (type: string): string =>
    context.suggestion ?? ERROR_SUGGESTIONS[type] ?? DEFAULT_SUGGESTION;

  // If it's already a SecureApiError, use its safe data
  if (error instanceof SecureApiError) {
    const correlationId = context.correlationId ?? error.context.correlationId;
    const requestId = context.requestId ?? error.context.requestId;
    const errorType = context.errorType ?? error.errorType;

    return {
      success: false,
      error: {
        message: error.message,
        type: errorType,
        statusCode: error.statusCode,
        suggestion: resolveSuggestion(errorType),
        ...(correlationId ? { correlationId } : {}),
        ...(requestId ? { requestId } : {}),
      },
    };
  }

  // Otherwise, sanitize the error
  const sanitized = createSanitizedError(
    error as Error | string | Record<string, unknown>,
    resolveStatusCode(error, DEFAULT_STATUS_CODE),
    {
      module: context.module || 'unknown',
      operation: context.operation || 'unknown',
      includeContext: true,
      safeMetadata: {
        ...(context.resourceType ? { resourceType: context.resourceType } : {}),
        ...(context.correlationId
          ? { correlationId: context.correlationId }
          : {}),
      },
    }
  );

  const correlationId = context.correlationId;
  const requestId = context.requestId;
  const errorType = context.errorType ?? sanitized.type;

  return {
    success: false,
    error: {
      message: sanitized.message,
      type: errorType,
      statusCode: sanitized.statusCode,
      suggestion: resolveSuggestion(errorType),
      ...(correlationId ? { correlationId } : {}),
      ...(requestId ? { requestId } : {}),
    },
  };
}

export function createSecureToolErrorResult(
  error: unknown,
  options: SecureToolErrorOptions = {}
): CallToolResult & {
  structuredContent: ReturnType<typeof executionErrorSchema.parse>;
} {
  const {
    correlationId,
    requestId,
    fallbackMessage = 'Tool execution failed',
    includeReferenceInMessage = true,
    clientMessage,
    trustedClientMessage = false,
    uncertainMutation = false,
    ...context
  } = options;

  const secureResponse = createSecureErrorResponse(error, {
    ...context,
    correlationId,
    requestId,
  });

  const baseMessage = clientMessage
    ? trustedClientMessage
      ? clientMessage
      : sanitizeErrorMessage(clientMessage, { logOriginal: false })
    : (secureResponse.error.message ?? fallbackMessage);
  const referenceLine =
    includeReferenceInMessage && correlationId
      ? `\nReference ID: ${correlationId}`
      : '';
  const guidanceLine = secureResponse.error.suggestion
    ? `\nNext steps: ${secureResponse.error.suggestion}`
    : '';

  const errorPayload: Record<string, unknown> = {
    type: secureResponse.error.type,
    message: baseMessage,
  };

  if (secureResponse.error.statusCode) {
    errorPayload.code = secureResponse.error.statusCode;
  }

  if (secureResponse.error.suggestion) {
    errorPayload.suggestion = secureResponse.error.suggestion;
  }

  if (correlationId) {
    errorPayload.correlationId = correlationId;
  }

  if (requestId) {
    errorPayload.requestId = requestId;
  }

  const contentMessage = `${baseMessage}${referenceLine}${guidanceLine}`.trim();
  const code = classifyToolExecutionError(error, context.errorType);
  const retryable = isToolExecutionRetryable(error, {
    uncertainMutation,
    errorType: context.errorType,
  });
  const structuredContent = executionErrorSchema.parse({
    error: {
      code,
      message: `${code === 'RESULT_ENCODING_FAILED' ? 'The tool completed but its result could not be encoded. Read back the result before retrying a write.' + referenceLine : contentMessage}${uncertainMutation && ['UPSTREAM_UNAVAILABLE', 'INTERNAL_ERROR', 'RESULT_ENCODING_FAILED'].includes(code) ? '\nCompletion may be uncertain. Read back the result before retrying a write.' : ''}`,
      retryable,
    },
  });

  const result = {
    content: [
      {
        type: 'text' as const,
        text: JSON.stringify(structuredContent),
      },
      ...(process.env.MCP_TEXT_RESULTS === 'false'
        ? []
        : [{ type: 'text' as const, text: structuredContent.error.message }]),
    ],
    isError: true,
    structuredContent,
    error: errorPayload as Record<string, unknown>,
  } satisfies CallToolResult;

  // This payload contains only our own JSON primitives; no upstream body or stack.
  return result;
}

/**
 * Batch error handler for multiple operations
 */
export class BatchErrorHandler {
  private errors: Array<{ index: number; error: SecureApiError }> = [];
  private context: ErrorContext;

  constructor(context: ErrorContext) {
    this.context = context;
  }

  /**
   * Add an error for a specific batch item
   */
  addError(index: number, error: unknown): void {
    const fallbackMessage = getErrorMessage(error, 'Batch operation failed');
    const statusCode = resolveStatusCode(error) ?? DEFAULT_STATUS_CODE;
    const originalError = error instanceof Error ? error : undefined;

    const secureError =
      error instanceof SecureApiError
        ? error
        : new SecureApiError(
            fallbackMessage,
            statusCode,
            'batch_error',
            { ...this.context, batchIndex: index },
            originalError
          );

    this.errors.push({ index, error: secureError });
  }

  /**
   * Check if there are any errors
   */
  hasErrors(): boolean {
    return this.errors.length > 0;
  }

  /**
   * Get a summary of batch errors
   */
  getSummary(): { totalErrors: number; errorsByType: Record<string, number> } {
    const errorsByType: Record<string, number> = {};

    for (const { error } of this.errors) {
      errorsByType[error.errorType] = (errorsByType[error.errorType] || 0) + 1;
    }

    return {
      totalErrors: this.errors.length,
      errorsByType,
    };
  }

  /**
   * Get safe error details for response
   */
  getErrorDetails(): Array<{ index: number; error: string; type: string }> {
    return this.errors.map(({ index, error }) => ({
      index,
      error: error.message,
      type: error.errorType,
    }));
  }
}

/**
 * Retry handler with exponential backoff and error sanitization
 */
type ShouldRetryFn = (error: unknown) => boolean;

/**
 * Configuration options for retry behavior
 */
interface RetryOptions {
  maxRetries?: number;
  initialDelay?: number;
  maxDelay?: number;
  shouldRetry?: ShouldRetryFn;
}

const defaultShouldRetry: ShouldRetryFn = (error) => {
  const statusCode = resolveStatusCode(error) ?? DEFAULT_STATUS_CODE;
  return statusCode >= 500 || statusCode === 429;
};

/**
 * Retry an operation with exponential backoff and secure error handling
 *
 * @param fn - The async function to retry
 * @param context - Error context for logging
 * @param options - Retry configuration options
 * @returns Promise that resolves with the function result or throws SecureApiError
 *
 * @example
 * ```typescript
 * const context = { operation: 'apiCall', module: 'ApiService' };
 * const result = await retryWithSecureErrors(
 *   () => api.unstableEndpoint(),
 *   context,
 *   { maxRetries: 3, initialDelay: 1000 }
 * );
 * ```
 */
export async function retryWithSecureErrors<T>(
  fn: () => Promise<T>,
  context: ErrorContext,
  options: RetryOptions = {}
): Promise<T> {
  const {
    maxRetries = 3,
    initialDelay = 1000,
    maxDelay = 10000,
    shouldRetry = defaultShouldRetry,
  } = options;

  let lastError: unknown;
  let delay = initialDelay;

  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    try {
      return await fn();
    } catch (error: unknown) {
      lastError = error;

      // Check if we should retry
      if (attempt < maxRetries && shouldRetry(error)) {
        // Log retry attempt using structured logging
        logError(
          'retry',
          `Retry attempt ${attempt + 1}/${maxRetries} after ${delay}ms`,
          { attempt: attempt + 1, maxRetries, delay },
          undefined,
          'retryWithSecureErrors',
          OperationType.API_CALL
        );

        // Wait before retrying
        await new Promise((resolve) => setTimeout(resolve, delay));

        // Exponential backoff
        delay = Math.min(delay * 2, maxDelay);
      } else {
        // No more retries, throw secure error
        const message = getErrorMessage(
          lastError,
          'Operation failed after retries'
        );
        const statusCode = resolveStatusCode(lastError) ?? DEFAULT_STATUS_CODE;

        throw new SecureApiError(
          message,
          statusCode,
          'retry_exhausted',
          { ...context, attempts: attempt + 1 },
          lastError instanceof Error ? lastError : undefined
        );
      }
    }
  }

  // This should never be reached, but just in case
  throw new SecureApiError(
    getErrorMessage(lastError, 'Maximum retries exceeded'),
    resolveStatusCode(lastError) ?? DEFAULT_STATUS_CODE,
    'retry_exhausted',
    { ...context, attempts: maxRetries + 1 },
    lastError instanceof Error ? lastError : undefined
  );
}

/**
 * Configuration options for circuit breaker behavior
 */
interface CircuitBreakerOptions {
  failureThreshold?: number;
  resetTimeout?: number;
  halfOpenRequests?: number;
}

/**
 * Circuit breaker state type
 */
type CircuitBreakerState = 'closed' | 'open' | 'half-open';

/**
 * Circuit breaker status information
 */
interface CircuitBreakerStatus {
  state: string;
  failures: number;
  lastFailure?: Date;
}

/**
 * Circuit breaker for preventing cascading failures
 *
 * @example
 * ```typescript
 * const context = { operation: 'externalApi', module: 'ApiService' };
 * const circuitBreaker = new SecureCircuitBreaker(context, {
 *   failureThreshold: 5,
 *   resetTimeout: 60000
 * });
 *
 * try {
 *   const result = await circuitBreaker.execute(() => api.call());
 * } catch (error) {
 *   // Circuit breaker may be open, preventing cascading failures
 * }
 * ```
 */
export class SecureCircuitBreaker {
  private failures = 0;
  private lastFailureTime = 0;
  private state: CircuitBreakerState = 'closed';

  constructor(
    private readonly context: ErrorContext,
    private readonly options: CircuitBreakerOptions = {}
  ) {
    this.options.failureThreshold = options.failureThreshold || 5;
    this.options.resetTimeout = options.resetTimeout || 60000;
    this.options.halfOpenRequests = options.halfOpenRequests || 1;
  }

  /**
   * Execute a function with circuit breaker protection
   */
  async execute<T>(fn: () => Promise<T>): Promise<T> {
    // Check if circuit is open
    if (this.state === 'open') {
      const timeSinceLastFailure = Date.now() - this.lastFailureTime;

      if (timeSinceLastFailure < this.options.resetTimeout!) {
        throw new SecureApiError(
          'Service temporarily unavailable. Please try again later.',
          503,
          'circuit_open',
          this.context
        );
      }

      // Try half-open state
      this.state = 'half-open';
    }

    try {
      const result = await fn();

      // Success - reset failures
      if (this.state === 'half-open') {
        this.state = 'closed';
      }
      this.failures = 0;

      return result;
    } catch (error: unknown) {
      this.failures++;
      this.lastFailureTime = Date.now();

      // Check if we should open the circuit
      if (this.failures >= this.options.failureThreshold!) {
        this.state = 'open';

        throw new SecureApiError(
          'Service experiencing issues. Circuit breaker activated.',
          503,
          'circuit_breaker_activated',
          { ...this.context, failures: this.failures },
          error instanceof Error ? error : undefined
        );
      }

      // Re-throw the error (sanitized)
      throw new SecureApiError(
        getErrorMessage(error, 'Operation failed'),
        resolveStatusCode(error) ?? DEFAULT_STATUS_CODE,
        'circuit_breaker_error',
        this.context,
        error instanceof Error ? error : undefined
      );
    }
  }

  /**
   * Get circuit breaker status
   */
  getStatus(): CircuitBreakerStatus {
    return {
      state: this.state,
      failures: this.failures,
      lastFailure: this.lastFailureTime
        ? new Date(this.lastFailureTime)
        : undefined,
    };
  }

  /**
   * Manually reset the circuit breaker
   */
  reset(): void {
    this.state = 'closed';
    this.failures = 0;
    this.lastFailureTime = 0;
  }
}

export default {
  SecureApiError,
  withSecureErrorHandling,
  createSecureErrorResponse,
  createSecureToolErrorResult,
  BatchErrorHandler,
  retryWithSecureErrors,
  SecureCircuitBreaker,
};
