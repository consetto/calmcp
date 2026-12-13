import {
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { MockAgent, setGlobalDispatcher } from 'undici';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { scopeLines, tokenScopes } from '../../src/cli/check.js';
import { CLIENTS, type ClientEnvironment } from '../../src/cli/clients.js';
import { runDoctor } from '../../src/cli/doctor.js';
import type { Io } from '../../src/cli/io.js';
import { keyCandidates, runSetup, saveKey } from '../../src/cli/setup.js';
import { Config } from '../../src/config.js';
import { parseServiceKey, readServiceKey } from '../../src/serviceKey.js';

const SECRET = 'very-secret-client-secret';

function keyText(overrides: { url?: string; api?: string; secret?: string } = {}): string {
  return JSON.stringify({
    uaa: {
      url: overrides.url ?? 'https://acme.authentication.eu10.hana.ondemand.com',
      clientid: 'sb-calm!b1',
      clientsecret: overrides.secret ?? SECRET,
      xsappname: 'calm',
    },
    endpoints: { Api: overrides.api ?? 'https://eu10.alm.cloud.sap/api' },
  });
}

/** A JWT whose payload carries the given scopes, as XSUAA prefixes them. */
function token(scopes: string[]): string {
  const part = (value: object) => Buffer.from(JSON.stringify(value)).toString('base64url');
  return `${part({ alg: 'none' })}.${part({ scope: scopes.map((s) => `sapcloudalm!b1.${s}`) })}.sig`;
}

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'calmcp-setup-'));
});
afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

describe('parseServiceKey', () => {
  it('reads tenant, region and auth region from a regional key', () => {
    expect(parseServiceKey(keyText(), 'key')).toEqual({
      tenant: 'acme',
      region: 'eu10',
      authRegion: 'eu10',
      clientId: 'sb-calm!b1',
      clientSecret: SECRET,
    });
  });

  it('keeps the data-centre suffix of the API region apart from the auth region', () => {
    const values = parseServiceKey(
      keyText({ api: 'https://acme.eu10-004.alm.cloud.sap/api' }),
      'key',
    );
    expect(values).toMatchObject({ region: 'eu10-004', authRegion: 'eu10' });
  });

  it.each([
    ['a token host outside SAP', { url: 'https://acme.authentication.eu10.evil.example' }],
    ['a plain http token URL', { url: 'http://acme.authentication.eu10.hana.ondemand.com' }],
    ['an API host outside Cloud ALM', { api: 'https://eu10.example.com/api' }],
    ['an API URL of another tenant', { api: 'https://other.eu10.alm.cloud.sap/api' }],
  ])('refuses %s', (_, overrides) => {
    expect(() => parseServiceKey(keyText(overrides), 'key')).toThrow(/Invalid configuration/);
  });

  it('never quotes the key in its messages', () => {
    for (const text of [
      `{"uaa": {"clientsecret": "${SECRET}"`,
      `{"uaa":{"clientsecret":"${SECRET}"}}`,
    ]) {
      let message = '';
      try {
        parseServiceKey(text, 'key');
      } catch (error) {
        message = (error as Error).message;
      }
      expect(message).not.toBe('');
      expect(message).not.toContain(SECRET);
    }
  });
});

