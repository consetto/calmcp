// Authentication abstraction for calmcp.
//
// A provider resolves, per request, the API base URL and the HTTP headers needed to call SAP
// Cloud ALM. Two implementations exist:
//   - `clientCredentials.ts` — local/stdio: OAuth2 client-credentials, or a static sandbox API key.
//   - `destination.ts`       — SAP BTP: a bound Destination supplies both the host and the token.
//
// Keeping this an interface means the `calm/` HTTP clients are agnostic to where auth comes from.

// The interface and both implementations are part of the Cloud ALM client (`client/`); this file
// chooses between them from calmcp's configuration.

import type { Logger } from 'pino';
import type { AuthProvider } from '../client/auth.js';
import type { Config } from '../config.js';
import { ClientCredentialsAuthProvider } from './clientCredentials.js';
import { DestinationAuthProvider } from './destination.js';

/**
 * Select the appropriate auth provider for the current environment.
 *
 * A bound Destination (BTP) takes precedence; otherwise local OAuth2 / sandbox credentials are used.
 *
 * @param config - Validated configuration.
 * @param logger - Application logger.
 * @returns The chosen {@link AuthProvider}.
 */
export function createAuthProvider(config: Config, logger: Logger): AuthProvider {
  if (config.destinationName) {
    logger.debug({ destination: config.destinationName }, 'using destination auth');
    return new DestinationAuthProvider(config.destinationName, logger);
  }
  logger.debug({ sandbox: config.sandbox }, 'using local credentials auth');
  return new ClientCredentialsAuthProvider(config, logger);
}

export type { AuthContext, AuthProvider } from '../client/auth.js';
