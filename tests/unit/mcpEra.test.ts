// What calmcp answers on the wire about the MCP protocol revision, frozen so an SDK bump cannot
// change it unnoticed.
//
// calmcp is on the TypeScript SDK v1, which speaks protocol revisions up to 2025-11-25. The
// 2026-07-28 revision removes `initialize`; a client that speaks both revisions sends a modern
// request first and falls back to `initialize` when the server answers HTTP 400 with JSON-RPC
// `-32000`. These tests pin that answer and the header handling the hosts calmcp serves rely on
// (Copilot Studio sends `Content-Type` with a charset). When calmcp moves to the SDK v2, these
// tests are where the dual-era behaviour gets written down. See docs/ROADMAP.md, "Watch".

import pino from 'pino';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { Config } from '../../src/config.js';
import { buildMcpServer, createClients } from '../../src/server.js';
import { createHttpApp } from '../../src/transport/http.js';

const logger = pino({ level: 'silent' });
const KEY = 'era-contract-key';

const config = Config.fromEnv({ CALM_SANDBOX: 'true', CALM_API_KEY: 'x' } as NodeJS.ProcessEnv);
const clients = createClients(config, logger);
const app = createHttpApp({
  buildServer: () => buildMcpServer(clients, logger),
  corsOrigins: ['http://localhost:6274'],
  rateLimitPerMinute: 1000,
  logger,
  auth: { apiKeys: [{ key: KEY, scopes: ['Viewer'] }] },
});

const ACCEPT = 'application/json, text/event-stream';

/** POST /mcp with the API key and the Accept header every Streamable HTTP client sends. */
function post(body: unknown, headers: Record<string, string> = {}) {
  const req = request(app).post('/mcp').set('Authorization', `Bearer ${KEY}`).set('Accept', ACCEPT);
  for (const [name, value] of Object.entries(headers)) req.set(name, value);
  return req.send(body as object);
}

/** The JSON-RPC message of a response, whether sent as JSON or as one SSE event. */
function message(res: request.Response): {
  result?: Record<string, unknown>;
  error?: { code: number; message: string };
} {
  if (String(res.headers['content-type']).includes('text/event-stream')) {
    const data = res.text
      .split('\n')
      .find((line) => line.startsWith('data: '))
      ?.slice('data: '.length);
    return JSON.parse(data ?? 'null');
  }
  return res.body;
}

function initialize(protocolVersion: string) {
  return {
    jsonrpc: '2.0',
    id: 1,
    method: 'initialize',
    params: { protocolVersion, capabilities: {}, clientInfo: { name: 'era-test', version: '1' } },
  };
}

describe('MCP protocol era contract', () => {
  it('answers a 2026-07-28 request with 400 and -32000, the signal to fall back to initialize', async () => {
    const res = await post(
      { jsonrpc: '2.0', id: 1, method: 'server/discover', params: {} },
      { 'MCP-Protocol-Version': '2026-07-28' },
    );
    expect(res.status).toBe(400);
    const { error } = message(res);
    expect(error?.code).toBe(-32000);
    expect(error?.message).toMatch(/protocol version/i);
    // Not one of the codes the 2026-07-28 revision defines, which would mean "modern server".
    expect([-32020, -32021, -32022]).not.toContain(error?.code);
  });

  it('accepts a request without a protocol version header', async () => {
    const res = await post({ jsonrpc: '2.0', id: 1, method: 'tools/list' });
    expect(res.status).toBe(200);
    expect(message(res).result).toHaveProperty('tools');
  });

  it('answers initialize proposing 2025-11-25 with 2025-11-25', async () => {
    const res = await post(initialize('2025-11-25'));
    expect(res.status).toBe(200);
    expect(message(res).result?.protocolVersion).toBe('2025-11-25');
  });

  it('counters initialize proposing 2026-07-28 with 2025-11-25', async () => {
    const res = await post(initialize('2026-07-28'));
    expect(res.status).toBe(200);
    expect(message(res).result?.protocolVersion).toBe('2025-11-25');
  });

  it('accepts Content-Type with a charset, as Copilot Studio sends it', async () => {
    const res = await post(JSON.stringify(initialize('2025-06-18')), {
      'Content-Type': 'application/json; charset=utf-8',
    });
    expect(res.status).toBe(200);
    expect(message(res).result?.protocolVersion).toBe('2025-06-18');
  });

  it('refuses an Accept header without text/event-stream with 406 and -32000', async () => {
    const res = await request(app)
      .post('/mcp')
      .set('Authorization', `Bearer ${KEY}`)
      .set('Accept', 'application/json')
      .send(initialize('2025-11-25'));
    expect(res.status).toBe(406);
    expect(message(res).error?.code).toBe(-32000);
  });

  it('answers GET and DELETE on /mcp with 405 and -32000 (stateless, no SSE stream)', async () => {
    for (const method of ['get', 'delete'] as const) {
      const res = await request(app)[method]('/mcp').set('Authorization', `Bearer ${KEY}`);
      expect(res.status).toBe(405);
      expect(res.body.error?.code).toBe(-32000);
    }
  });

  it('lets a browser send the protocol version header after its preflight', async () => {
    const res = await request(app)
      .options('/mcp')
      .set('Origin', 'http://localhost:6274')
      .set('Access-Control-Request-Method', 'POST')
      .set('Access-Control-Request-Headers', 'authorization,content-type,mcp-protocol-version');
    expect(res.status).toBe(204);
    const allowed = String(res.headers['access-control-allow-headers']).toLowerCase().split(',');
    expect(allowed).toContain('mcp-protocol-version');
  });
});
