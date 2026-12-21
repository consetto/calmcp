// Shared HTTP client for the SAP Cloud ALM services.
//
// One instance is bound to a single Cloud ALM service (e.g. "features"). It resolves auth per
// request via the configured `AuthProvider`, performs GET (and, for the opt-in create and update
// tools, POST and PATCH) requests, and maps non-success responses to `ApiError` — recognising the
// OData v4 structured error body when present. There is deliberately no PUT and no DELETE: the client
// never replaces a whole object and never removes one.

// Use undici's fetch rather than the global one. They are the same implementation, but the global
// is backed by the undici bundled inside Node, which `setGlobalDispatcher` from the npm undici
// package cannot reach on Node 22/24 — so MockAgent in the tests would be bypassed and every
// mocked request would hit the network instead.
import { type Dispatcher, fetch, type Response } from 'undici';
import type { AuthProvider } from './auth.js';
import { SERVICE_PATHS, type ServiceName } from './connection.js';
import { currentSignal } from './context.js';
import { ApiError, type ApiErrorDetails, summarizeBody } from './errors.js';
import { type ClientLogger, silentLogger } from './logger.js';
import type { RateLimiter } from './rateLimit.js';
import { DEFAULT_APPLICATION_NAME, forbiddenHint } from './scopes.js';

/** The methods the client issues. PUT (whole-object replace) and DELETE are deliberately absent. */
export type HttpMethod = 'GET' | 'POST' | 'PATCH';

/** Maximum characters of a response body to include in debug logs. */
const MAX_BODY_LOG_CHARS = 500;

/**
 * Longest wait before the one retry of a throttled GET. A service asking for longer is reported
 * as rate-limited instead: the caller would time out while the client sat waiting.
 */
const MAX_RETRY_WAIT_SECONDS = 5;

/**
 * Largest response body the client reads (after decompression). Reading, decoding and parsing take
 * several times the body in memory (chunks, string, object), and a body this large is far over the
 * response budget anyway, so it would only be withheld. 8 MB keeps a page of 500 large records and
 * two concurrent calls well inside a 512 MB instance. Larger answers are refused before parsing.
 */
const MAX_RESPONSE_BYTES = 8 * 1024 * 1024;

/** Statuses that mean "try again shortly" rather than "this request is wrong". */
const RETRYABLE_STATUSES = new Set([429, 503]);

/** Statuses that send a client to another address; they are reported instead of followed. */
const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);

/** Options shared by every HTTP client instance. */
export interface HttpClientOptions {
  /** Request timeout in milliseconds. */
  timeoutMs: number;
  /** Where debug lines go (requests and responses); none by default. */
  logger?: ClientLogger;
  /**
   * The name of the host application as its operator knows it. It appears in messages that tell
   * the operator what to do, such as the hint for a missing scope.
   */
  applicationName?: string;
  /**
   * Limits how fast requests are sent to Cloud ALM. Every request waits for it, a retry included.
   * Share one limiter between all clients of a tenant: Cloud ALM counts per tenant. Without one,
   * requests are sent as they come.
   */
  rateLimiter?: RateLimiter;
  /**
   * The undici dispatcher requests go through, e.g. a proxy agent. Defaults to undici's global
   * dispatcher.
   */
  dispatcher?: Dispatcher;
}

/** The shape of an OData v4 error response body. */
interface ODataErrorBody {
  error?: { code?: string; message?: string };
}

/**
 * HTTP client for one Cloud ALM service. Exposes GET for reads, and POST and PATCH for the opt-in
 * write tools.
 */
export class CalmHttpClient {
  private readonly auth: AuthProvider;
  private readonly service: ServiceName;
  private readonly options: HttpClientOptions;
  private readonly logger: ClientLogger;
  private readonly application: string;

  /**
   * @param auth - Provider resolving the base URL and auth headers.
   * @param service - The Cloud ALM service this client targets.
   * @param options - Shared HTTP options (timeout, logger, rate limiter).
   */
  constructor(auth: AuthProvider, service: ServiceName, options: HttpClientOptions) {
    this.auth = auth;
    this.service = service;
    this.options = options;
    this.logger = options.logger ?? silentLogger;
    this.application = options.applicationName ?? DEFAULT_APPLICATION_NAME;
  }

  /**
   * GET a resource and parse the JSON response.
   *
   * @typeParam T - The expected response type.
   * @param endpoint - Service-relative path beginning with `/` (e.g. `/Features`).
   * @param query - Optional query string including the leading `?`.
   * @returns The parsed response body.
   * @throws {ApiError} On a non-success status or an unparseable body.
   * @throws {AuthError} If authentication cannot be resolved.
   */
  async get<T>(endpoint: string, query = ''): Promise<T> {
    return this.request<T>('GET', endpoint, query);
  }

  /**
   * POST a JSON body to create a resource and parse the JSON response.
   *
   * @typeParam T - The expected response type (normally the created entity).
   * @param endpoint - Service-relative path beginning with `/` (e.g. `/Documents`).
   * @param body - The JSON-serialisable request body.
   * @returns The parsed response body.
   * @throws {ApiError} On a non-success status or an unparseable body.
   * @throws {AuthError} If authentication cannot be resolved.
   */
  async post<T>(endpoint: string, body: unknown): Promise<T> {
    return this.request<T>('POST', endpoint, '', body);
  }

