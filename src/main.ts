// calmcp itself, loaded by index.ts once the Node.js version is known to work. Parses CLI flags,
// loads configuration from the environment, and starts the requested transport: stdio (default,
// for local MCP clients) or Streamable HTTP (for BTP / remote).

import { loadXsuaaCredentials, resolveAppUrl, type XsuaaCredentials } from '@arc-mcp/xsuaa-auth';
import { Command } from 'commander';
import { CLIENTS } from './cli/clients.js';
import { runDoctor } from './cli/doctor.js';
import { terminalIo } from './cli/io.js';
import { runSetup } from './cli/setup.js';
import { Config, httpSettingsFromEnv, refuseOpenWrites, transportFromEnv } from './config.js';
import { loadEnvFile, unreadEnvFileHint } from './envFile.js';
import { ConfigError } from './errors.js';
import { createLogger } from './logging.js';
import { buildMcpServer, createClients, VIEWER_SCOPE, WRITER_SCOPE } from './server.js';
import { savedKeyPath } from './serviceKey.js';
import { createHttpApp } from './transport/http.js';
import { startStdio } from './transport/stdio.js';

/** Default per-client rate limit (requests/minute) for the HTTP transport. */
const DEFAULT_RATE_LIMIT = 120;

/** CLI options parsed by commander. */
interface CliOptions {
  http?: boolean;
  port?: string;
  dotenv?: string;
}

/** Whether `--dotenv` was given; decides the hint a configuration error gets. */
let envFileGiven = false;

/**
 * Load the XSUAA credentials when an xsuaa service is bound. A bound but unreadable binding is a
 * startup error rather than a silent fall-back to weaker (or no) authentication.
 */
function loadXsuaaIfBound(): XsuaaCredentials | undefined {
  const raw = process.env.VCAP_SERVICES;
  if (!raw) {
    return undefined;
  }
  let bound = false;
  try {
    bound = Object.hasOwn(JSON.parse(raw) as object, 'xsuaa');
  } catch {
    throw new Error('VCAP_SERVICES is not valid JSON');
  }
  return bound ? loadXsuaaCredentials() : undefined;
}

async function main(): Promise<void> {
  const program = new Command();
  program
    .name('calmcp')
    .description(
      'Model Context Protocol server for SAP Cloud ALM (read-only unless CALM_WRITE_ENABLED=true)',
    )
    .option('--http', 'run the Streamable HTTP transport (default: stdio)')
    .option('-p, --port <port>', 'HTTP port (HTTP transport only)')
    .option(
      '--dotenv <path>',
      'read settings from this env file; a .env in the working directory is not read on its own',
    )
    .action(async () => serve(program.opts<CliOptions>()));
  program
    .command('setup')
    .description(
      'check a Cloud ALM API service key, save it for calmcp and add calmcp to your MCP clients',
    )
    .argument('[keyfile]', 'the service key file downloaded from SAP BTP')
    .option(
      '--client <ids>',
      `clients to add calmcp to: ${CLIENTS.map((c) => c.id).join(', ')} or none`,
    )
    .option('--no-input', 'ask nothing; name the key file and the clients')
    .action(async (keyfile: string | undefined, opts: { client?: string; input: boolean }) => {
      const clients = opts.client
        ?.split(',')
        .map((id) => id.trim())
        .filter(Boolean);
      process.exitCode = await runSetup({ key: keyfile, clients }, terminalIo(opts.input));
    });
  program
    .command('doctor')
    .description(
      'check the Node.js version, the saved key, token, scopes, one read and your MCP clients',
    )
    .action(async () => {
      process.exitCode = await runDoctor(terminalIo(false));
    });
  // Always Node.js argument layout. Under Electron (Claude Desktop runs an extension with the Node.js
  // of its app) commander would otherwise take argv[1], the path of this script, as an argument and
  // stop with "too many arguments" (#113).
  await program.parseAsync(process.argv, { from: 'node' });
}

