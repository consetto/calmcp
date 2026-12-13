// End-to-end test over the Streamable HTTP transport, in-process via supertest. Verifies the
// health endpoint and an MCP `tools/list` round-trip. No Cloud ALM network calls are made.

import { spawnSync } from 'node:child_process';
import { createServer } from 'node:net';
import { resolve } from 'node:path';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { Config } from '../../src/config.js';
import { createLogger } from '../../src/logging.js';
import { buildMcpServer, createClients } from '../../src/server.js';
import { createHttpApp } from '../../src/transport/http.js';

function makeApp() {
  const config = new Config({
    sandbox: true,
    apiKey: 'dummy',
    debug: false,
    timeoutSeconds: 30,
    tokenRefreshBufferSeconds: 5,
  });
  const logger = createLogger(false);
  const clients = createClients(config, logger);
  return createHttpApp({
    buildServer: () => buildMcpServer(clients, logger),
    corsOrigins: false,
    rateLimitPerMinute: 1000,
    logger,
  });
}

/** Extract the JSON payload from a Streamable HTTP SSE response body. */
function parseSse(body: string): unknown {
  const line = body.split('\n').find((l) => l.startsWith('data:'));
  return JSON.parse(line?.slice('data:'.length).trim() ?? 'null');
}

describe('http e2e', () => {
  it('serves the health check', async () => {
    const res = await request(makeApp()).get('/health');
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ status: 'ok' });
  });

  it('handles an MCP tools/list request', async () => {
    const res = await request(makeApp())
      .post('/mcp')
      .set('Content-Type', 'application/json')
      .set('Accept', 'application/json, text/event-stream')
      .send({ jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} });

    expect(res.status).toBe(200);
    const payload = parseSse(res.text) as { result: { tools: { name: string }[] } };
    const names = payload.result.tools.map((t) => t.name).sort();
    expect(names).toEqual(['calm_analytics', 'calm_get', 'calm_list', 'calm_resources']);
  });

  it('rejects GET /mcp in stateless mode', async () => {
    const res = await request(makeApp()).get('/mcp');
    expect(res.status).toBe(405);
  });
});

describe('HTTP transport startup (built server)', () => {
  it('exits with an error when the port cannot be bound', async () => {
    // Hold a port, then start the built server on it. It used to log "listening" and exit 0.
    const holder = createServer();
    await new Promise<void>((done) => holder.listen(0, '127.0.0.1', done));
    const { port } = holder.address() as { port: number };
    try {
      const run = spawnSync('node', [resolve('dist/index.js'), '--http', '--port', String(port)], {
        env: {
          PATH: process.env.PATH ?? '',
          CALM_SANDBOX: 'true',
          CALM_API_KEY: 'dummy',
          CALM_HTTP_ALLOW_UNAUTHENTICATED: 'true',
        },
        encoding: 'utf8',
        timeout: 15_000,
      });
      expect(run.status).toBe(1);
      expect(run.stderr).toContain('calmcp failed to start');
      expect(run.stderr).toContain('EADDRINUSE');
      expect(run.stderr).not.toContain('listening');
    } finally {
      holder.close();
    }
  });
});