  /**
   * PATCH the given fields of an existing resource. Never retried, like a create: the change may
   * have been applied, and repeating it blindly is not the caller's decision.
   *
   * @typeParam T - The expected response type (the updated entity, or nothing on 204).
   * @param endpoint - Service-relative path of the entity (e.g. `/Features/<uuid>`).
   * @param body - Only the fields to change.
   * @returns The parsed response body, or undefined when the service answers 204.
   * @throws {ApiError} On a non-success status or an unparseable body.
   * @throws {AuthError} If authentication cannot be resolved.
   */
  async patch<T>(endpoint: string, body: unknown): Promise<T> {
    return this.request<T>('PATCH', endpoint, '', body);
  }

  /**
   * Perform one request with auth resolved, mapping transport failures to `ApiError`.
   *
   * A GET answered with 429/503 is retried once, after the service's `Retry-After` (at most
   * {@link MAX_RETRY_WAIT_SECONDS}). A POST or PATCH never is: the write may have happened, and a
   * second attempt would make a duplicate entry. A 401 is retried once with a fresh token, for any
   * method: Cloud ALM refused the request before processing it. A redirect is never followed: see
   * {@link redirectRefused}.
   */
  private async request<T>(
    method: HttpMethod,
    endpoint: string,
    query: string,
    body?: unknown,
  ): Promise<T> {
    const cancel = currentSignal();
    let throttleRetried = false;
    let tokenRenewed = false;
    for (;;) {
      // Wait for the limiter first, then ask for the token: a long wait must not outlast the token.
      await this.options.rateLimiter?.acquire(cancel);
      const context = await this.auth.authorize(cancel);
      const { baseUrl, headers } = context;
      const url = `${baseUrl}${SERVICE_PATHS[this.service]}${endpoint}${query}`;
      this.logger.debug({ url }, `${method} request`);

      const { response, timeout } = await this.send(url, method, headers, body, cancel);
      if (response.status === 401 && !tokenRenewed && this.auth.invalidate) {
        this.logger.debug({ url }, 'token refused; retrying with a new one');
        tokenRenewed = true;
        this.auth.invalidate(context);
        await response.body?.cancel();
        continue;
      }
      if (REDIRECT_STATUSES.has(response.status)) {
        await response.body?.cancel();
        throw redirectRefused(response, url, method, this.application);
      }
      const wait = retryWait(response);
      if (method === 'GET' && !throttleRetried && wait !== undefined) {
        this.logger.debug({ url, status: response.status, wait }, 'retrying throttled GET');
        throttleRetried = true;
        await response.body?.cancel();
        await sleep(wait * 1000, cancel);
        continue;
      }
      return this.handleResponse<T>(response, url, method, { timeout, cancel });
    }
  }

  /**
   * Issue the fetch, turning a request that never got a response into an `ApiError` (status 0).
   * The timeout signal is returned with the response: it also ends a body still being read.
   */
  private async send(
    url: string,
    method: HttpMethod,
    headers: Record<string, string>,
    body: unknown,
    cancel: AbortSignal | undefined,
  ): Promise<{ response: Response; timeout: AbortSignal }> {
    const timeout = AbortSignal.timeout(this.options.timeoutMs);
    try {
      const response = await fetch(url, {
        method,
        headers: {
          ...headers,
          Accept: 'application/json',
          ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
        },
        body: body !== undefined ? JSON.stringify(body) : undefined,
        signal: cancel ? AbortSignal.any([timeout, cancel]) : timeout,
        // Not 'follow': see redirectRefused. With 'manual' undici hands back the 3xx itself.
        redirect: 'manual',
        ...(this.options.dispatcher ? { dispatcher: this.options.dispatcher } : {}),
      });
      return { response, timeout };
    } catch (error) {
      const transport = cancel?.aborted ? 'cancelled' : timeout.aborted ? 'timeout' : 'network';
      throw new ApiError(`HTTP request error: ${(error as Error).message}`, 0, { transport });
    }
  }

  /** Parse a successful body, or convert a failure into the most specific `ApiError`. */
  private async handleResponse<T>(
    response: Response,
    url: string,
    method: HttpMethod,
    signals: { timeout: AbortSignal; cancel: AbortSignal | undefined },
  ): Promise<T> {
    const body = await readBody(response, signals, this.application);

    if (response.ok) {
      if (this.logger.isLevelEnabled('debug')) {
        const preview =
          body.length > MAX_BODY_LOG_CHARS
            ? `${body.slice(0, MAX_BODY_LOG_CHARS)}...(truncated)`
            : body;
        this.logger.debug({ response: preview }, 'response received');
      }
      // Some endpoints (e.g. 204) legitimately return an empty body.
      if (body.length === 0) {
        return undefined as T;
      }
      try {
        return JSON.parse(body) as T;
      } catch (error) {
        throw new ApiError(
          `Failed to parse response from ${url}: ${(error as Error).message}`,
          response.status,
        );
      }
    }

    this.logger.debug(
      { status: response.status, body: summarizeBody(body, MAX_BODY_LOG_CHARS) },
      'error response',
    );
    throw parseErrorResponse(response.status, body, {
      retryAfterSeconds: retryAfterSeconds(response),
      hint:
        response.status === 403 ? forbiddenHint(this.service, method, this.application) : undefined,
    });
  }
}

