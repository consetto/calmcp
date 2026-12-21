// Authentication from own settings: OAuth2 client-credentials for productive tenants, or a static
// API key for sandbox mode. Tokens are cached in memory and refreshed shortly before expiry.

// undici's fetch, not the global one — see the note in `httpClient.ts`.
import { type Dispatcher, fetch, type Response } from 'undici';
import type { AuthContext, AuthProvider } from './auth.js';
import { AuthError, summarizeBody } from './errors.js';
import { type ClientLogger, silentLogger } from './logger.js';

/**
 * What the provider needs to know about the tenant. `ConnectionConfig` is one implementation; a
 * host with its own settings object can pass that instead.
 */
export interface ClientCredentialsSettings {
  /** Sandbox mode: the static API key is sent instead of a bearer token. */
  readonly sandbox: boolean;
  readonly apiKey?: string;
  readonly clientId?: string;
  readonly clientSecret?: string;
  /** API base URL the service paths are appended to. */
  apiBaseUrl(): string;
  /** The OAuth2 token endpoint, or undefined in sandbox mode. */
  tokenUrl(): string | undefined;
  /** Timeout of the token request in milliseconds. */
  timeoutMs(): number;
  /** How long before its stated expiry a token is no longer used, in milliseconds. */
  tokenBufferMs(): number;
}

/**
 * The most of a token response read, in bytes. A token with many scopes is a few kilobytes; an
 * endpoint answering more is not the authorization server.
 */
const MAX_TOKEN_RESPONSE_BYTES = 256 * 1024;

/** An OAuth2 token response from the SAP authorization server. */
interface TokenResponse {
  access_token: string;
  expires_in: number;
}

/** A cached token plus the epoch-millis timestamp at which it should be considered expired. */
interface CachedToken {
  token: string;
  expiresAt: number;
}

/**
 * Resolves auth from local configuration.
 *
 * - Sandbox mode returns the static API key as an `APIKey` header.
 * - Productive mode performs the OAuth2 client-credentials grant and caches the bearer token.
 */
export class ClientCredentialsAuthProvider implements AuthProvider {
  private readonly config: ClientCredentialsSettings;
  private readonly logger: ClientLogger;
  private readonly dispatcher?: Dispatcher;
  private cached?: CachedToken;
  /** The token request in flight, shared by every call that needs a token meanwhile. */
  private pending?: Promise<string>;

  /**
   * @param config - Validated settings (sandbox or OAuth2).
   * @param logger - Where debug lines go; none by default.
   * @param options - `dispatcher`: the undici dispatcher token requests go through, e.g. a proxy
   *   agent. Defaults to undici's global dispatcher.
   */
  constructor(
    config: ClientCredentialsSettings,
    logger: ClientLogger = silentLogger,
    options: { dispatcher?: Dispatcher } = {},
  ) {
    this.config = config;
    this.logger = logger;
    this.dispatcher = options.dispatcher;
  }

  /** @inheritdoc */
  async authorize(signal?: AbortSignal): Promise<AuthContext> {
    const baseUrl = this.config.apiBaseUrl();

    if (this.config.sandbox) {
      if (!this.config.apiKey) {
        throw new AuthError('No API key configured for sandbox mode');
      }
      return { baseUrl, headers: { APIKey: this.config.apiKey } };
    }

    const token = await this.getToken(signal);
    return { baseUrl, headers: { Authorization: `Bearer ${token}` } };
  }

  /** @inheritdoc */
  invalidate(refused: AuthContext): void {
    if (this.cached && refused.headers.Authorization === `Bearer ${this.cached.token}`) {
      this.cached = undefined;
    }
  }

  /**
   * Return a cached token if still valid, otherwise fetch a fresh one. Calls arriving while a fetch
   * is running wait for it instead of starting their own. A caller whose signal fires stops waiting;
   * the shared fetch goes on for the others, bounded by its own timeout.
   */
  private async getToken(signal?: AbortSignal): Promise<string> {
    if (this.cached && Date.now() < this.cached.expiresAt) {
      return this.cached.token;
    }
    signal?.throwIfAborted();
    this.pending ??= this.fetchToken().finally(() => {
      this.pending = undefined;
    });
    if (!signal) return this.pending;
    const pending = this.pending;
    return new Promise<string>((resolve, reject) => {
      const onAbort = () => reject(signal.reason);
      signal.addEventListener('abort', onAbort, { once: true });
      pending.then(resolve, reject).finally(() => signal.removeEventListener('abort', onAbort));
    });
  }

