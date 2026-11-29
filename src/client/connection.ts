// Where a Cloud ALM tenant is and how the client reaches it: the service paths, the accepted
// regions, and the validated connection settings with their URL helpers.
//
// The settings carry no knowledge of where they came from. A host reads them from its own
// configuration (environment variables, a service binding, a settings table) and validates them
// here, because tenant and region become part of the host names the client secret is sent to.

import { ConfigError } from './errors.js';

/** Sandbox API base URL for SAP Cloud ALM (SAP Business Accelerator Hub). */
export const SANDBOX_BASE_URL = 'https://sandbox.api.sap.com/SAPCALM';

/** Regions accepted for productive (OAuth2) tenants. */
export const VALID_REGIONS = [
  'eu10',
  'eu20',
  'us10',
  'us20',
  'ap10',
  'jp10',
  'eu10-004',
  'ca10',
  'eu11',
  'cn20',
] as const;

/**
 * Per-service path suffixes appended to the API base (after the `/api` prefix in productive mode).
 * Verified against the OpenAPI specs of SAP Cloud ALM. The `key` is the service name the clients
 * are addressed by.
 */
export const SERVICE_PATHS = {
  features: '/calm-features/v1',
  documents: '/calm-documents/v1',
  tasks: '/calm-tasks/v1',
  projects: '/calm-projects/v1',
  testmanagement: '/calm-testmanagement/v1',
  processhierarchy: '/calm-processhierarchy/v1',
  analytics: '/calm-analytics/v1/odata/v4/analytics',
  bsm: '/bsm-service/v1',
  landscape: '/calm-landscape/v1',
  xlibApplications: '/calm-crosslibraryapplications/v1',
  xlibConfigurations: '/calm-crosslibraryconfigurations/v1',
  xlibDevelopments: '/calm-crosslibrarydevelopments/v1',
  xlibInterfaces: '/calm-crosslibraryinterfaces/v1',
  processManagement: '/calm-processmanagement/v1',
  processAuthoring: '/calm-processauthoring/v1',
  testPlans: '/calm-testmanagement-testplans/v1',
} as const;

/** Name of a `calm/` service whose base URL can be built. */
export type ServiceName = keyof typeof SERVICE_PATHS;

/** How to reach one Cloud ALM tenant. */
export interface ConnectionValues {
  /** Sandbox mode: a static API key instead of OAuth2. */
  sandbox: boolean;
  /** API key for sandbox mode (required when `sandbox` is true). */
  apiKey?: string;
  /** SAP Cloud ALM tenant identifier (e.g. "my-company-calm"); required in OAuth2 mode. */
  tenant?: string;
  /** SAP Cloud ALM region (e.g. "eu10"); required in OAuth2 mode. */
  region?: string;
  /**
   * Region of the XSUAA token host, when it differs from `region`. Defaults to `region` without
   * its data-centre suffix: an `eu10-004` tenant authenticates at `authentication.eu10`.
   */
  authRegion?: string;
  /** OAuth2 client ID from the service binding; required in OAuth2 mode. */
  clientId?: string;
  /** OAuth2 client secret from the service binding; required in OAuth2 mode. */
  clientSecret?: string;
  /** HTTP request timeout in seconds. */
  timeoutSeconds: number;
  /** Buffer before token expiry at which a refresh is forced, in seconds. */
  tokenRefreshBufferSeconds: number;
  /** Name of the bound BTP Destination pointing at the Cloud ALM API (optional, BTP only). */
  destinationName?: string;
}

/**
 * Connection settings with URL-building helpers.
 *
 * The constructor assumes nothing; {@link ConnectionConfig.validate} establishes that the settings
 * are complete and safe to build host names from. Call it before the first request.
 */
export class ConnectionConfig {
  readonly sandbox: boolean;
  readonly apiKey?: string;
  readonly tenant?: string;
  readonly region?: string;
  readonly authRegion?: string;
  readonly clientId?: string;
  readonly clientSecret?: string;
  readonly timeoutSeconds: number;
  readonly tokenRefreshBufferSeconds: number;
  readonly destinationName?: string;

