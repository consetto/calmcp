#!/usr/bin/env node
// Smoke-test the npm package `@consetto/calmcp`: pack it (prepack builds dist/ from scratch, so no file of
// a deleted source survives), check what the tarball holds, install it into an empty directory
// outside the repo with production dependencies only, and start its `calmcp` binary the way
// `npx -y @consetto/calmcp` does. It must answer `tools/list` with the four read tools. Catches a file
// missing from `files`, a runtime dependency declared as a dev dependency, a lost shebang and a
// broken entry point before a release reaches npm.
//
// Usage: npm run test:npm

import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';

const EXPECTED_TOOLS = ['calm_analytics', 'calm_get', 'calm_list', 'calm_resources'];

const root = join(import.meta.dirname, '..');
const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
const run = (cmd, args, opts = {}) =>
  execFileSync(cmd, args, { cwd: root, shell: process.platform === 'win32', ...opts });

const dir = mkdtempSync(join(tmpdir(), 'calmcp-npm-smoke-'));
try {
  const [packed] = JSON.parse(
    run('npm', ['pack', '--json', '--pack-destination', dir], {
      stdio: ['ignore', 'pipe', 'inherit'],
    }).toString(),
  );
  const files = packed.files.map((file) => file.path);
  const unexpected = files.filter(
    (path) => !/^dist\/.+\.(js|d\.ts)$/.test(path) && !['package.json', 'README.md', 'LICENSE'].includes(path),
  );
  if (unexpected.length > 0) throw new Error(`unexpected files in the package: ${unexpected.join(', ')}`);
  for (const required of ['dist/index.js', 'README.md', 'LICENSE']) {
    if (!files.includes(required)) throw new Error(`${required} is missing from the package`);
  }
  const head = readFileSync(join(root, 'dist', 'index.js'), 'utf8').split('\n', 1)[0];
  if (head !== '#!/usr/bin/env node') throw new Error('dist/index.js lost its shebang');

  writeFileSync(join(dir, 'package.json'), JSON.stringify({ name: 'calmcp-npm-smoke', private: true }));
  run(
    'npm',
    ['install', '--omit=dev', '--ignore-scripts', '--no-audit', '--no-fund', join(dir, packed.filename)],
    { cwd: dir, stdio: 'inherit' },
  );

  const transport = new StdioClientTransport({
    command: join(dir, 'node_modules', '.bin', process.platform === 'win32' ? 'calmcp.cmd' : 'calmcp'),
    // Sandbox mode needs no tenant; no request reaches Cloud ALM during tools/list.
    env: { PATH: process.env.PATH ?? '', CALM_SANDBOX: 'true', CALM_API_KEY: 'smoke-test' },
    cwd: dir,
    stderr: 'inherit',
  });
  const client = new Client({ name: 'calmcp-npm-smoke', version: pkg.version });
  await client.connect(transport);
  const { tools } = await client.listTools();
  const server = client.getServerVersion();
  await client.close();

  const names = tools.map((tool) => tool.name).sort();
  if (JSON.stringify(names) !== JSON.stringify(EXPECTED_TOOLS)) {
    throw new Error(`unexpected tools: ${names.join(', ')}`);
  }
  if (server?.version !== pkg.version) {
    throw new Error(`server reports version ${server?.version}, package is ${pkg.version}`);
  }
  console.log(
    `✓ ${packed.filename}: ${files.length} files, ${packed.size} bytes; the installed binary ` +
      `starts and lists ${names.join(', ')}`,
  );
} finally {
  rmSync(dir, { recursive: true, force: true });
}