  /** Perform the OAuth2 client-credentials grant and cache the result. */
  private async fetchToken(): Promise<string> {
    const tokenUrl = this.config.tokenUrl();
    if (!tokenUrl) {
      throw new AuthError('No token URL available outside of OAuth2 mode');
    }

    // HTTP Basic auth header: base64(client_id:client_secret).
    const credentials = Buffer.from(`${this.config.clientId}:${this.config.clientSecret}`).toString(
      'base64',
    );

    this.logger.debug({ url: tokenUrl }, 'fetching OAuth2 token');

    let response: Response;
    try {
      response = await fetch(tokenUrl, {
        method: 'POST',
        headers: {
          Authorization: `Basic ${credentials}`,
          'Content-Type': 'application/x-www-form-urlencoded',
        },
        body: 'grant_type=client_credentials',
        // A redirect is not followed: the token another host answers with would be used for every
        // request, and a 307 or 308 would resend the client secret there.
        redirect: 'manual',
        signal: AbortSignal.timeout(this.config.timeoutMs()),
        ...(this.dispatcher ? { dispatcher: this.dispatcher } : {}),
      });
    } catch (error) {
      throw new AuthError(`Token request error: ${(error as Error).message}`);
    }

    if (response.status >= 300 && response.status < 400) {
      await response.body?.cancel();
      throw new AuthError(
        `Token request was redirected (status ${response.status}); a redirect is not followed. ` +
          'Check the token URL.',
      );
    }

    if (!response.ok) {
      const body = await readLimited(response).catch(() => '');
      throw new AuthError(
        `Token request failed with status ${response.status}: ${tokenErrorDetail(body)}`,
      );
    }

    let data: TokenResponse;
    try {
      data = JSON.parse(await readLimited(response)) as TokenResponse;
    } catch (error) {
      throw new AuthError(`Token response could not be read: ${(error as Error).message}`);
    }
    if (typeof data?.access_token !== 'string' || typeof data.expires_in !== 'number') {
      throw new AuthError('Token response has no access_token and expires_in');
    }
    // Treat the token as expired a configurable buffer before the server's stated expiry.
    const expiresAt = Date.now() + data.expires_in * 1000 - this.config.tokenBufferMs();
    this.cached = { token: data.access_token, expiresAt };

    this.logger.debug({ expiresAt }, 'OAuth2 token acquired');
    return data.access_token;
  }
}

/**
 * The response body as text, at most {@link MAX_TOKEN_RESPONSE_BYTES}; a longer body is an error.
 */
async function readLimited(response: Response): Promise<string> {
  const declared = Number(response.headers.get('content-length'));
  if (Number.isFinite(declared) && declared > MAX_TOKEN_RESPONSE_BYTES) {
    await response.body?.cancel();
    throw new Error(`larger than ${MAX_TOKEN_RESPONSE_BYTES / 1024} KB`);
  }
  if (!response.body) return '';
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > MAX_TOKEN_RESPONSE_BYTES) {
      await reader.cancel();
      throw new Error(`larger than ${MAX_TOKEN_RESPONSE_BYTES / 1024} KB`);
    }
    chunks.push(value);
  }
  return new TextDecoder().decode(Buffer.concat(chunks));
}

/**
 * The useful part of a token endpoint error: the OAuth `error`/`error_description` pair when the
 * body is JSON, otherwise a short plain-text summary.
 */
function tokenErrorDetail(body: string): string {
  try {
    const parsed = JSON.parse(body) as { error?: unknown; error_description?: unknown };
    if (typeof parsed.error === 'string') {
      return typeof parsed.error_description === 'string'
        ? `${parsed.error}: ${summarizeBody(parsed.error_description)}`
        : parsed.error;
    }
  } catch {
    // Not JSON; fall through to the plain-text summary.
  }
  return summarizeBody(body);
}