  constructor(values: ConnectionValues) {
    this.sandbox = values.sandbox;
    this.apiKey = values.apiKey;
    this.tenant = values.tenant;
    this.region = values.region;
    this.authRegion = values.authRegion ?? values.region?.replace(/-\d+$/, '');
    this.clientId = values.clientId;
    this.clientSecret = values.clientSecret;
    this.timeoutSeconds = values.timeoutSeconds;
    this.tokenRefreshBufferSeconds = values.tokenRefreshBufferSeconds;
    this.destinationName = values.destinationName;
  }

  /**
   * What an error message calls the auth region. A host that reads it from a named setting
   * overrides this, so the message names what the operator has to change.
   */
  protected authRegionLabel(): string {
    return 'auth region';
  }

  /**
   * Validate that the configuration is internally consistent.
   *
   * When a Destination is configured we defer credential validation to the Destination service,
   * so only the API-key / OAuth2 local modes are checked here.
   *
   * @throws {ConfigError} If a required field is missing or the region is unknown.
   */
  validate(): void {
    // When a destination is bound, credentials come from BTP — nothing else to validate locally.
    if (this.destinationName) {
      return;
    }

    if (this.sandbox) {
      if (!this.apiKey) {
        throw ConfigError.missingField('api_key (required in sandbox mode)');
      }
      return;
    }

    // OAuth2 mode: tenant, region, client_id and client_secret are all required.
    if (!this.tenant) throw ConfigError.missingField('tenant');
    if (!this.region) throw ConfigError.missingField('region');
    if (!this.clientId) throw ConfigError.missingField('client_id');
    if (!this.clientSecret) throw ConfigError.missingField('client_secret');

    // The tenant becomes part of the token and API hostnames; anything beyond a DNS label could
    // redirect the client secret to another host.
    if (!/^[a-z0-9][a-z0-9-]{0,62}$/i.test(this.tenant)) {
      throw ConfigError.invalid(`Invalid tenant '${this.tenant}': expected the subdomain only`);
    }
    if (!(VALID_REGIONS as readonly string[]).includes(this.region)) {
      throw ConfigError.invalid(
        `Invalid region '${this.region}'. Valid regions: ${VALID_REGIONS.join(', ')}`,
      );
    }
    // Like the tenant, the auth region is part of the hostname the client secret is sent to.
    if (!this.authRegion || !/^[a-z]{2}\d{2}(-\d{3})?$/.test(this.authRegion)) {
      throw ConfigError.invalid(
        `Invalid ${this.authRegionLabel()} '${this.authRegion}': expected a region such as eu10`,
      );
    }
  }

  /**
   * The OAuth2 token endpoint URL, or `undefined` in sandbox mode.
   *
   * @returns The token URL for productive tenants.
   */
  tokenUrl(): string | undefined {
    if (this.sandbox) {
      return undefined;
    }
    return `https://${this.tenant}.authentication.${this.authRegion}.hana.ondemand.com/oauth/token`;
  }

  /**
   * The API base URL including the `/api` prefix (productive) or the sandbox base (no prefix).
   * Each service path from {@link SERVICE_PATHS} is appended to this.
   *
   * @returns The base URL the clients build service URLs from.
   */
  apiBaseUrl(): string {
    if (this.sandbox) {
      return SANDBOX_BASE_URL;
    }
    return `https://${this.tenant}.${this.region}.alm.cloud.sap/api`;
  }

  /**
   * Full base URL for a single Cloud ALM service.
   *
   * @param service - The service name.
   * @returns e.g. `https://acme.eu10.alm.cloud.sap/api/calm-features/v1`.
   */
  serviceUrl(service: ServiceName): string {
    return `${this.apiBaseUrl()}${SERVICE_PATHS[service]}`;
  }

  /** Request timeout as milliseconds (undici/fetch use ms). */
  timeoutMs(): number {
    return this.timeoutSeconds * 1000;
  }

  /** Token refresh buffer as milliseconds. */
  tokenBufferMs(): number {
    return this.tokenRefreshBufferSeconds * 1000;
  }
}