/**
 * The response body as text, read up to {@link MAX_RESPONSE_BYTES}. A body cut off by the timeout
 * or the caller is a transport failure (status 0), like a request that got no answer.
 */
async function readBody(
  response: Response,
  signals: { timeout: AbortSignal; cancel: AbortSignal | undefined },
  application: string,
): Promise<string> {
  const tooLarge = () =>
    new ApiError(
      `The response is larger than the ${MAX_RESPONSE_BYTES / 1024 / 1024} MB ${application} reads.`,
      response.status,
      { tooLarge: true },
    );
  const declared = Number(response.headers.get('content-length'));
  if (Number.isFinite(declared) && declared > MAX_RESPONSE_BYTES) {
    await response.body?.cancel();
    throw tooLarge();
  }
  if (!response.body) return '';
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > MAX_RESPONSE_BYTES) {
        await reader.cancel();
        throw tooLarge();
      }
      chunks.push(value);
    }
  } catch (error) {
    if (error instanceof ApiError) throw error;
    const transport = signals.cancel?.aborted
      ? 'cancelled'
      : signals.timeout.aborted
        ? 'timeout'
        : 'network';
    throw new ApiError(`HTTP response error: ${(error as Error).message}`, 0, { transport });
  }
  return new TextDecoder().decode(Buffer.concat(chunks));
}

/**
 * The error for a redirect, which the client does not follow. Following one to another host would send
 * along every header fetch does not strip (it strips `Authorization` and `Cookie` only, so the
 * sandbox `APIKey` and headers of a BTP destination would go), and a 307 or 308 would send a
 * write's body there as well. Cloud ALM's API does not redirect; a redirect comes from something
 * in between, such as a proxy asking for a sign-in.
 *
 * The message names the host of the target only: its path and query are text from elsewhere.
 */
function redirectRefused(
  response: Response,
  url: string,
  method: HttpMethod,
  application: string,
): ApiError {
  let target = 'an address it did not name';
  const location = response.headers.get('location');
  if (location) {
    try {
      target = new URL(location, url).host || target;
    } catch {
      target = 'an address that cannot be read';
    }
  }
  return new ApiError(
    `The ${method} was answered with a redirect (HTTP ${response.status}) to ${target}. ` +
      `${application} does not follow redirects.`,
    response.status,
  );
}

/** Seconds a response asks the caller to wait (`Retry-After` as seconds or an HTTP date). */
function retryAfterSeconds(response: Response): number | undefined {
  const header = response.headers.get('retry-after');
  if (!header) return undefined;
  const seconds = Number(header);
  if (Number.isFinite(seconds)) return Math.max(0, seconds);
  const date = Date.parse(header);
  return Number.isNaN(date) ? undefined : Math.max(0, (date - Date.now()) / 1000);
}

/** The wait before retrying a throttled response, or undefined when it should not be retried. */
function retryWait(response: Response): number | undefined {
  if (!RETRYABLE_STATUSES.has(response.status)) return undefined;
  const wait = retryAfterSeconds(response) ?? 1;
  return wait <= MAX_RETRY_WAIT_SECONDS ? wait : undefined;
}

/** Wait `ms`, ending early (with a cancellation error) when the call is aborted. */
function sleep(ms: number, cancel: AbortSignal | undefined): Promise<void> {
  return new Promise((resolve, reject) => {
    const cancelled = () => {
      clearTimeout(timer);
      reject(
        new ApiError('Request cancelled while waiting to retry', 0, { transport: 'cancelled' }),
      );
    };
    const timer = setTimeout(() => {
      cancel?.removeEventListener('abort', cancelled);
      resolve();
    }, ms);
    if (cancel?.aborted) cancelled();
    else cancel?.addEventListener('abort', cancelled, { once: true });
  });
}

/**
 * Convert an error response body into an `ApiError`, preferring the OData structured form.
 *
 * @param status - HTTP status code.
 * @param body - Raw response body text.
 * @param details - Seconds the service asked to wait, and a hint, when known.
 * @returns An `ApiError` carrying the status and any OData code/message.
 */
export function parseErrorResponse(
  status: number,
  body: string,
  details: ApiErrorDetails = {},
): ApiError {
  try {
    const parsed = JSON.parse(body) as ODataErrorBody;
    if (parsed.error?.code && parsed.error?.message) {
      return ApiError.odata(status, parsed.error.code, parsed.error.message, details);
    }
  } catch {
    // Not JSON / not an OData error envelope — fall through to a plain HTTP error.
  }
  return ApiError.http(status, body, details);
}
