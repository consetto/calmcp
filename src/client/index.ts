// The Cloud ALM client: everything a host needs to talk to the SAP Cloud ALM APIs.
//
// This folder is published as the package `@consetto/calm-client` and is what calmcp itself is
// built on. It imports nothing from outside this folder except its declared dependencies, which
// `tests/unit/clientBoundary.test.ts` checks. The authentication through a BTP Destination is a
// separate entry point (`@consetto/calm-client/destination`), because only a host on SAP BTP
// installs the SAP Cloud SDK it needs.

export type { AuthContext, AuthProvider } from './auth.js';
export {
  ClientCredentialsAuthProvider,
  type ClientCredentialsSettings,
} from './clientCredentials.js';
export { CalmClients, type CalmClientsOptions } from './clients.js';
export {
  ConnectionConfig,
  type ConnectionValues,
  SANDBOX_BASE_URL,
  SERVICE_PATHS,
  type ServiceName,
  VALID_REGIONS,
} from './connection.js';
export { type CallContext, currentSignal, runWithContext } from './context.js';
export {
  ApiError,
  type ApiErrorDetails,
  AuthError,
  CalmError,
  ConfigError,
  errorMessage,
  summarizeBody,
  UnexpectedResponseError,
} from './errors.js';
export {
  CalmHttpClient,
  type HttpClientOptions,
  type HttpMethod,
  parseErrorResponse,
} from './httpClient.js';
export { type ClientLogger, silentLogger } from './logger.js';
export {
  buildODataQueryString,
  buildQueryString,
  isGuid,
  type ODataCollection,
  type ODataQueryOptions,
  odataString,
  type QueryValue,
  readODataCount,
} from './odata.js';
export { type RateLimiter, RequestBudget, type RequestBudgetOptions } from './rateLimit.js';
export { forbiddenHint } from './scopes.js';
