#!/usr/bin/env node
// Build and pack the Cloud ALM client (packages/calm-client) from src/client.
//
// The client is one source with two outputs: calmcp compiles it into its own dist/, and this
// script compiles it alone into the package @consetto/calm-client and packs the tarball that other
// projects install.
//
// Usage: npm run build:client     compile and pack
//        npm run test:client      also install the tarball into an empty project and use it there
// Output: packages/calm-client/consetto-calm-client-<version>.tgz

import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const pkgDir = join(root, 'packages', 'calm-client');
const smoke = process.argv.includes('--smoke');

const run = (cmd, args, opts = {}) =>
  execFileSync(cmd, args, { stdio: 'inherit', cwd: root, shell: process.platform === 'win32', ...opts });

console.log('• Compiling src/client…');
rmSync(join(pkgDir, 'dist'), { recursive: true, force: true });
run('npx', ['tsc', '-p', join(pkgDir, 'tsconfig.json')]);

console.log('• Packing…');
for (const file of readdirSync(pkgDir)) {
  if (file.endsWith('.tgz')) rmSync(join(pkgDir, file));
}
run('npm', ['pack', '--silent'], { cwd: pkgDir });
const tarball = readdirSync(pkgDir).find((file) => file.endsWith('.tgz'));
if (!tarball) throw new Error('npm pack produced no tarball');
console.log(`✓ Built packages/calm-client/${tarball}`);

if (smoke) {
  // An empty project that knows nothing of this repository: what a consumer has. It catches a file
  // missing from the tarball, an import the package does not declare, and a broken entry point.
  console.log('• Installing the tarball into an empty project…');
  const dir = mkdtempSync(join(tmpdir(), 'calm-client-smoke-'));
  try {
    mkdirSync(dir, { recursive: true });
    writeFileSync(
      join(dir, 'package.json'),
      JSON.stringify({ name: 'calm-client-smoke', private: true, type: 'module' }),
    );
    run('npm', ['install', '--ignore-scripts', '--no-audit', '--no-fund', join(pkgDir, tarball)], {
      cwd: dir,
    });
    writeFileSync(join(dir, 'smoke.mjs'), readFileSync(join(root, 'scripts', 'smoke-client.mjs')));
    run('node', ['smoke.mjs'], { cwd: dir });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
