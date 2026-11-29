// The HTTP client of the Cloud ALM client, with calmcp's name in the messages an operator reads.

import type { Logger } from 'pino';
import type { AuthProvider } from '../client/auth.js';
import type { ServiceName } from '../client/connection.js';
import { CalmHttpClient as ClientHttpClient } from '../client/httpClient.js';
import { APPLICATION_NAME } from './index.js';

export { type HttpMethod, parseErrorResponse } from '../client/httpClient.js';

/** Options shared by every HTTP client instance. */
export interface HttpClientOptions {
  /** Request timeout in milliseconds. */
  timeoutMs: number;
  /** Application logger (debug level traces requests and responses). */
  logger: Logger;
}

/** HTTP client for one Cloud ALM service. */
export class CalmHttpClient extends ClientHttpClient {
  constructor(auth: AuthProvider, service: ServiceName, options: HttpClientOptions) {
    super(auth, service, { ...options, applicationName: APPLICATION_NAME });
  }
}
