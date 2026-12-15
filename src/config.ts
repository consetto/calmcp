// Configuration management for the calmcp SAP Cloud ALM MCP server.
//
// calmcp is configured from environment variables so it runs cleanly both locally (stdio) and on
// SAP BTP Cloud Foundry. On BTP the API host and OAuth token are normally supplied by a bound
// Destination instead of these variables (see `auth/`).

import { existsSync } from 'node:fs';
import { ConnectionConfig, type ConnectionValues } from './client/connection.js';
import { ConfigError } from './errors.js';
import { readServiceKey, SERVICE_KEY_ENV, type ServiceKeyValues } from './serviceKey.js';
import { redirectPatterns } from './transport/redirects.js';

/**
 * Default cap on a serialized tool result, in bytes.
 *
 * An unprojected list of a few hundred tasks runs to ~260 KB (see `tools/shape.ts`), which several
 * agent hosts silently cut mid-JSON. 100 KB leaves ample room for a legitimately large list while
 * staying well inside the limits those hosts impose.
 */
const DEFAULT_MAX_RESPONSE_BYTES = 100_000;

// The service paths and the connection settings live in the Cloud ALM client.
export { SERVICE_PATHS, type ServiceName } from './client/connection.js';

/** Raw configuration values, after reading the environment: the connection plus calmcp's own. */
export interface ConfigValues extends ConnectionValues {
  /** Enable verbose request/response tracing. */
  debug: boolean;
  /**
   * Maximum size of a serialized tool result in bytes. Beyond this calmcp returns an explicit
   * summary instead of the payload, rather than letting the AI client truncate the JSON itself.
   * Defaults to {@link DEFAULT_MAX_RESPONSE_BYTES} when omitted.
   */
  maxResponseBytes?: number;
  /**
   * Enable the create-only write tool (`calm_create`). Off by default: calmcp stays read-only unless
   * an operator turns this on deliberately via `CALM_WRITE_ENABLED=true`.
   */
  writeEnabled?: boolean;
  /**
   * Enable the update tool (`calm_update`), which changes fields of existing objects. Off by
   * default and separate from `writeEnabled`: changing a record can lose what creating one cannot.
   */
  updateEnabled?: boolean;
}

/**
 * Validated configuration: the connection settings of the Cloud ALM client plus what calmcp adds.
 *
 * Construct via {@link Config.fromEnv}. The constructor assumes values have already been
 * validated; `validate` establishes that invariant.
 */
export class Config extends ConnectionConfig {
  readonly debug: boolean;
  readonly maxResponseBytes: number;
  readonly writeEnabled: boolean;
  readonly updateEnabled: boolean;

  /** Where the connection settings came from, for `calmcp doctor`; never a secret. */
  readonly source: string;

  constructor(values: ConfigValues, source = 'environment variables') {
    super(values);
    this.source = source;
    this.debug = values.debug;
    this.maxResponseBytes = values.maxResponseBytes ?? DEFAULT_MAX_RESPONSE_BYTES;
    this.writeEnabled = values.writeEnabled ?? false;
    this.updateEnabled = values.updateEnabled ?? false;
  }

  /** The auth region is set with this variable, so a message about it names the variable. */
  protected override authRegionLabel(): string {
    return 'CALM_AUTH_REGION';
  }

  /**
   * Build and validate configuration from a record of environment variables.
   *
   * @param env - Environment map (defaults to `process.env`).
   * @returns A validated {@link Config}.
   * @throws {ConfigError} If a required field is missing or a value is invalid.
   */
  static fromEnv(env: NodeJS.ProcessEnv = process.env, options: FromEnvOptions = {}): Config {
    const sandbox = parseBool(env, 'CALM_SANDBOX');
    const { key, source } = connectionSource(env, sandbox, options.savedKeyPath);
    const values: ConfigValues = {
      sandbox,
      apiKey: env.CALM_API_KEY?.trim() || undefined,
      tenant: key?.tenant ?? (env.CALM_TENANT?.trim() || undefined),
      region: key?.region ?? (env.CALM_REGION?.trim() || undefined),
      authRegion: key?.authRegion ?? (env.CALM_AUTH_REGION?.trim() || undefined),
      clientId: key?.clientId ?? (env.CALM_CLIENT_ID?.trim() || undefined),
      clientSecret: key?.clientSecret ?? (env.CALM_CLIENT_SECRET?.trim() || undefined),
      debug: parseBool(env, 'CALM_DEBUG'),
      // A timeout of 0 would end every request at once; one beyond 10 minutes outlasts any client.
      timeoutSeconds: parseNumber(env, 'CALM_TIMEOUT_SECONDS', 30, { min: 1, max: 600 }),
      tokenRefreshBufferSeconds: parseNumber(env, 'CALM_TOKEN_REFRESH_BUFFER_SECONDS', 5, {
        min: 0,
        max: 3600,
      }),
      destinationName: env.CALM_DESTINATION_NAME?.trim() || undefined,
      // Below 1000 bytes not even the summary of a withheld result fits.
      maxResponseBytes: parseNumber(env, 'CALM_MAX_RESPONSE_BYTES', DEFAULT_MAX_RESPONSE_BYTES, {
        min: 1000,
        integer: true,
      }),
      writeEnabled: parseBool(env, 'CALM_WRITE_ENABLED'),
      updateEnabled: parseBool(env, 'CALM_UPDATE_ENABLED'),
    };

    if (source === 'none') {
      throw ConfigError.invalid(
        'no Cloud ALM connection is configured. Run `npx -y @consetto/calmcp setup` to save a service key, ' +
          'or set CALM_SERVICE_KEY, or CALM_TENANT, CALM_REGION, CALM_CLIENT_ID and CALM_CLIENT_SECRET',
      );
    }
    const config = new Config(values, source);
    config.validate();
    return config;
  }
}

