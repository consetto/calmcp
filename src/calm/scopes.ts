// The scope hint for a 403, worded for calmcp's operator. The scope tables live in the Cloud ALM
// client.

import type { ServiceName } from '../client/connection.js';
import type { HttpMethod } from '../client/httpClient.js';
import { forbiddenHint as clientForbiddenHint } from '../client/scopes.js';
import { APPLICATION_NAME } from './index.js';

/**
 * The hint for a 403 from one Cloud ALM service.
 *
 * @param service - The service that refused the request.
 * @param method - The request method; a POST or PATCH needs the write scope.
 * @returns Which scope the Cloud ALM API service instance behind calmcp is missing.
 */
export function forbiddenHint(service: ServiceName, method: HttpMethod): string {
  return clientForbiddenHint(service, method, APPLICATION_NAME);
}
