// The OAuth scopes each Cloud ALM service needs, from the "API Scopes" table of SAP's API Guide for
// SAP Cloud ALM. Scopes are `authorities` of the Cloud ALM API service instance, never of a person,
// so a 403 is fixed by an operator updating that instance. The hint says which scope to add rather
// than leaving the model to guess.

import type { ServiceName } from './connection.js';
import type { HttpMethod } from './httpClient.js';

/** What messages call the host application when it gave no name. */
export const DEFAULT_APPLICATION_NAME = 'calm-client';

/** Scope a GET on each service needs. */
const READ_SCOPES: Record<ServiceName, string> = {
  features: 'calm-api.features.read',
  documents: 'calm-api.documents.read',
  tasks: 'calm-api.tasks.read',
  projects: 'calm-api.projects.read',
  testmanagement: 'calm-api.testcases.read',
  processhierarchy: 'calm-api.processhierarchy.read',
  analytics:
    "calm-api.analytics.read and calm-api.analytics.providers.read plus the provider's own read " +
    'scope: calm-api.tasks.read, defects.read, requirements.read, tests.read, features.read or ' +
    'projects.read for the implementation providers; an operations scope (calm-api.metrics.read, ' +
    'jobs.read, exm.read, iep.read, integration-monitoring.read, rum.read, sum.read, csa.read) ' +
    'for the operations providers',
  bsm: 'calm-api.bsm.read',
  landscape:
    'calm-api.landscape.read (access control lists: calm-api.landscape.access-control.admin)',
  xlibApplications: 'calm-api.lib.read',
  xlibConfigurations: 'calm-api.lib.read',
  xlibDevelopments: 'calm-api.lib.read',
  xlibInterfaces: 'calm-api.lib.read',
  processManagement: 'calm-api.processmanagement.read',
  processAuthoring: 'calm-api.processauthoring.read',
  testPlans: 'calm-api.testplans.read',
};

/** Scope a POST or PATCH needs, for the services the client writes to. */
const WRITE_SCOPES: Partial<Record<ServiceName, string>> = {
  documents: 'calm-api.documents.write',
  features: 'calm-api.features.write',
  tasks: 'calm-api.tasks.write',
  testmanagement: 'calm-api.testcases.write',
  xlibApplications: 'calm-api.lib.write',
  xlibConfigurations: 'calm-api.lib.write',
  xlibDevelopments: 'calm-api.lib.write',
  xlibInterfaces: 'calm-api.lib.write',
};

/** Services whose data is withheld for private and protected projects without extra scopes. */
const PROJECT_RESTRICTED = new Set<ServiceName>(['projects', 'analytics']);

/**
 * The hint for a 403 from one Cloud ALM service.
 *
 * @param service - The service that refused the request.
 * @param method - The request method; a POST or PATCH needs the write scope.
 * @param application - The name of the host application, as its operator knows it.
 * @returns Which scope the Cloud ALM API service instance behind the application is missing.
 */
export function forbiddenHint(
  service: ServiceName,
  method: HttpMethod,
  application = DEFAULT_APPLICATION_NAME,
): string {
  const scope = (method !== 'GET' ? WRITE_SCOPES[service] : undefined) ?? READ_SCOPES[service];
  const project = PROJECT_RESTRICTED.has(service)
    ? ' A private or protected project also needs calm-api.projects.private.read or ' +
      'calm-api.projects.protected.read.'
    : '';
  return (
    `The Cloud ALM API service instance behind ${application} probably lacks the scope ${scope}.` +
    project +
    " An operator adds scopes to the instance's authorities in the SAP BTP cockpit."
  );
}