/** Options of {@link Config.fromEnv}. */
export interface FromEnvOptions {
  /**
   * The key `calmcp setup` saved, read when nothing else configures the connection. Only the CLI
   * entry passes it, so a test or an embedding host never picks up a key from the home directory.
   */
  savedKeyPath?: string;
}

/** Variables that configure the connection themselves; a service key cannot be combined with them. */
const CONNECTION_VARIABLES = [
  'CALM_TENANT',
  'CALM_REGION',
  'CALM_AUTH_REGION',
  'CALM_CLIENT_ID',
  'CALM_CLIENT_SECRET',
  'CALM_DESTINATION_NAME',
] as const;

/**
 * Where the connection comes from. `CALM_SERVICE_KEY` names a key file and excludes every other
 * connection setting: two sources would leave it open which one calmcp uses. The saved key is the
 * fallback when nothing is configured, so a client entry of plain `npx -y @consetto/calmcp` works after setup.
 */
function connectionSource(
  env: NodeJS.ProcessEnv,
  sandbox: boolean,
  savedKeyPath: string | undefined,
): { key?: ServiceKeyValues; source: string } {
  const configured = CONNECTION_VARIABLES.filter((name) => setValue(env, name) !== undefined);
  const keyFile = setValue(env, SERVICE_KEY_ENV);
  if (keyFile !== undefined) {
    const clash = sandbox ? [...configured, 'CALM_SANDBOX'] : configured;
    if (clash.length > 0) {
      throw ConfigError.invalid(
        `${SERVICE_KEY_ENV} cannot be combined with ${clash.join(', ')}: unset one of the two`,
      );
    }
    return { key: readServiceKey(keyFile), source: `service key ${keyFile} (${SERVICE_KEY_ENV})` };
  }
  if (sandbox) return { source: 'sandbox (CALM_SANDBOX)' };
  if (setValue(env, 'CALM_DESTINATION_NAME') !== undefined) {
    return { source: 'BTP destination (CALM_DESTINATION_NAME)' };
  }
  if (configured.length > 0) return { source: 'environment variables' };
  if (savedKeyPath !== undefined && existsSync(savedKeyPath)) {
    return { key: readServiceKey(savedKeyPath), source: `saved service key ${savedKeyPath}` };
  }
  return { source: savedKeyPath === undefined ? 'environment variables' : 'none' };
}

/**
 * The trimmed value of a variable, or undefined when it is unset, empty, or a placeholder the host
 * left unfilled. The MCPB bundle passes its settings as `${user_config.<name>}`; a host that leaves
 * one in place would otherwise stop the server that used to start with the default.
 */
function setValue(env: NodeJS.ProcessEnv, name: string): string | undefined {
  const value = env[name]?.trim();
  return value && !/^\$\{[^}]*\}$/.test(value) ? value : undefined;
}

/** Values accepted as true and as false; anything else is a startup error. */
const TRUE_VALUES = ['true', '1', 'yes'];
const FALSE_VALUES = ['false', '0', 'no'];

/**
 * Read a boolean environment variable. Unset or empty is false. Any other value outside the
 * accepted ones is refused rather than read as false: `CALM_WRITE_ENABLED=ture` would otherwise
 * start a read-only server that looks configured for writes.
 *
 * @param env - The environment.
 * @param name - The variable.
 * @returns The value.
 * @throws {ConfigError} On a value that is neither true nor false.
 */
export function parseBool(env: NodeJS.ProcessEnv, name: string): boolean {
  const value = setValue(env, name)?.toLowerCase();
  if (!value) return false;
  if (TRUE_VALUES.includes(value)) return true;
  if (FALSE_VALUES.includes(value)) return false;
  throw ConfigError.invalid(
    `${name} must be true or false (also accepted: 1/0, yes/no), not '${env[name]}'`,
  );
}