describe('Config.fromEnv with a service key', () => {
  const base = { CALM_SANDBOX: 'false' } as NodeJS.ProcessEnv;

  it('reads CALM_SERVICE_KEY', () => {
    const file = join(dir, 'key.json');
    writeFileSync(file, keyText());
    const config = Config.fromEnv({ ...base, CALM_SERVICE_KEY: file });
    expect(config.tokenUrl()).toBe(
      'https://acme.authentication.eu10.hana.ondemand.com/oauth/token',
    );
    expect(config.apiBaseUrl()).toBe('https://acme.eu10.alm.cloud.sap/api');
    expect(config.source).toContain(file);
  });

  it.each([
    ['CALM_TENANT', { CALM_TENANT: 'other' }],
    ['CALM_CLIENT_SECRET', { CALM_CLIENT_SECRET: 'x' }],
    ['CALM_SANDBOX', { CALM_SANDBOX: 'true' }],
  ])('refuses CALM_SERVICE_KEY together with %s', (name, extra) => {
    const file = join(dir, 'key.json');
    writeFileSync(file, keyText());
    expect(() => Config.fromEnv({ ...base, CALM_SERVICE_KEY: file, ...extra })).toThrow(
      new RegExp(`cannot be combined with ${name}`),
    );
  });

  it('uses the saved key only when nothing else configures the connection', () => {
    const saved = join(dir, 'service-key.json');
    writeFileSync(saved, keyText());
    expect(Config.fromEnv(base, { savedKeyPath: saved }).source).toBe(`saved service key ${saved}`);

    const env = {
      ...base,
      CALM_TENANT: 'beta',
      CALM_REGION: 'us10',
      CALM_CLIENT_ID: 'i',
      CALM_CLIENT_SECRET: 's',
    };
    const config = Config.fromEnv(env, { savedKeyPath: saved });
    expect(config.source).toBe('environment variables');
    expect(config.tenant).toBe('beta');
  });

  it('never reads a saved key unless the caller names it', () => {
    expect(() => Config.fromEnv(base)).toThrow(/tenant/);
  });

  it('points to setup when nothing is configured', () => {
    expect(() => Config.fromEnv(base, { savedKeyPath: join(dir, 'missing.json') })).toThrow(
      /calmcp setup/,
    );
  });
});

describe('saveKey', () => {
  it('saves a key only the user can read, which reads back the same', () => {
    const values = parseServiceKey(
      keyText({ api: 'https://acme.eu10-004.alm.cloud.sap/api' }),
      'key',
    );
    const path = join(dir, 'calmcp', 'service-key.json');
    saveKey(path, values);
    expect(readServiceKey(path)).toEqual(values);
    if (process.platform !== 'win32') expect(statSync(path).mode & 0o777).toBe(0o600);
    // Only what calmcp needs is kept.
    expect(readFileSync(path, 'utf8')).not.toContain('xsappname');
  });
});

describe('keyCandidates', () => {
  it('offers recent service keys only, newest first', () => {
    writeFileSync(join(dir, 'other.json'), '{"name": "not a key"}');
    writeFileSync(join(dir, 'key.json'), keyText());
    writeFileSync(join(dir, 'notes.txt'), keyText());
    expect(keyCandidates(dir)).toEqual([join(dir, 'key.json')]);
    expect(keyCandidates(dir, Date.now() + 30 * 86_400_000)).toEqual([]);
  });
});

describe('scopes', () => {
  it('strips the xsappname prefix and names missing scopes', () => {
    const scopes = tokenScopes(
      `Bearer ${token(['calm-api.projects.read', 'calm-api.tasks.write'])}`,
    );
    expect(scopes).toEqual(['calm-api.projects.read', 'calm-api.tasks.write']);
    const lines = scopeLines(scopes, true);
    expect(lines[0]).toMatchObject({ status: 'warn' });
    expect(lines[0]?.text).toContain('calm-api.tasks.read');
    expect(lines.some((line) => line.text.includes('calm-api.features.write'))).toBe(true);
  });
});

/** A home directory with clients installed, and no CLI on the path. */
function fakeHome(): ClientEnvironment {
  const home = join(dir, 'home');
  mkdirSync(join(home, '.cursor'), { recursive: true });
  return { home, platform: 'linux', env: { HOME: home }, run: () => undefined };
}

/** Where setup must save the key: inside the fake home, never the real one. */
const keyIn = (ctx: ClientEnvironment) => join(ctx.home, '.config', 'calmcp', 'service-key.json');

const cursor = CLIENTS.find((client) => client.id === 'cursor');
const vscode = CLIENTS.find((client) => client.id === 'vscode');
const codex = CLIENTS.find((client) => client.id === 'codex');

