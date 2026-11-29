// Uses the packed Cloud ALM client the way another project does. Copied into an empty project by
// scripts/build-client.mjs --smoke and run there, so every import below resolves from the
// installed tarball, never from this repository.
//
// It talks to a local HTTP server standing in for Cloud ALM; nothing leaves the machine.

import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import {
  ApiError,
  CalmClients,
  ClientCredentialsAuthProvider,
  ConfigError,
  ConnectionConfig,
  odataString,
  RequestBudget,
  SERVICE_PATHS,
} from '@consetto/calm-client';

const seen = [];
const server = createServer((req, res) => {
  seen.push(`${req.method} ${req.url} ${req.headers.authorization ?? ''}`);
  if (req.url === '/oauth/token') {
    res.setHeader('content-type', 'application/json');
    res.end(JSON.stringify({ access_token: 'smoke-token', expires_in: 3600 }));
  } else if (req.url.startsWith('/api/calm-features/v1/Features')) {
    res.setHeader('content-type', 'application/json');
    res.end(JSON.stringify({ value: [{ uuid: '1', title: "O'Brien" }] }));
  } else if (req.url.startsWith('/api/calm-tasks/v1/')) {
    res.statusCode = 403;
    res.end('Forbidden');
  } else {
    res.statusCode = 302;
    res.setHeader('location', 'https://elsewhere.example/login');
    res.end();
  }
});
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const origin = `http://127.0.0.1:${server.address().port}`;

try {
  // The settings of a host: its own object, with the URLs pointed at the local server.
  const settings = {
    sandbox: false,
    clientId: 'id',
    clientSecret: 'secret',
    apiBaseUrl: () => `${origin}/api`,
    tokenUrl: () => `${origin}/oauth/token`,
    timeoutMs: () => 5000,
    tokenBufferMs: () => 5000,
  };
  const clients = new CalmClients(new ClientCredentialsAuthProvider(settings), {
    timeoutMs: 5000,
    applicationName: 'smoke',
    rateLimiter: new RequestBudget({ requests: 5, windowMs: 1000 }),
  });

  const list = await clients.listOData('features', 'Features', {
    filter: `title eq ${odataString("O'Brien")}`,
    top: 1,
  });
  assert.equal(list.value.length, 1);
  assert.ok(seen.includes('POST /oauth/token Basic aWQ6c2VjcmV0'), 'token requested once');
  assert.ok(
    seen.some((line) => line.startsWith('GET /api/calm-features/v1/Features?$filter=') && line.endsWith('Bearer smoke-token')),
    'list sent with the token',
  );

  // A read-only client refuses to write before anything is sent.
  const before = seen.length;
  await assert.rejects(clients.create('tasks', 'tasks', {}), ConfigError);
  assert.equal(seen.length, before, 'nothing sent for a refused create');

  // A 403 names the missing scope and the host application.
  await assert.rejects(clients.getRest('tasks', '/tasks'), (error) => {
    assert.ok(error instanceof ApiError);
    assert.equal(error.status, 403);
    assert.match(error.hint, /behind smoke probably lacks the scope calm-api\.tasks\.read/);
    return true;
  });

  // A redirect is reported, not followed.
  await assert.rejects(clients.getRest('projects', '/projects'), /does not follow redirects/);

  // Settings are validated before they become host names.
  assert.throws(
    () =>
      new ConnectionConfig({
        sandbox: false,
        tenant: 'evil.example.com/x',
        region: 'eu10',
        clientId: 'id',
        clientSecret: 'secret',
        timeoutSeconds: 30,
        tokenRefreshBufferSeconds: 5,
      }).validate(),
    ConfigError,
  );
  assert.equal(SERVICE_PATHS.features, '/calm-features/v1');

  // The Destination entry point needs the SAP Cloud SDK, which this project did not install. The
  // main entry point must work without it, which the calls above have shown.
  await assert.rejects(import('@consetto/calm-client/destination'), /sap-cloud-sdk/);

  console.log('✓ The packed client works in an empty project');
} finally {
  server.close();
}
