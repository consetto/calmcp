// `src/client` is published as the package `@consetto/calm-client`. It is compiled twice, into
// calmcp and into the package, so it must stand on its own: these tests fail when a file in it
// reaches into the rest of calmcp, uses a dependency the package does not declare, or when the
// package declares a dependency at another version than calmcp tests it with.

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

  it('declares its dependencies at the versions calmcp runs and tests with', () => {
    for (const [name, range] of Object.entries({
      ...pkg.dependencies,
      ...pkg.peerDependencies,
    })) {
      expect(app.dependencies?.[name], name).toBe(range);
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