describe('client configuration', () => {
  it('adds calmcp next to the servers a file already has', () => {
    const ctx = fakeHome();
    const file = join(ctx.home, '.cursor', 'mcp.json');
    writeFileSync(file, JSON.stringify({ mcpServers: { other: { command: 'x' } }, theme: 'dark' }));
    expect(cursor?.configure(ctx).status).toBe('added');
    expect(JSON.parse(readFileSync(file, 'utf8'))).toEqual({
      mcpServers: {
        other: { command: 'x' },
        calmcp: { command: 'npx', args: ['-y', '@consetto/calmcp'] },
      },
      theme: 'dark',
    });
    expect(cursor?.configured(ctx)).toBe(true);
  });

  it.skipIf(process.platform === 'win32')(
    'keeps a file private that holds the secrets of other servers',
    () => {
      const ctx = fakeHome();
      const file = join(ctx.home, '.cursor', 'mcp.json');
      writeFileSync(file, JSON.stringify({ mcpServers: { other: { env: { TOKEN: 's3cret' } } } }), {
        mode: 0o600,
      });
      expect(cursor?.configure(ctx).status).toBe('added');
      expect(statSync(file).mode & 0o777).toBe(0o600);
    },
  );

  it.skipIf(process.platform === 'win32')('creates a new file for the user alone', () => {
    const ctx = fakeHome();
    const file = join(ctx.home, '.cursor', 'mcp.json');
    expect(cursor?.configure(ctx).status).toBe('added');
    expect(statSync(file).mode & 0o777).toBe(0o600);
  });

  it.skipIf(process.platform === 'win32')('writes through a symbolic link, keeping it', () => {
    const ctx = fakeHome();
    const real = join(ctx.home, 'dotfiles-mcp.json');
    const file = join(ctx.home, '.cursor', 'mcp.json');
    writeFileSync(real, JSON.stringify({ mcpServers: {} }), { mode: 0o640 });
    symlinkSync(real, file);
    expect(cursor?.configure(ctx).status).toBe('added');
    expect(lstatSync(file).isSymbolicLink()).toBe(true);
    expect(JSON.parse(readFileSync(real, 'utf8')).mcpServers.calmcp).toBeDefined();
    expect(statSync(real).mode & 0o777).toBe(0o640);
  });

  it('leaves an entry named calmcp as it is', () => {
    const ctx = fakeHome();
    const file = join(ctx.home, '.cursor', 'mcp.json');
    const own = JSON.stringify({ mcpServers: { calmcp: { command: 'node', args: ['mine.js'] } } });
    writeFileSync(file, own);
    expect(cursor?.configure(ctx).status).toBe('present');
    expect(readFileSync(file, 'utf8')).toBe(own);
  });

  it('never rewrites a file with comments', () => {
    const ctx = fakeHome();
    const file = join(ctx.home, '.config', 'Code', 'User', 'mcp.json');
    mkdirSync(join(file, '..'), { recursive: true });
    const jsonc = '{\n  // my servers\n  "servers": {}\n}\n';
    writeFileSync(file, jsonc);
    const result = vscode?.configure(ctx);
    expect(result?.status).toBe('manual');
    expect(result?.detail).toContain('"calmcp"');
    expect(readFileSync(file, 'utf8')).toBe(jsonc);
  });

  it('appends a Codex table without the CLI, and only once', () => {
    const ctx = fakeHome();
    const file = join(ctx.home, '.codex', 'config.toml');
    mkdirSync(join(file, '..'), { recursive: true });
    writeFileSync(file, 'model = "x"\n');
    expect(codex?.configure(ctx).status).toBe('added');
    expect(codex?.configure(ctx).status).toBe('present');
    expect(readFileSync(file, 'utf8')).toBe(
      'model = "x"\n\n[mcp_servers.calmcp]\ncommand = "npx"\nargs = ["-y", "@consetto/calmcp"]\n',
    );
  });
});

