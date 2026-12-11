import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { MIN_NODE_VERSION, nodeVersionProblem } from '../../src/nodeVersion.js';

describe('nodeVersionProblem', () => {
  // 20.18, 22.12 and 22.14 crash in undici's zstd interceptor; 22.15 to 22.18 are below what undici
  // declares; 23.0 to 23.7 lack zstd.
  it.each(['20.18.0', '21.7.3', '22.12.0', '22.14.0', '22.18.9', '23.7.0', 'v22.14.0'])(
    'refuses %s and names the minimum',
    (version) => {
      const problem = nodeVersionProblem(version);
      expect(problem).toContain(`needs Node.js ${MIN_NODE_VERSION} or later`);
      expect(problem).toContain(`this is Node.js ${version}`);
    },
  );

  it.each(['22.19.0', '22.22.1', '23.8.0', '24.0.0', '26.13.0'])('accepts %s', (version) => {
    expect(nodeVersionProblem(version)).toBeUndefined();
  });

  it('matches what package.json and the bundle manifest declare', () => {
    const pkg = JSON.parse(readFileSync('package.json', 'utf8'));
    const manifest = JSON.parse(readFileSync('mcpb-manifest.json', 'utf8'));
    expect(pkg.engines.node).toBe(`>=${MIN_NODE_VERSION}`);
    expect(manifest.compatibility.runtimes.node).toBe(`>=${MIN_NODE_VERSION}`);
  });
});

describe('the entry point', () => {
  const source = readFileSync('src/index.ts', 'utf8');

  it('loads nothing but the version check before checking', () => {
    const staticImports = [...source.matchAll(/^import\s.*?from\s+'([^']+)'/gms)].map((m) => m[1]);
    expect(staticImports).toEqual(['./nodeVersion.js']);
    expect(readFileSync('src/nodeVersion.ts', 'utf8')).not.toMatch(/^import\s/m);
  });

  it('stops on a problem and loads calmcp only after the check', () => {
    const check = source.indexOf('nodeVersionProblem(process.versions.node)');
    const exit = source.indexOf('process.exit(1)');
    const load = source.indexOf("await import('./main.js')");
    expect(check).toBeGreaterThan(-1);
    expect(exit).toBeGreaterThan(check);
    expect(load).toBeGreaterThan(exit);
  });
});
