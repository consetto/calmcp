// `src/client` is published as the package `@consetto/calm-client`. It is compiled twice, into
// calmcp and into the package, so it must stand on its own: these tests fail when a file in it
// reaches into the rest of calmcp, uses a dependency the package does not declare, or when the
// package declares a range for a dependency that leaves out the version calmcp tests it with.

import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const ROOT = join(import.meta.dirname, '..', '..');
const CLIENT = join(ROOT, 'src', 'client');

interface PackageJson {
  version: string;
  exports: Record<string, { types: string; default: string }>;
  dependencies?: Record<string, string>;
  devDependencies?: Record<string, string>;
  peerDependencies?: Record<string, string>;
  peerDependenciesMeta?: Record<string, { optional?: boolean }>;
}

const readJson = (path: string) => JSON.parse(readFileSync(path, 'utf8')) as PackageJson;
const pkg = readJson(join(ROOT, 'packages', 'calm-client', 'package.json'));
const app = readJson(join(ROOT, 'package.json'));

/** The versions `npm ci` installs: the ones every test of calmcp runs with. */
const lock = JSON.parse(readFileSync(join(ROOT, 'package-lock.json'), 'utf8')) as {
  packages: Record<string, { version?: string }>;
};
const installedVersion = (name: string) => lock.packages[`node_modules/${name}`]?.version;

/**
 * Whether a version lies in a caret range, as npm reads it: `^1.2.3` takes 1.x from 1.2.3 on,
 * `^0.2.3` takes 0.2.x from 0.2.3 on, `^0.0.3` takes 0.0.3 only. Anything it cannot judge, another
 * kind of range or a pre-release, is not in the range: the check must not pass by not understanding.
 */
function inCaretRange(version: string | undefined, range: string): boolean {
  const wanted = /^\^(\d+)\.(\d+)\.(\d+)$/.exec(range)?.slice(1).map(Number);
  const actual = /^(\d+)\.(\d+)\.(\d+)$/
    .exec(version ?? '')
    ?.slice(1)
    .map(Number);
  if (!wanted || !actual) return false;
  // The leftmost part of the range that is not zero must stay; what follows it may only grow.
  const firstNonZero = wanted.findIndex((part) => part !== 0);
  const lead = firstNonZero < 0 ? 2 : firstNonZero;
  for (let i = 0; i <= lead; i++) if (actual[i] !== wanted[i]) return false;
  for (let i = lead + 1; i < 3; i++) {
    if (actual[i] !== wanted[i]) return (actual[i] as number) > (wanted[i] as number);
  }
  return true;
}

const files = readdirSync(CLIENT).filter((name) => name.endsWith('.ts'));

