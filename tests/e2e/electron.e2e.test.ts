// End-to-end test of the built server under the Node.js of an Electron app, the way Claude Desktop
// starts an extension (#113). Requires a prior `npm run build`.

import { spawnSync } from 'node:child_process';
import { resolve } from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { describe, expect, it } from 'vitest';

const SERVER = resolve('dist/index.js');
const FAKE_ELECTRON = resolve('tests/e2e/fixtures/fake-electron.mjs');
const ENV = { PATH: process.env.PATH ?? '', CALM_SANDBOX: 'true', CALM_API_KEY: 'dummy' };

describe('under Electron', () => {
  it('starts and lists the read tools', async () => {
    const transport = new StdioClientTransport({
      command: process.execPath,
      args: ['--import', FAKE_ELECTRON, SERVER],
      env: ENV,
    });
    const client = new Client({ name: 'calmcp-e2e', version: '1.0.0' });
    await client.connect(transport);
    try {
      const names = (await client.listTools()).tools.map((tool) => tool.name).sort();
      expect(names).toEqual(['calm_analytics', 'calm_get', 'calm_list', 'calm_resources']);
    } finally {
      await client.close();
    }
  });

  it('reads the arguments after the script as options', () => {
    const run = spawnSync(
      process.execPath,
      ['--import', FAKE_ELECTRON, SERVER, '--dotenv', 'missing.env'],
      { env: ENV, encoding: 'utf8' },
    );
    expect(run.status).toBe(1);
    expect(run.stderr).toContain("--dotenv: cannot read 'missing.env' (ENOENT)");
  });
});
