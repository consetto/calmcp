// `calmcp setup`: check a service key against Cloud ALM, save it where calmcp finds it, and add
// calmcp to the user's MCP clients.
//
// Nothing is saved before the key has fetched a token and read the project list, so a wrong key
// never replaces a working one. The key file is saved readable by the user only, and holds just
// what calmcp needs from the downloaded key.

import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { join, resolve } from 'node:path';
import { Config } from '../config.js';
import {
  parseServiceKey,
  readServiceKey,
  type ServiceKeyValues,
  savedKeyPath,
} from '../serviceKey.js';
import { checkConnection } from './check.js';
import { CLIENTS, type ClientEnvironment, type McpClient, systemEnvironment } from './clients.js';
import { type Io, printLines } from './io.js';

export interface SetupOptions {
  /** The service key file; asked for when missing and the terminal can answer. */
  key?: string;
  /** Client ids to add calmcp to; asked for when missing and the terminal can answer. */
  clients?: string[];
}

/** How recent a download has to be to be offered as the key. */
const CANDIDATE_DAYS = 14;

/**
 * Run setup.
 *
 * @returns The process exit code.
 */
export async function runSetup(
  options: SetupOptions,
  io: Io,
  ctx: ClientEnvironment = systemEnvironment(),
): Promise<number> {
  // Unknown client names stop setup before anything is checked or written.
  const unknown = (options.clients ?? []).filter(
    (id) => id !== 'none' && !CLIENTS.some((client) => client.id === id),
  );
  if (unknown.length > 0) {
    io.print(
      `Unknown client ${unknown.join(', ')}. Known: ${CLIENTS.map((c) => c.id).join(', ')}, none.`,
    );
    return 2;
  }

  const saved = savedKeyPath(ctx.env, ctx.platform, ctx.home);
  const keyPath = await chooseKey(options.key, saved, io, ctx);
  if (keyPath === undefined) return 2;

  let values: ServiceKeyValues;
  let config: Config;
  try {
    values = readServiceKey(keyPath);
    config = new Config(
      { ...values, sandbox: false, debug: false, timeoutSeconds: 30, tokenRefreshBufferSeconds: 5 },
      `service key ${keyPath}`,
    );
    config.validate();
  } catch (error) {
    io.print(`✗ ${(error as Error).message}`);
    return 1;
  }

  io.print(`Checking the key against tenant ${values.tenant} (${values.region}):`);
  const lines = await checkConnection(config);
  printLines(io, lines);
  if (lines.some((line) => line.status === 'fail')) {
    io.print('Nothing was saved. Fix the step marked ✗ and run setup again.');
    return 1;
  }

  if (resolve(keyPath) !== resolve(saved)) {
    saveKey(saved, values);
    io.print(`Saved the key to ${saved}, readable only by you.`);
  }

  const chosen = await chooseClients(options.clients, io, ctx);
  const done: McpClient[] = [];
  for (const client of chosen) {
    const result = client.configure(ctx);
    const mark = result.status === 'manual' ? '!' : '✓';
    io.print(
      `  ${mark} ${client.name}: ${result.status === 'added' ? `added (${result.detail})` : result.detail}`,
    );
    if (result.status !== 'manual') done.push(client);
  }

  io.print('');
  io.print('Next:');
  for (const client of done) io.print(`  ${client.name}: ${client.restart}`);
  if (chosen.length === 0) {
    io.print(
      '  Add calmcp to your MCP client as the command `npx -y @consetto/calmcp`; it reads the saved key.',
    );
  }
  io.print('  Then ask: "Which Cloud ALM projects can I access?"');
  io.print(
    '  calmcp is read-only. To let the assistant create objects, set CALM_WRITE_ENABLED=true in ' +
      "the client's calmcp entry (see docs/write-access.md in the repository).",
  );
  io.print(
    '  `npx -y @consetto/calmcp doctor` checks the setup again; run setup again after the key changes.',
  );
  return 0;
}