function importsOf(file: string): string[] {
  const source = readFileSync(join(CLIENT, file), 'utf8');
  const pattern = /(?:\bfrom\s+|\bimport\s*\(\s*|\bimport\s+)['"]([^'"]+)['"]/g;
  return [...source.matchAll(pattern)].map((match) => match[1] as string);
}

/** `@scope/name/sub` and `name/sub` to the package name. */
const packageName = (specifier: string) =>
  specifier.startsWith('@') ? specifier.split('/').slice(0, 2).join('/') : specifier.split('/')[0];

describe('the Cloud ALM client as a package', () => {
  it('has no folders, so the file list below is the whole client', () => {
    const entries = readdirSync(CLIENT, { withFileTypes: true });
    expect(entries.filter((entry) => entry.isDirectory()).map((entry) => entry.name)).toEqual([]);
    expect(files.length).toBeGreaterThan(8);
  });

  it('imports its own files only, never the rest of calmcp', () => {
    const outside = files.flatMap((file) =>
      importsOf(file)
        .filter((specifier) => specifier.startsWith('.'))
        .filter((specifier) => !/^\.\/[A-Za-z]+\.js$/.test(specifier))
        .map((specifier) => `${file} imports ${specifier}`),
    );
    expect(outside).toEqual([]);
  });

  it('uses only the dependencies the package declares', () => {
    const declared = new Set([
      ...Object.keys(pkg.dependencies ?? {}),
      ...Object.keys(pkg.peerDependencies ?? {}),
    ]);
    const undeclared = files.flatMap((file) =>
      importsOf(file)
        .filter((specifier) => !specifier.startsWith('.') && !specifier.startsWith('node:'))
        .filter((specifier) => !declared.has(packageName(specifier) as string))
        .map((specifier) => `${file} imports ${specifier}`),
    );
    expect(undeclared).toEqual([]);
  });

  it('keeps the SAP Cloud SDK out of the main entry point', () => {
    // Only a host on SAP BTP installs it. Everything the main entry point reaches must load
    // without it, so it may be imported by the Destination entry point alone.
    const users = files.filter((file) =>
      importsOf(file).some((specifier) => specifier.startsWith('@sap-cloud-sdk/')),
    );
    expect(users).toEqual(['destination.ts']);
    expect(pkg.peerDependenciesMeta?.['@sap-cloud-sdk/connectivity']?.optional).toBe(true);

    const reached = new Set<string>();
    const visit = (file: string) => {
      if (reached.has(file)) return;
      reached.add(file);
      for (const specifier of importsOf(file)) {
        if (specifier.startsWith('./')) visit(specifier.slice(2).replace(/\.js$/, '.ts'));
      }
    };
    visit('index.ts');
    expect(reached.has('destination.ts')).toBe(false);
    // Every other file is reachable: nothing in the folder is dead weight in the package.
    expect([...reached, 'destination.ts'].sort()).toEqual([...files].sort());
  });

  // The ranges need not be equal: an update of calmcp's dependency within the client's range
  // changes nothing for the package. They part ways when calmcp moves to a version the client's
  // range does not take, such as the next major; then the client has to follow, or be released.
  it('declares ranges that take the versions calmcp runs and tests with', () => {
    const declared = { ...pkg.dependencies, ...pkg.peerDependencies };
    expect(Object.keys(declared)).not.toHaveLength(0);
    for (const [name, range] of Object.entries(declared)) {
      expect(app.dependencies?.[name], `${name} is a dependency of calmcp`).toBeDefined();
      const installed = installedVersion(name);
      expect(
        inCaretRange(installed, range),
        `${name}: calmcp tests with ${installed}, the client declares ${range}`,
      ).toBe(true);
    }
  });

  it('judges a caret range as npm does, and refuses what it cannot judge', () => {
    const cases: [version: string | undefined, range: string, expected: boolean][] = [
      ['8.13.1', '^8.13.1', true],
      ['8.14.0', '^8.13.1', true],
      ['8.13.2', '^8.13.1', true],
      ['8.13.0', '^8.13.1', false],
      ['8.12.9', '^8.13.1', false],
      ['9.0.0', '^8.13.1', false],
      ['7.99.0', '^8.13.1', false],
      ['0.2.5', '^0.2.3', true],
      ['0.3.0', '^0.2.3', false],
      ['0.2.2', '^0.2.3', false],
      ['0.0.3', '^0.0.3', true],
      ['0.0.4', '^0.0.3', false],
      ['8.14.0-beta.1', '^8.13.1', false],
      ['8.14.0', '>=8.13.1', false],
      ['8.14.0', '~8.14.0', false],
      ['8.14.0', '8.14.0', false],
      [undefined, '^8.13.1', false],
    ];
    for (const [version, range, expected] of cases) {
      expect(inCaretRange(version, range), `${version} in ${range}`).toBe(expected);
    }
  });

  it('exports entry points that exist in the source', () => {
    expect(Object.keys(pkg.exports)).toEqual(['.', './destination']);
    for (const target of Object.values(pkg.exports)) {
      const source = target.default.replace(/^\.\/dist\//, '').replace(/\.js$/, '.ts');
      expect(files, target.default).toContain(source);
      expect(target.types).toBe(target.default.replace(/\.js$/, '.d.ts'));
    }
    expect(pkg.version).toMatch(/^\d+\.\d+\.\d+$/);
  });
});
