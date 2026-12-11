// `calmcp doctor`: check what calmcp would start with in this terminal, and which MCP clients have
// it. Names the step that fails; prints no secret.

import { existsSync, statSync } from 'node:fs';
import { Config } from '../config.js';
import { savedKeyPath } from '../serviceKey.js';
import { type CheckLine, checkConnection } from './check.js';
import { CLIENTS, type ClientEnvironment, systemEnvironment } from './clients.js';
import { type Io, printLines } from './io.js';

/** The oldest Node.js release calmcp supports (package.json engines). */
const MIN_NODE_MAJOR = 22;

/**
 * Run the checks.
 *
 * @returns The process exit code: 1 when a check failed.
 */
export async function runDoctor(
  io: Io,
  ctx: ClientEnvironment = systemEnvironment(),
  nodeVersion = process.versions.node,
): Promise<number> {
  const lines: CheckLine[] = [];
  const major = Number(nodeVersion.split('.')[0]);
  lines.push(
    major >= MIN_NODE_MAJOR
      ? { status: 'ok', text: `Node.js ${nodeVersion}` }
      : { status: 'fail', text: `Node.js ${nodeVersion}; calmcp needs ${MIN_NODE_MAJOR} or later` },
  );

  const saved = savedKeyPath(ctx.env, ctx.platform, ctx.home);
  let config: Config | undefined;
  try {
    config = Config.fromEnv(ctx.env, { savedKeyPath: saved });
    const where =
      config.sandbox || config.destinationName
        ? ''
        : `, tenant ${config.tenant} (${config.region})`;
    lines.push({ status: 'ok', text: `connection from ${config.source}${where}` });
  } catch (error) {
    lines.push({ status: 'fail', text: (error as Error).message });
  }
  if (ctx.platform !== 'win32' && existsSync(saved) && (statSync(saved).mode & 0o077) !== 0) {
    lines.push({
      status: 'warn',
      text: `${saved} is readable by other users: chmod 600 "${saved}"`,
    });
  }
  if (config) lines.push(...(await checkConnection(config)));
  if (config) {
    const writes = [config.writeEnabled && 'create', config.updateEnabled && 'update'].filter(
      Boolean,
    );
    lines.push({
      status: 'ok',
      text:
        writes.length > 0
          ? `${writes.join(' and ')} access switched on in this terminal`
          : 'read-only in this terminal (a client entry can still set CALM_WRITE_ENABLED)',
    });
  }

  io.print('calmcp doctor');
  printLines(io, lines);

  io.print('MCP clients:');
  for (const client of CLIENTS) {
    if (!client.detect(ctx)) continue;
    const configured = client.configured(ctx);
    const text =
      configured === true
        ? `${client.name}: calmcp configured`
        : configured === false
          ? `${client.name}: no calmcp entry; run npx -y @consetto/calmcp setup`
          : `${client.name}: its configuration could not be read`;
    printLines(io, [{ status: configured === true ? 'ok' : 'warn', text }]);
  }
  return lines.some((line) => line.status === 'fail') ? 1 : 0;
}