async function chooseKey(
  given: string | undefined,
  saved: string,
  io: Io,
  ctx: ClientEnvironment,
): Promise<string | undefined> {
  if (given !== undefined) return expandHome(given, ctx.home);
  const candidates = keyCandidates(join(ctx.home, 'Downloads'));
  if (existsSync(saved)) candidates.push(saved);
  if (!io.ask) {
    io.print('Name the service key file: npx -y @consetto/calmcp setup <file>');
    return undefined;
  }
  io.print(
    'calmcp needs a service key of the SAP Cloud ALM API service instance (a JSON file from SAP BTP).',
  );
  candidates.forEach((path, index) => {
    io.print(`  ${index + 1}) ${path}${path === saved ? ' (saved before)' : ''}`);
  });
  const prompt =
    candidates.length > 0 ? 'Number or path of the key file [1]: ' : 'Path of the key file: ';
  const answer = await io.ask(prompt);
  if (answer === '' && candidates.length > 0) return candidates[0];
  const number = Number(answer);
  if (Number.isInteger(number) && number >= 1 && number <= candidates.length)
    return candidates[number - 1];
  if (answer === '') {
    io.print('No key file given.');
    return undefined;
  }
  // A path dragged into a terminal can arrive quoted.
  return expandHome(answer.replace(/^(['"])(.*)\1$/, '$2'), ctx.home);
}

/** Service keys among the recent JSON files of a directory, newest first. */
export function keyCandidates(directory: string, now = Date.now()): string[] {
  let names: string[];
  try {
    names = readdirSync(directory).filter((name) => name.toLowerCase().endsWith('.json'));
  } catch {
    return [];
  }
  const found: { path: string; time: number }[] = [];
  for (const name of names) {
    const path = join(directory, name);
    try {
      const stat = statSync(path);
      if (!stat.isFile() || stat.size > 64_000) continue;
      if (now - stat.mtimeMs > CANDIDATE_DAYS * 86_400_000) continue;
      parseServiceKey(readFileSync(path, 'utf8'), path);
      found.push({ path, time: stat.mtimeMs });
    } catch {
      // Not a service key, or not readable: not offered.
    }
  }
  return found.sort((a, b) => b.time - a.time).map((entry) => entry.path);
}

async function chooseClients(
  given: string[] | undefined,
  io: Io,
  ctx: ClientEnvironment,
): Promise<McpClient[]> {
  if (given !== undefined) return CLIENTS.filter((client) => given.includes(client.id));
  const detected = CLIENTS.filter((client) => client.detect(ctx));
  if (detected.length === 0) {
    io.print('No MCP client found to add calmcp to.');
    return [];
  }
  if (!io.ask) {
    io.print(
      `Clients found: ${detected.map((c) => c.id).join(', ')}. Add calmcp with --client <id,...>.`,
    );
    return [];
  }
  io.print('Add calmcp to:');
  for (const [index, client] of detected.entries()) io.print(`  ${index + 1}) ${client.name}`);
  const answer = (
    await io.ask('Numbers separated by commas, Enter for all, or "none": ')
  ).toLowerCase();
  if (answer === 'none') return [];
  if (answer === '') return detected;
  const picked = answer
    .split(/[\s,]+/)
    .map(Number)
    .filter((n) => Number.isInteger(n) && n >= 1 && n <= detected.length);
  return detected.filter((_, index) => picked.includes(index + 1));
}

/**
 * Save what calmcp needs from the key, readable by the user only. Written to a new file that is
 * renamed over the old one, so the old key stays in place until the new one is complete.
 */
export function saveKey(path: string, values: ServiceKeyValues): void {
  const dir = join(path, '..');
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const key = {
    uaa: {
      url: `https://${values.tenant}.authentication.${values.authRegion}.hana.ondemand.com`,
      clientid: values.clientId,
      clientsecret: values.clientSecret,
    },
    endpoints: { Api: `https://${values.tenant}.${values.region}.alm.cloud.sap/api` },
  };
  const temporary = `${path}.${process.pid}.tmp`;
  writeFileSync(temporary, `${JSON.stringify(key, null, 2)}\n`, { mode: 0o600 });
  renameSync(temporary, path);
}

function expandHome(path: string, home: string): string {
  return path.replace(/^~(?=$|[/\\])/, home);
}