/**
 * Read a numeric environment variable. Unset or empty gives the default. A value that is not a
 * number, or outside the range, is refused rather than replaced by the default: the operator set it
 * for a reason, and running with a different value than the one configured is the wrong-but-plausible
 * failure calmcp avoids elsewhere.
 *
 * @param env - The environment.
 * @param name - The variable.
 * @param fallback - The default.
 * @param range - Inclusive bounds, and whether only whole numbers are accepted.
 * @returns The value.
 * @throws {ConfigError} On a malformed or out-of-range value.
 */
export function parseNumber(
  env: NodeJS.ProcessEnv,
  name: string,
  fallback: number,
  range: { min?: number; max?: number; integer?: boolean } = {},
): number {
  const raw = setValue(env, name);
  if (!raw) return fallback;
  const n = Number(raw);
  const bounds =
    range.max !== undefined
      ? `between ${range.min ?? 0} and ${range.max}`
      : `at least ${range.min ?? 0}`;
  if (!Number.isFinite(n) || (range.integer && !Number.isInteger(n))) {
    throw ConfigError.invalid(
      `${name} must be ${range.integer ? 'a whole number' : 'a number'} ${bounds}, not '${raw}'`,
    );
  }
  if ((range.min !== undefined && n < range.min) || (range.max !== undefined && n > range.max)) {
    throw ConfigError.invalid(`${name} must be ${bounds}, not ${raw}`);
  }
  return n;
}

/** Default HTTP port when neither `--port` nor `PORT` is set. */
const DEFAULT_PORT = 8080;

/** Which transport to start. */
export type Transport = 'stdio' | 'http';

/**
 * The transport: `--http`, else `CALM_TRANSPORT`, else stdio. An unknown value is refused, so
 * `CALM_TRANSPORT=HTTPS` does not quietly start stdio on a server that waits for HTTP.
 *
 * @param env - The environment.
 * @param cliHttp - Whether `--http` was given.
 * @returns The transport.
 * @throws {ConfigError} On a value other than stdio or http.
 */
export function transportFromEnv(env: NodeJS.ProcessEnv, cliHttp?: boolean): Transport {
  if (cliHttp) return 'http';
  const value = env.CALM_TRANSPORT?.trim().toLowerCase();
  if (!value || value === 'stdio') return 'stdio';
  if (value === 'http') return 'http';
  throw ConfigError.invalid(`CALM_TRANSPORT must be stdio or http, not '${env.CALM_TRANSPORT}'`);
}

/** Settings of the HTTP transport, read and checked before it starts. */
export interface HttpSettings {
  port: number;
  /** Running on Cloud Foundry (`VCAP_APPLICATION` set). */
  onCloudFoundry: boolean;
  /**
   * `CALM_HTTP_ALLOW_UNAUTHENTICATED`, already false on Cloud Foundry: a lost xsuaa binding must
   * never expose Cloud ALM publicly.
   */
  allowUnauthenticated: boolean;
  /** `CALM_HTTP_API_KEY`, the shared key of the API-key path; at least 32 characters. */
  apiKey?: string;
  /** Exact CORS origins, or false for no CORS headers. */
  corsOrigins: string[] | false;
  /** `CALM_DCR_SIGNING_SECRET`; when unset, the XSUAA client secret is used. */
  dcrSigningSecret?: string;
  /** OAuth redirect URI patterns: the known clients plus `CALM_OAUTH_REDIRECT_PATTERNS`. */
  redirectPatterns: string[];
}

/**
 * Shortest `CALM_HTTP_API_KEY` accepted. The key is the only thing between the internet and Cloud
 * ALM on the API-key path, and nothing limits guesses per key, only requests per address; 32
 * characters is out of reach of guessing even when they are hexadecimal (128 bits).
 */
export const MIN_HTTP_API_KEY_LENGTH = 32;

/**
 * `CALM_HTTP_API_KEY`, or undefined when unset or left as an unfilled placeholder. A key that is
 * too short is refused rather than used: `test` would start a server that looks protected. The
 * message gives the length, never the key.
 */
function httpApiKey(env: NodeJS.ProcessEnv): string | undefined {
  const key = setValue(env, 'CALM_HTTP_API_KEY');
  if (key !== undefined && key.length < MIN_HTTP_API_KEY_LENGTH) {
    throw ConfigError.invalid(
      `CALM_HTTP_API_KEY must have at least ${MIN_HTTP_API_KEY_LENGTH} characters, not ` +
        `${key.length}. Generate one with: openssl rand -base64 48`,
    );
  }
  return key;
}

