#!/usr/bin/env node
// Write server.json, calmcp's entry in the official MCP Registry, for a released bundle.
//
// The registry lists calmcp as the Claude Desktop bundle attached to the GitHub release. The entry
// names the bundle's download URL and its SHA-256, which clients check before installing, so it
// can only be written once the bundle of that version exists. The release workflow runs this script
// on the downloaded asset and publishes the result; nothing keeps a copy in the repository.
//
// The version comes from package.json in the current directory, so the workflow can run this
// script from its own commit against the checkout of an older tag.
//
// Usage: node scripts/registry-entry.mjs <calmcp-x.y.z.mcpb> [out=server.json]

import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { basename } from 'node:path';

const [bundle, out = 'server.json'] = process.argv.slice(2);
if (!bundle) {
  console.error('usage: node scripts/registry-entry.mjs <calmcp-x.y.z.mcpb> [out]');
  process.exit(2);
}

const { name: pkgName, version, mcpName } = JSON.parse(readFileSync('package.json', 'utf8'));
const name = 'io.github.consetto/calmcp';
const expected = `calmcp-${version}.mcpb`;
if (basename(bundle) !== expected) {
  console.error(`bundle ${basename(bundle)} does not match package.json version (${expected})`);
  process.exit(1);
}

// The registry refuses a description over 100 characters.
const description = 'SAP Cloud ALM MCP server: tasks, defects, features, tests, analytics. Read-only by default.';
if (description.length > 100) throw new Error(`description is ${description.length} characters`);

// The npm package named in package.json (`@consetto/calmcp`), from the version whose package.json
// names this entry in `mcpName` (the registry checks it on npm). Earlier versions are listed with
// the bundle only. v1.3.0 carried the name `calmcp`, which npm refused; it has no release.
const npm = [];
if (mcpName !== undefined) {
  if (mcpName !== name) throw new Error(`package.json mcpName is ${mcpName}, expected ${name}`);
  const variable = (envName, description, extra = {}) => ({ name: envName, description, ...extra });
  npm.push({
    registryType: 'npm',
    registryBaseUrl: 'https://registry.npmjs.org',
    identifier: pkgName,
    version,
    runtimeHint: 'npx',
    transport: { type: 'stdio' },
    // None is required: without them calmcp uses the key `npx -y @consetto/calmcp setup` saved.
    environmentVariables: [
      variable('CALM_SERVICE_KEY', 'Path of the SAP Cloud ALM API service key file; empty after `npx -y @consetto/calmcp setup`', {
        format: 'filepath',
      }),
      variable('CALM_TENANT', 'Cloud ALM tenant subdomain, instead of a service key file'),
      variable('CALM_REGION', 'Cloud ALM region, e.g. eu10'),
      variable('CALM_CLIENT_ID', 'Client id of the SAP Cloud ALM API service key'),
      variable('CALM_CLIENT_SECRET', 'Client secret of the SAP Cloud ALM API service key', { isSecret: true }),
      variable('CALM_WRITE_ENABLED', 'true lets the assistant create objects and links (never changes or deletes)', {
        format: 'boolean',
        default: 'false',
      }),
      variable('CALM_UPDATE_ENABLED', 'true lets the assistant change fields of features and tasks, and tags of tasks', {
        format: 'boolean',
        default: 'false',
      }),
    ],
  });
}

const entry = {
  $schema: 'https://static.modelcontextprotocol.io/schemas/2025-12-11/server.schema.json',
  name,
  title: 'calmcp: SAP Cloud ALM',
  description,
  version,
  websiteUrl: 'https://www.consetto.com/en/calm-mcp/',
  repository: { url: 'https://github.com/consetto/calmcp', source: 'github' },
  packages: [
    ...npm,
    {
      registryType: 'mcpb',
      identifier: `https://github.com/consetto/calmcp/releases/download/v${version}/${expected}`,
      version,
      fileSha256: createHash('sha256').update(readFileSync(bundle)).digest('hex'),
      transport: { type: 'stdio' },
    },
  ],
};

writeFileSync(out, `${JSON.stringify(entry, null, 2)}\n`);
console.log(`${out}: ${name} ${version}, ${entry.packages.map((p) => p.registryType).join(' and ')}`);