/** Start the MCP server. */
async function serve(options: CliOptions): Promise<void> {
  // Only a file the operator names: see src/envFile.ts. Variables already set keep their value.
  if (options.dotenv !== undefined) {
    envFileGiven = true;
    loadEnvFile(options.dotenv);
  }

  // Every setting is read and checked before anything starts, so a typo stops the server here.
  // With no connection configured, the key `calmcp setup` saved is used.
  const config = Config.fromEnv(process.env, { savedKeyPath: savedKeyPath() });
  const transport = transportFromEnv(process.env, options.http === true);
  const http = transport === 'http' ? httpSettingsFromEnv(process.env, options.port) : undefined;
  const logger = createLogger(config.debug);
  // The Cloud ALM clients (and their token caches) are created once and shared across requests.
  const clients = createClients(config, logger);

  if (http) {
    const { port } = http;
    // Protect /mcp with a static API key (CALM_HTTP_API_KEY) and/or XSUAA + MCP-native OAuth when an
    // XSUAA service is bound (BTP). Without either, startup fails unless the operator explicitly opts
    // into an open endpoint for local development, which is then bound to loopback only. On Cloud
    // Foundry the opt-in is ignored: a lost xsuaa binding must never expose Cloud ALM publicly.
    const allowOpen = http.allowUnauthenticated;
    const xsuaaCredentials = loadXsuaaIfBound();
    const httpApiKey = http.apiKey;
    const open = !xsuaaCredentials && !httpApiKey;
    if (open && !allowOpen) {
      throw new Error(
        'HTTP transport needs authentication: bind an XSUAA service or set CALM_HTTP_API_KEY. ' +
          'For local development only, CALM_HTTP_ALLOW_UNAUTHENTICATED=true serves /mcp on ' +
          '127.0.0.1 without auth.',
      );
    }
    refuseOpenWrites(open, config);
    if (xsuaaCredentials && !http.dcrSigningSecret) {
      // The XSUAA client secret changes with every `cf deploy`, which invalidates every client
      // registered before. Not required, so existing deployments keep starting.
      logger.warn(
        'CALM_DCR_SIGNING_SECRET is not set: client registrations are signed with the XSUAA ' +
          'client secret and are lost when it rotates (e.g. on cf deploy). Set a secret of its own.',
      );
    }
    const app = createHttpApp({
      buildServer: (authInfo) => buildMcpServer(clients, logger, authInfo),
      corsOrigins: http.corsOrigins,
      rateLimitPerMinute: DEFAULT_RATE_LIMIT,
      logger,
      requireAuth: !allowOpen,
      localOnly: open,
      trustProxy: http.onCloudFoundry,
      auth: {
        // Entry form (not a bare string) so the key carries the Viewer scope and passes
        // requiredScopes when XSUAA is also bound. Never Writer: the key is shared and static.
        apiKeys: httpApiKey ? [{ key: httpApiKey, scopes: [VIEWER_SCOPE] }] : undefined,
        xsuaa: xsuaaCredentials
          ? {
              credentials: xsuaaCredentials,
              appUrl: resolveAppUrl(process.env, { publicUrlEnvVar: 'CALM_PUBLIC_URL', port }),
              clientIdPrefix: 'calmcp-',
              dcrKdfLabel: 'calmcp-dcr/v1',
              stateKdfLabel: 'calmcp-oauth-state/v1',
              scopesSupported: [VIEWER_SCOPE, WRITER_SCOPE],
              requiredScopes: [VIEWER_SCOPE],
              resourceName: 'calmcp (SAP Cloud ALM MCP Server)',
              dcrSigningSecret: http.dcrSigningSecret ?? xsuaaCredentials.clientsecret,
              redirectUriPatterns: http.redirectPatterns,
              dcrRedirectUriPatterns: http.redirectPatterns,
            }
          : undefined,
      },
    });
    // Express hands a bind error (port in use, no permission) to the same callback as success.
    // Taken for success, the process logged "listening" and then ended with exit code 0, so a
    // supervisor saw a clean stop and the log said the server was up.
    await new Promise<void>((resolve, reject) => {
      const done = (error?: Error) => (error ? reject(error) : resolve());
      if (open) {
        app.listen(port, '127.0.0.1', done);
      } else {
        app.listen(port, done);
      }
    });
    logger.info({ port, loopbackOnly: open }, 'calmcp HTTP transport listening');
  } else {
    const server = buildMcpServer(clients, logger);
    await startStdio(server, logger);
  }
}

main().catch((error) => {
  // The logger may not exist yet if config failed; write the fatal error to stderr directly.
  const hint = error instanceof ConfigError ? unreadEnvFileHint(envFileGiven) : '';
  process.stderr.write(`calmcp failed to start: ${(error as Error).message}${hint}\n`);
  process.exit(1);
});