/**
 * Read and check the HTTP transport settings. `CALM_PUBLIC_URL` is read by the auth package's
 * `resolveAppUrl` itself, and the XSUAA binding from `VCAP_SERVICES`.
 *
 * @param env - The environment.
 * @param cliPort - The `--port` option, which takes precedence over `PORT`.
 * @returns The settings.
 * @throws {ConfigError} On a malformed port or boolean, or an API key that is too short.
 * @throws {Error} On a malformed CORS origin (see {@link parseCorsOrigins}).
 */
export function httpSettingsFromEnv(env: NodeJS.ProcessEnv, cliPort?: string): HttpSettings {
  // `--port` overrides PORT; an error names whichever was given.
  const [source, name] = cliPort !== undefined ? [{ '--port': cliPort }, '--port'] : [env, 'PORT'];
  const port = parseNumber(source, name, DEFAULT_PORT, { min: 1, max: 65535, integer: true });
  const onCloudFoundry = Boolean(env.VCAP_APPLICATION);
  // Parsed on Cloud Foundry too, so a typo is reported there as well, then ignored.
  const allowOpen = parseBool(env, 'CALM_HTTP_ALLOW_UNAUTHENTICATED');
  return {
    port,
    onCloudFoundry,
    allowUnauthenticated: allowOpen && !onCloudFoundry,
    apiKey: httpApiKey(env),
    corsOrigins: parseCorsOrigins(env.CALM_CORS_ORIGINS),
    dcrSigningSecret: env.CALM_DCR_SIGNING_SECRET?.trim() || undefined,
    redirectPatterns: redirectPatterns(env),
  };
}

/**
 * Refuse an open HTTP endpoint together with a write switch.
 *
 * The open endpoint has no caller identity, so every caller counts as a writer (see
 * `buildMcpServer`). It listens on 127.0.0.1 and checks the Host header, but anything else on the
 * machine that reaches the port (another process, another user) could create and update in Cloud
 * ALM. Writes need a caller calmcp can name: stdio, or HTTP behind XSUAA.
 *
 * @param open - Whether `/mcp` will be served without authentication.
 * @param config - The Cloud ALM settings, for the write switches.
 * @throws {ConfigError} When both are set.
 */
export function refuseOpenWrites(
  open: boolean,
  config: Pick<Config, 'writeEnabled' | 'updateEnabled'>,
): void {
  if (!open) return;
  const switches = [
    config.writeEnabled && 'CALM_WRITE_ENABLED',
    config.updateEnabled && 'CALM_UPDATE_ENABLED',
  ].filter(Boolean);
  if (switches.length === 0) return;
  throw ConfigError.invalid(
    `CALM_HTTP_ALLOW_UNAUTHENTICATED=true cannot be combined with ${switches.join(' or ')}: ` +
      'without authentication anything that reaches the port could change Cloud ALM. Use the ' +
      'stdio transport for writes, or serve HTTP behind XSUAA.',
  );
}

/** One origin as a browser sends it: scheme, host and optional port, nothing else. */
const ORIGIN = /^https?:\/\/[a-z0-9.-]+(:\d{1,5})?$/i;

/**
 * Parse `CALM_CORS_ORIGINS` into the origins the `cors` middleware may allow. Unset means no CORS
 * headers: MCP clients call the endpoint server-side, so only browser-based clients need an entry.
 *
 * A wildcard is refused rather than honoured. Behind auth it gains nothing, and on the open local
 * endpoint (`CALM_HTTP_ALLOW_UNAUTHENTICATED`) it would let any website the developer visits call
 * 127.0.0.1 from the browser and read Cloud ALM data: without CORS headers the browser's preflight
 * blocks that. A malformed entry is refused too, so a typo cannot quietly disable a client.
 *
 * @param value - The raw environment value, a comma-separated list of origins.
 * @returns The origins, or `false` when none are configured.
 * @throws {Error} On `*` or an entry that is not `http(s)://host[:port]`.
 */
export function parseCorsOrigins(value: string | undefined): string[] | false {
  const origins = (value ?? '')
    .split(',')
    .map((origin) => origin.trim())
    .filter(Boolean);
  if (origins.length === 0) return false;
  for (const origin of origins) {
    if (origin.includes('*')) {
      throw new Error(
        `CALM_CORS_ORIGINS must list exact origins; the wildcard "${origin}" is not supported. ` +
          'Name each browser client, e.g. CALM_CORS_ORIGINS=http://localhost:6274.',
      );
    }
    if (!ORIGIN.test(origin)) {
      throw new Error(
        `CALM_CORS_ORIGINS entry "${origin}" is not an origin: use scheme://host[:port] with no ` +
          'path or trailing slash, e.g. https://client.example.com.',
      );
    }
  }
  return origins;
}
