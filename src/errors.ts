// Error handling of the calmcp SAP Cloud ALM MCP server.
//
// The error classes come from the Cloud ALM client (`client/errors.ts`). This file adds what only
// the MCP server needs: the error of a failed lookup, the two refusals of calmcp's access switches,
// and `describeError`, with which tool handlers turn any error into an error result (code,
// retryable, message).

import {
  ApiError,
  AuthError,
  CalmError,
  ConfigError,
  errorMessage,
  UnexpectedResponseError,
} from './client/errors.js';

export {
  ApiError,
  type ApiErrorDetails,
  AuthError,
  CalmError,
  ConfigError,
  errorMessage,
  summarizeBody,
  UnexpectedResponseError,
} from './client/errors.js';

/** An update was attempted while the operator left `calm_update` switched off. */
export function updateDisabled(): ConfigError {
  return new ConfigError(
    'Update access is disabled: calmcp changes existing objects only when CALM_UPDATE_ENABLED=true.',
  );
}

/** A write was attempted while calmcp runs in its default read-only mode. */
export function writeDisabled(): ConfigError {
  return new ConfigError(
    'Write access is disabled: calmcp is read-only unless CALM_WRITE_ENABLED=true is set.',
  );
}

/**
 * An object named by the caller (a display id, say) could not be resolved to exactly one record.
 * Carries the code the tool result should report.
 */
export class LookupError extends CalmError {
  override readonly name = 'LookupError';

  constructor(
    message: string,
    readonly code: ErrorCode = 'INVALID_ARGUMENT',
  ) {
    super(message);
  }
}

/** Machine-readable error codes a tool result carries, so a client can branch without parsing. */
export type ErrorCode =
  | 'INVALID_ARGUMENT'
  | 'NOT_FOUND'
  | 'BAD_REQUEST'
  | 'UNAUTHORIZED'
  | 'FORBIDDEN'
  | 'CONFLICT'
  | 'RATE_LIMITED'
  | 'UPSTREAM_ERROR'
  | 'RESPONSE_TOO_LARGE'
  | 'TIMEOUT'
  | 'NETWORK'
  | 'CANCELLED'
  | 'AUTH'
  | 'CONFIG'
  | 'INTERNAL';

/** The structured body of an error tool result. */
export interface ErrorInfo {
  error: ErrorCode;
  /** Whether the same call may succeed if simply repeated later. */
  retryable: boolean;
  /** The Cloud ALM HTTP status, when there was a response. */
  status?: number;
  message: string;
  /** What to do next, when there is something better than retrying. */
  hint?: string;
}

/**
 * Classify a thrown value for an error tool result.
 *
 * @param error - The caught value.
 * @returns Code, retryability and message; never throws.
 */
export function describeError(error: unknown): ErrorInfo {
  const message = errorMessage(error);
  if (error instanceof ApiError) return describeApiError(error, message);
  if (error instanceof LookupError) return { error: error.code, retryable: false, message };
  if (error instanceof AuthError) {
    return {
      error: 'AUTH',
      retryable: false,
      message,
      hint: 'calmcp could not obtain a Cloud ALM token; the operator must check its credentials.',
    };
  }
  if (error instanceof ConfigError) return { error: 'CONFIG', retryable: false, message };
  if (error instanceof UnexpectedResponseError) {
    return { error: 'UPSTREAM_ERROR', retryable: false, message };
  }
  return { error: 'INTERNAL', retryable: false, message };
}

/** Map an HTTP status (or a transport failure) to a code. */
function describeApiError(error: ApiError, message: string): ErrorInfo {
  const { status } = error;
  if (error.tooLarge) {
    return {
      error: 'RESPONSE_TOO_LARGE',
      retryable: false,
      status,
      message,
      hint: 'Ask for less: a smaller top, a filter, select or fields, or count_only/group_by.',
    };
  }
  if (status === 0) {
    if (error.transport === 'cancelled') return { error: 'CANCELLED', retryable: false, message };
    if (error.transport === 'timeout') return { error: 'TIMEOUT', retryable: true, message };
    return { error: 'NETWORK', retryable: true, message };
  }
  const base = { status, message };
  if (status >= 300 && status < 400) {
    return {
      ...base,
      error: 'UPSTREAM_ERROR',
      retryable: false,
      hint:
        'Something between calmcp and Cloud ALM (a proxy, a gateway) redirects the request; ' +
        'the operator must check the tenant, the region and the network path.',
    };
  }
  if (status === 401) return { ...base, error: 'UNAUTHORIZED', retryable: false };
  if (status === 403) {
    return {
      ...base,
      error: 'FORBIDDEN',
      retryable: false,
      hint: error.hint ?? 'The Cloud ALM user behind calmcp lacks the API scope for this resource.',
    };
  }
  if (status === 404) {
    return {
      ...base,
      error: 'NOT_FOUND',
      retryable: false,
      hint: 'Check the id, e.g. by listing the parent collection with calm_list.',
    };
  }
  if (status === 409) return { ...base, error: 'CONFLICT', retryable: false };
  if (status === 408 || status === 504) return { ...base, error: 'TIMEOUT', retryable: true };
  if (status === 429) {
    return {
      ...base,
      error: 'RATE_LIMITED',
      retryable: true,
      hint:
        error.retryAfterSeconds !== undefined
          ? `Cloud ALM asked to wait ${Math.ceil(error.retryAfterSeconds)} s.`
          : 'Cloud ALM allows at most 500 API requests per 5 seconds. Wait a few seconds.',
    };
  }
  if (status >= 500) return { ...base, error: 'UPSTREAM_ERROR', retryable: true };
  return { ...base, error: 'BAD_REQUEST', retryable: false };
}
