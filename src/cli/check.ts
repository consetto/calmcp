// The connection check behind `calmcp setup` and `calmcp doctor`: a token, the scopes it carries,
// and one read. It names the step that fails and never prints a secret or a token.

import { createAuthProvider } from '../auth/index.js';
import { CalmClients } from '../calm/index.js';
import type { Config } from '../config.js';
import { createLogger } from '../logging.js';

/** Scopes calmcp's read tools use; a missing one disables part of them, not all. */
export const READ_SCOPES = [
  'calm-api.projects.read',
  'calm-api.tasks.read',
  'calm-api.features.read',
  'calm-api.documents.read',
  'calm-api.testcases.read',
  'calm-api.testplans.read',
  'calm-api.processhierarchy.read',
  'calm-api.processmanagement.read',
  'calm-api.lib.read',
  'calm-api.landscape.read',
  'calm-api.bsm.read',
  'calm-api.analytics.read',
  'calm-api.analytics.providers.read',
] as const;

/** Scopes without which answers are quietly smaller: hidden projects, analytics providers. */
export const COMPLETENESS_SCOPES = [
  'calm-api.projects.private.read',
  'calm-api.projects.protected.read',
  'calm-api.defects.read',
  'calm-api.requirements.read',
  'calm-api.tests.read',
] as const;

/** Scopes `calm_create` and `calm_update` write with. */
export const WRITE_SCOPES = [
  'calm-api.tasks.write',
  'calm-api.features.write',
  'calm-api.documents.write',
  'calm-api.lib.write',
  'calm-api.testcases.write',
] as const;

/** One line of a check: passed, a warning, or a failure that stops calmcp from working. */
export interface CheckLine {
  status: 'ok' | 'warn' | 'fail';
  text: string;
}

/** The scopes in a token, without the `<xsappname>.` prefix XSUAA puts in front of each. */
export function tokenScopes(authorization: string | undefined): string[] {
  const token = authorization?.replace(/^Bearer\s+/i, '');
  const payload = token?.split('.')[1];
  if (!payload) return [];
  try {
    const claims = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) as {
      scope?: unknown;
    };
    if (!Array.isArray(claims.scope)) return [];
    return claims.scope
      .filter((scope): scope is string => typeof scope === 'string')
      .map((scope) => scope.slice(scope.indexOf('.') + 1));
  } catch {
    return [];
  }
}

/** Compare granted scopes with what calmcp uses. */
export function scopeLines(granted: readonly string[], writes: boolean): CheckLine[] {
  const missing = (list: readonly string[]) => list.filter((scope) => !granted.includes(scope));
  const lines: CheckLine[] = [];
  const read = missing(READ_SCOPES);
  lines.push(
    read.length === 0
      ? { status: 'ok', text: `all ${READ_SCOPES.length} read scopes calmcp uses` }
      : {
          status: 'warn',
          text: `missing read scopes (those reads fail with 403): ${read.join(', ')}`,
        },
  );
  const completeness = missing(COMPLETENESS_SCOPES);
  if (completeness.length > 0) {
    lines.push({
      status: 'warn',
      text: `missing ${completeness.join(', ')}: counts and lists can come back smaller than the Cloud ALM UI shows`,
    });
  }
  const write = missing(WRITE_SCOPES);
  if (writes) {
    if (write.length > 0) {
      lines.push({
        status: 'warn',
        text: `writes are switched on, but the key lacks ${write.join(', ')}`,
      });
    } else {
      lines.push({ status: 'ok', text: 'the write scopes calm_create and calm_update use' });
    }
  } else if (write.length < WRITE_SCOPES.length) {
    lines.push({
      status: 'ok',
      text: 'the key has write scopes; calmcp stays read-only unless CALM_WRITE_ENABLED or CALM_UPDATE_ENABLED is set',
    });
  }
  return lines;
}

/**
 * Check the connection: a token (OAuth2 mode), its scopes, and one read of the project list.
 *
 * @param config - The validated configuration.
 * @returns The lines to print, in order. A failed step ends the check.
 */
export async function checkConnection(config: Config): Promise<CheckLine[]> {
  if (config.destinationName) {
    return [
      {
        status: 'warn',
        text: 'a BTP destination is configured; it can only be checked from the deployed app',
      },
    ];
  }
  const lines: CheckLine[] = [];
  const logger = createLogger(false);
  const auth = createAuthProvider(config, logger);
  if (!config.sandbox) {
    let authorization: string | undefined;
    try {
      authorization = (await auth.authorize()).headers.Authorization;
    } catch (error) {
      lines.push({
        status: 'fail',
        text: `token from ${hostOf(config.tokenUrl())}: ${(error as Error).message}`,
      });
      return lines;
    }
    lines.push({ status: 'ok', text: `token from ${hostOf(config.tokenUrl())}` });
    lines.push(
      ...scopeLines(tokenScopes(authorization), config.writeEnabled || config.updateEnabled),
    );
  }

  const clients = new CalmClients(auth, config, logger);
  try {
    const projects = await clients.getRest('projects', '/projects');
    const count = Array.isArray(projects) ? projects.length : undefined;
    lines.push({
      status: 'ok',
      text: `read the project list at ${hostOf(config.apiBaseUrl())}${count === undefined ? '' : `: ${count} project(s)`}`,
    });
  } catch (error) {
    lines.push({ status: 'fail', text: `reading the project list: ${(error as Error).message}` });
  }
  return lines;
}

function hostOf(url: string | undefined): string {
  try {
    return url ? new URL(url).host : 'the token service';
  } catch {
    return 'the token service';
  }
}