describe('runSetup', () => {
  let agent: MockAgent;
  beforeEach(() => {
    agent = new MockAgent();
    agent.disableNetConnect();
    setGlobalDispatcher(agent);
  });
  afterEach(async () => {
    await agent.close();
  });

  const io = (): Io & { lines: string[] } => {
    const lines: string[] = [];
    return { lines, print: (line = '') => lines.push(line) };
  };

  it('refuses an unknown client before any request or write', async () => {
    const ctx = fakeHome();
    const out = io();
    expect(await runSetup({ key: join(dir, 'key.json'), clients: ['emacs'] }, out, ctx)).toBe(2);
    expect(existsSync(keyIn(ctx))).toBe(false);
  });

  it('saves nothing when the key gets no token', async () => {
    const ctx = fakeHome();
    const file = join(dir, 'key.json');
    writeFileSync(file, keyText());
    agent
      .get('https://acme.authentication.eu10.hana.ondemand.com')
      .intercept({ path: '/oauth/token', method: 'POST' })
      .reply(401, { error: 'unauthorized' });
    const out = io();
    expect(await runSetup({ key: file, clients: ['cursor'] }, out, ctx)).toBe(1);
    expect(existsSync(keyIn(ctx))).toBe(false);
    expect(existsSync(join(ctx.home, '.cursor', 'mcp.json'))).toBe(false);
    expect(out.lines.join('\n')).not.toContain(SECRET);
  });

  it('checks, saves the key and adds calmcp to the chosen client', async () => {
    const ctx = fakeHome();
    const file = join(dir, 'key.json');
    writeFileSync(file, keyText());
    agent
      .get('https://acme.authentication.eu10.hana.ondemand.com')
      .intercept({ path: '/oauth/token', method: 'POST' })
      .reply(200, { access_token: token(['calm-api.projects.read']), expires_in: 3600 });
    agent
      .get('https://acme.eu10.alm.cloud.sap')
      .intercept({ path: '/api/calm-projects/v1/projects', method: 'GET' })
      .reply(200, [{ id: 'p1' }, { id: 'p2' }]);
    const out = io();
    expect(await runSetup({ key: file, clients: ['cursor'] }, out, ctx)).toBe(0);
    expect(readServiceKey(keyIn(ctx)).tenant).toBe('acme');
    expect(cursor?.configured(ctx)).toBe(true);
    const text = out.lines.join('\n');
    expect(text).toContain('2 project(s)');
    expect(text).not.toContain(SECRET);
  });

  it('offers a downloaded key and the clients it finds when the terminal can answer', async () => {
    const ctx = fakeHome();
    mkdirSync(join(ctx.home, 'Downloads'));
    const file = join(ctx.home, 'Downloads', 'key.json');
    writeFileSync(file, keyText());
    agent
      .get('https://acme.authentication.eu10.hana.ondemand.com')
      .intercept({ path: '/oauth/token', method: 'POST' })
      .reply(200, { access_token: token(['calm-api.projects.read']), expires_in: 3600 });
    agent
      .get('https://acme.eu10.alm.cloud.sap')
      .intercept({ path: '/api/calm-projects/v1/projects', method: 'GET' })
      .reply(200, []);
    const answers = ['', ''];
    const questions: string[] = [];
    const out = io();
    out.ask = async (question) => {
      questions.push(question);
      return answers.shift() ?? '';
    };
    expect(await runSetup({}, out, ctx)).toBe(0);
    expect(out.lines).toContain(`  1) ${file}`);
    expect(out.lines).toContain('  1) Cursor');
    expect(questions).toHaveLength(2);
    expect(readServiceKey(keyIn(ctx)).tenant).toBe('acme');
    expect(cursor?.configured(ctx)).toBe(true);
  });

  it('doctor names the failing step', async () => {
    const ctx = fakeHome();
    saveKey(keyIn(ctx), parseServiceKey(keyText(), 'key'));
    agent
      .get('https://acme.authentication.eu10.hana.ondemand.com')
      .intercept({ path: '/oauth/token', method: 'POST' })
      .reply(200, { access_token: token([]), expires_in: 3600 });
    agent
      .get('https://acme.eu10.alm.cloud.sap')
      .intercept({ path: '/api/calm-projects/v1/projects', method: 'GET' })
      .reply(403, {});
    const out = io();
    expect(await runDoctor(out, ctx, '22.19.0')).toBe(1);
    const text = out.lines.join('\n');
    expect(text).toContain('✓ Node.js 22.19.0');
    expect(text).toContain('connection from saved service key');
    expect(text).toMatch(/✗ reading the project list/);
    expect(text).toContain('Cursor: no calmcp entry');
  });

  it('doctor fails on a Node.js that cannot load calmcp', async () => {
    const out = io();
    expect(await runDoctor(out, fakeHome(), '22.14.0')).toBe(1);
    expect(out.lines.join('\n')).toContain(
      '✗ calmcp needs Node.js 22.19.0 or later; this is Node.js 22.14.0',
    );
  });
});
