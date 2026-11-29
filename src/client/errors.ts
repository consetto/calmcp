// Error types of the Cloud ALM client.
//
// A small class hierarchy covering configuration, authentication and API failures. Each error
// carries a stable, human-readable message; the host decides how to present it.

/**
 * Base class for every error the client raises.
 *
 * The distinct API failure modes are modelled as subclasses, so call sites can branch on them
 * with `instanceof` instead of inspecting message strings.
 */
export class CalmError extends Error {
  override readonly name: string = 'CalmError';

  constructor(message: string) {
    super(message);
    // Restore the prototype chain — required when targeting ES2022 from TypeScript so that
    // `instanceof` works across subclasses (a well-known TS/Babel transpilation caveat).
    Object.setPrototypeOf(this, new.target.prototype);
  }
}

/** Configuration could not be loaded or validated. */
export class ConfigError extends CalmError {
  override readonly name = 'ConfigError';

  /** A required configuration field is missing (e.g. "tenant"). */
  static missingField(field: string): ConfigError {
    return new ConfigError(`Missing required field: ${field}`);
  }

  /** A field is present but invalid (e.g. an unknown region). */
  static invalid(detail: string): ConfigError {
    return new ConfigError(`Invalid configuration: ${detail}`);
  }

  /** A create was attempted on a client that was built without create access. */
  static createDisabled(): ConfigError {
    return new ConfigError('Create access is switched off for this Cloud ALM client.');
  }

  /** A change was attempted on a client that was built without update access. */
  static updateDisabled(): ConfigError {
    return new ConfigError('Update access is switched off for this Cloud ALM client.');
  }
}

/** Authentication / token acquisition failed. */
export class AuthError extends CalmError {
  override readonly name = 'AuthError';
}

/**
 * Cloud ALM answered with a body that cannot be read as what was asked for (e.g. a list page that
 * is no list). Refused rather than guessed at: a guess would be a plausible but wrong number.
 */
export class UnexpectedResponseError extends CalmError {
  override readonly name = 'UnexpectedResponseError';
}

/**
 * An API request failed. Keeps the HTTP status and (for OData) the structured error code/message
 * so callers see actionable detail.
 */
export class ApiError extends CalmError {
  override readonly name = 'ApiError';

  /** HTTP status code returned by Cloud ALM (0 when the request never completed). */
  readonly status: number;

  /** Why a request never completed (status 0): no connection, the timeout, or the caller. */
  readonly transport?: 'network' | 'timeout' | 'cancelled';

  /** Seconds the service asked to wait before retrying (`Retry-After`), when it said. */
  readonly retryAfterSeconds?: number;

  /** What to do next, when the request site knows better than the status alone. */
  readonly hint?: string;

  /** The response body was larger than the client reads; it was not parsed. */
  readonly tooLarge?: boolean;

  constructor(message: string, status: number, details: ApiErrorDetails = {}) {
    super(message);
    this.status = status;
    this.transport = details.transport;
    this.retryAfterSeconds = details.retryAfterSeconds;
    this.hint = details.hint;
    this.tooLarge = details.tooLarge;
  }

  /** A non-success HTTP response that was not a structured OData error. */
  static http(status: number, body: string, details: ApiErrorDetails = {}): ApiError {
    return new ApiError(`HTTP error ${status}: ${summarizeBody(body)}`, status, details);
  }

  /** A structured OData v4 error body (`{ error: { code, message } }`). */
  static odata(
    status: number,
    code: string,
    message: string,
    details: ApiErrorDetails = {},
  ): ApiError {
    return new ApiError(`OData error [${code}]: ${summarizeBody(message)}`, status, details);
  }
}

/** Optional facts an `ApiError` carries beyond its message and status. */
export interface ApiErrorDetails {
  transport?: ApiError['transport'];
  retryAfterSeconds?: number;
  hint?: string;
  tooLarge?: boolean;
}

/** Characters of an upstream body kept in an error message. */
const MAX_ERROR_BODY_CHARS = 500;

/**
 * Characters of an upstream body read for its summary. Stripping markup searches for the end of
 * each `<script>`, which takes time quadratic in the body when none closes: minutes for the 8 MB
 * the client reads. A summary of a few hundred characters needs only the start.
 */
const MAX_SUMMARY_SCAN_CHARS = 20_000;

/**
 * Shorten an upstream response body for an error message. Gateways answer with whole HTML pages;
 * those reach the caller and the logs, so markup is stripped and the text capped.
 *
 * @param body - The raw body.
 * @param max - Maximum characters to keep.
 * @returns Plain text of at most `max` characters (plus a truncation marker).
 */
export function summarizeBody(body: string, max = MAX_ERROR_BODY_CHARS): string {
  const cut = body.length > MAX_SUMMARY_SCAN_CHARS;
  let head = cut ? body.slice(0, MAX_SUMMARY_SCAN_CHARS) : body;
  // The cut may fall inside a tag; half a tag is not text.
  const open = head.lastIndexOf('<');
  if (cut && open > head.lastIndexOf('>')) head = head.slice(0, open);
  const text = /<[a-z!/][^>]*>/i.test(head)
    ? head.replace(/<(script|style)[^>]*>[\s\S]*?<\/\1>/gi, ' ').replace(/<[^>]+>/g, ' ')
    : head;
  const compact = text.replace(/\s+/g, ' ').trim();
  return compact.length > max || cut ? `${compact.slice(0, max)}…(truncated)` : compact;
}

/**
 * Convert any thrown value into a plain message string.
 *
 * @param error - The caught value (may be a `CalmError`, a native `Error`, or anything).
 * @returns A human-readable message; never throws.
 */
export function errorMessage(error: unknown): string {
  if (error instanceof Error) {
    return error.message;
  }
  return String(error);
}
