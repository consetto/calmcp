// The MCP clients `calmcp setup` can add calmcp to, and how `calmcp doctor` sees whether they have.
//
// Every entry is the same: `npx -y @consetto/calmcp`, with no settings. The connection comes from the key
// setup saved, so no client configuration holds a secret. A client's own entry named calmcp is
// never replaced, and a file setup cannot parse (VS Code and Cursor accept comments) is never
// rewritten: the user gets the entry to add by hand instead.

import { spawnSync } from 'node:child_process';
import {
  chmodSync,
  existsSync,
  mkdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';

/** The command every client runs. */
export const ENTRY = { command: 'npx', args: ['-y', '@consetto/calmcp'] } as const;

/** Where to look; injectable so tests run against a temporary home. */
export interface ClientEnvironment {
  home: string;
  platform: NodeJS.Platform;
  env: NodeJS.ProcessEnv;
  /** Run a client's CLI; returns undefined when the program is not installed. */
  run(command: string, args: readonly string[]): { status: number; output: string } | undefined;
}

/** What setup did for one client. */
export interface ConfigureResult {
  status: 'added' | 'present' | 'manual';
  detail: string;
}

/** One MCP client. */
export interface McpClient {
  id: string;
  name: string;
  /** Whether the client is installed (its CLI or its configuration directory exists). */
  detect(ctx: ClientEnvironment): boolean;
  /** Whether its configuration has an entry named calmcp; undefined when it cannot tell. */
  configured(ctx: ClientEnvironment): boolean | undefined;
  configure(ctx: ClientEnvironment): ConfigureResult;
  /** What to do after setup so the client starts calmcp. */
  restart: string;
}

/** The real environment. */
export function systemEnvironment(): ClientEnvironment {
  return {
    home: homedir(),
    platform: process.platform,
    env: process.env,
    run(command, args) {
      // Fixed arguments only; a shell is needed on Windows to find `.cmd` shims.
      const result = spawnSync(command, args, {
        encoding: 'utf8',
        shell: process.platform === 'win32',
        timeout: 60_000,
      });
      if (result.error) return undefined;
      return { status: result.status ?? 1, output: `${result.stdout ?? ''}${result.stderr ?? ''}` };
    },
  };
}

/** The platform's application data directory (`~/Library/Application Support`, `%APPDATA%`, `~/.config`). */
function appData(ctx: ClientEnvironment): string {
  if (ctx.platform === 'darwin') return join(ctx.home, 'Library', 'Application Support');
  if (ctx.platform === 'win32') return ctx.env.APPDATA ?? join(ctx.home, 'AppData', 'Roaming');
  return ctx.env.XDG_CONFIG_HOME ?? join(ctx.home, '.config');
}

/** A client configured through a JSON file with a map of servers. */
function jsonClient(options: {
  id: string;
  name: string;
  file: (ctx: ClientEnvironment) => string;
  /** The directory whose existence shows the client is installed. */
  installDir: (ctx: ClientEnvironment) => string;
  key: 'mcpServers' | 'servers';
  entry: Record<string, unknown>;
  restart: string;
}): McpClient {
  const read = (path: string): Record<string, unknown> | undefined => {
    if (!existsSync(path)) return {};
    try {
      const text = readFileSync(path, 'utf8');
      const parsed: unknown = text.trim() === '' ? {} : JSON.parse(text);
      return parsed !== null && typeof parsed === 'object' && !Array.isArray(parsed)
        ? (parsed as Record<string, unknown>)
        : undefined;
    } catch {
      return undefined;
    }
  };
  const servers = (config: Record<string, unknown>) => {
    const map = config[options.key];
    return map !== null && typeof map === 'object' && !Array.isArray(map)
      ? (map as Record<string, unknown>)
      : undefined;
  };
  const snippet = JSON.stringify({ [options.key]: { calmcp: options.entry } }, null, 2);
  return {
    id: options.id,
    name: options.name,
    restart: options.restart,
    detect: (ctx) => existsSync(options.installDir(ctx)),
    configured(ctx) {
      const config = read(options.file(ctx));
      return config === undefined ? undefined : servers(config)?.calmcp !== undefined;
    },
    configure(ctx) {
      const path = options.file(ctx);
      const config = read(path);
      if (
        config === undefined ||
        (config[options.key] !== undefined && servers(config) === undefined)
      ) {
        return {
          status: 'manual',
          detail: `${path} is not plain JSON; add this yourself:\n${snippet}`,
        };
      }
      const map = servers(config) ?? {};
      if (map.calmcp !== undefined) {
        return {
          status: 'present',
          detail: `${path} already has an entry named calmcp; left as it is`,
        };
      }
      map.calmcp = options.entry;
      config[options.key] = map;
      mkdirSync(dirname(path), { recursive: true });
      // A client's file can hold the secrets of its other servers (`env`, headers), so the copy
      // keeps the mode the file had, or is the user's alone when it is new. A file reached through
      // a symbolic link (dotfiles) is replaced where it lives, not the link.
      const target = existsSync(path) ? realpathSync(path) : path;
      const mode = existsSync(target) ? statSync(target).mode & 0o777 : 0o600;
      // Written next to the file and renamed over it, so a crash never leaves half a file.
      const temporary = `${target}.calmcp-${process.pid}`;
      writeFileSync(temporary, `${JSON.stringify(config, null, 2)}\n`, { mode });
      // The mode given at creation is cut by the umask; set it again so it is exact.
      chmodSync(temporary, mode);
      renameSync(temporary, target);
      return { status: 'added', detail: path };
    },
  };
}

const claudeCode: McpClient = {
  id: 'claude-code',
  name: 'Claude Code',
  restart: 'Start a new Claude Code session.',
  detect: (ctx) => ctx.run('claude', ['--version'])?.status === 0,
  configured(ctx) {
    const path = join(ctx.home, '.claude.json');
    if (!existsSync(path)) return false;
    try {
      const config = JSON.parse(readFileSync(path, 'utf8')) as {
        mcpServers?: Record<string, unknown>;
      };
      return config.mcpServers?.calmcp !== undefined;
    } catch {
      return undefined;
    }
  },
  configure(ctx) {
    if (claudeCode.configured(ctx) === true) {
      return {
        status: 'present',
        detail: 'Claude Code already has a user-scope server named calmcp; left as it is',
      };
    }
    const args = ['mcp', 'add', '--scope', 'user', 'calmcp', '--', ENTRY.command, ...ENTRY.args];
    const result = ctx.run('claude', args);
    if (result?.status === 0)
      return { status: 'added', detail: 'claude mcp add --scope user calmcp' };
    return {
      status: 'manual',
      detail: `claude mcp add failed${result ? `: ${result.output.trim()}` : ''}; run: claude ${args.join(' ')}`,
    };
  },
};

const codexHome = (ctx: ClientEnvironment) => ctx.env.CODEX_HOME ?? join(ctx.home, '.codex');
const codexToml = `[mcp_servers.calmcp]\ncommand = "npx"\nargs = ["-y", "@consetto/calmcp"]\n`;

const codex: McpClient = {
  id: 'codex',
  name: 'Codex',
  restart: 'Start a new Codex session.',
  detect: (ctx) => existsSync(codexHome(ctx)) || ctx.run('codex', ['--version'])?.status === 0,
  configured(ctx) {
    const path = join(codexHome(ctx), 'config.toml');
    if (!existsSync(path)) return false;
    return /^\s*\[mcp_servers\.(calmcp|"calmcp")\]/m.test(readFileSync(path, 'utf8'));
  },
  configure(ctx) {
    if (codex.configured(ctx)) {
      return {
        status: 'present',
        detail: 'Codex already has an MCP server named calmcp; left as it is',
      };
    }
    const result = ctx.run('codex', ['mcp', 'add', 'calmcp', '--', ENTRY.command, ...ENTRY.args]);
    if (result?.status === 0) return { status: 'added', detail: 'codex mcp add calmcp' };
    // Without the CLI, append the table; a TOML file is never rewritten, only extended.
    const path = join(codexHome(ctx), 'config.toml');
    mkdirSync(dirname(path), { recursive: true });
    const before = existsSync(path) ? readFileSync(path, 'utf8') : '';
    const separator =
      before === '' || before.endsWith('\n\n') ? '' : before.endsWith('\n') ? '\n' : '\n\n';
    writeFileSync(path, `${before}${separator}${codexToml}`);
    return { status: 'added', detail: path };
  },
};

/** The clients setup knows, in the order it offers them. */
export const CLIENTS: readonly McpClient[] = [
  claudeCode,
  codex,
  jsonClient({
    id: 'cursor',
    name: 'Cursor',
    file: (ctx) => join(ctx.home, '.cursor', 'mcp.json'),
    installDir: (ctx) => join(ctx.home, '.cursor'),
    key: 'mcpServers',
    entry: { command: ENTRY.command, args: [...ENTRY.args] },
    restart: 'Restart Cursor, or switch calmcp on under Settings, MCP.',
  }),
  jsonClient({
    id: 'claude-desktop',
    name: 'Claude Desktop',
    file: (ctx) => join(appData(ctx), 'Claude', 'claude_desktop_config.json'),
    installDir: (ctx) => join(appData(ctx), 'Claude'),
    key: 'mcpServers',
    entry: { command: ENTRY.command, args: [...ENTRY.args] },
    restart:
      'Quit Claude Desktop completely (also from the menu bar or tray) and open it again. If the ' +
      'calmcp extension (.mcpb) is installed too, keep only one of the two.',
  }),
  jsonClient({
    id: 'vscode',
    name: 'VS Code',
    file: (ctx) => join(appData(ctx), 'Code', 'User', 'mcp.json'),
    installDir: (ctx) => join(appData(ctx), 'Code', 'User'),
    key: 'servers',
    entry: { type: 'stdio', command: ENTRY.command, args: [...ENTRY.args] },
    restart:
      'Reload VS Code, then start calmcp from the MCP servers list or the Copilot chat tools.',
  }),
];
