// Authentication abstraction of the client.
//
// A provider resolves, per request, the API base URL and the HTTP headers needed to call SAP
// Cloud ALM. Two implementations exist:
//   - `clientCredentials.ts`: OAuth2 client credentials, or a static sandbox API key.
//   - `destination.ts`: SAP BTP, where a bound Destination supplies both the host and the token.
//
// Keeping this an interface means the HTTP clients are agnostic to where auth comes from.

/**
 * Everything an HTTP client needs to authenticate one request.
 */
export interface AuthContext {
  /**
   * API base URL including the `/api` prefix (productive), the sandbox base, or the Destination
   * URL. Per-service path suffixes from `SERVICE_PATHS` are appended to this.
   */
  baseUrl: string;
  /** Authentication headers (e.g. `Authorization: Bearer …` or `APIKey: …`). */
  headers: Record<string, string>;
}

/**
 * Resolves authentication for outbound Cloud ALM requests.
 */
export interface AuthProvider {
  /**
   * Resolve the base URL and auth headers for the next request, refreshing tokens as needed.
   *
   * @param signal - The caller's cancellation. A provider stops waiting for a token when it fires;
   *   a token request shared with other callers may still finish and be cached.
   * @returns The {@link AuthContext} to apply to the request.
   * @throws {AuthError} If a token cannot be obtained.
   */
  authorize(signal?: AbortSignal): Promise<AuthContext>;

  /**
   * Forget a cached token, after Cloud ALM refused it (401) before its stated expiry, e.g. when
   * the client secret was rotated. Providers without a cache leave this out.
   *
   * @param refused - The context the refused request was sent with. A provider forgets its token
   *   only when it is still the one refused, so a late 401 from a request that left before a renewal
   *   does not throw away the fresh token.
   */
  invalidate?(refused: AuthContext): void;
}
