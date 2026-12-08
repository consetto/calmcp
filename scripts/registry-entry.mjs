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

const { version } = JSON.parse(readFileSync('package.json', 'utf8'));
const expected = `calmcp-${version}.mcpb`;
if (basename(bundle) !== expected) {
  console.error(`bundle ${basename(bundle)} does not match package.json version (${expected})`);
  process.exit(1);
}

// The registry refuses a description over 100 characters.
const description = 'SAP Cloud ALM MCP server: tasks, defects, features, tests, analytics. Read-only by default.';
if (description.length > 100) throw new Error(`description is ${description.length} characters`);

const entry = {
  $schema: 'https://static.modelcontextprotocol.io/schemas/2025-12-11/server.schema.json',
  name: 'io.github.consetto/calmcp',
  title: 'calmcp: SAP Cloud ALM',
  description,
  version,
  websiteUrl: 'https://github.com/consetto/calmcp#readme',
  repository: { url: 'https://github.com/consetto/calmcp', source: 'github' },
  packages: [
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
console.log(`${out}: ${entry.name} ${version}, sha256 ${entry.packages[0].fileSha256}`);
