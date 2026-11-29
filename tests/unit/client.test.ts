// The Cloud ALM client as another project uses it: straight from `src/client`, without calmcp's
// configuration, logger or wording. The behaviour calmcp relies on is covered by the other tests,
// which reach the same code through calmcp's own modules.

import { MockAgent, setGlobalDispatcher } from 'undici';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  ApiError,
  type AuthContext,
  type AuthProvider,
  CalmClients,
  CalmHttpClient,
  ClientCredentialsAuthProvider,
  ConfigError,
  ConnectionConfig,
  forbiddenHint,
  type RateLimiter,
} from '../../src/client/index.js';

const ORIGIN = 'https://acme.eu10.alm.cloud.sap';

class StubAuth implements AuthProvider {
  tokens = ['first', 'second'];
  async authorize(): Promise<AuthContext> {
    return { baseUrl: `${ORIGIN}/api`, headers: { Authorization: `Bearer ${this.tokens[0]}` } };
  }
  invalidate(): void {
    this.tokens.shift();
  }
}

/** A limiter that counts, and can be told to refuse. */
class CountingLimiter implements RateLimiter {
  acquired = 0;
  refuse = false;
  async acquire(): Promise<void> {
    if (this.refuse) throw new ApiError('no budget', 0, { transport: 'cancelled' });
    this.acquired += 1;
  }
}

describe('Cloud ALM client without calmcp', () => {
  let agent: MockAgent;

  beforeEach(() => {
    agent = new MockAgent();
    agent.disableNetConnect();
    setGlobalDispatcher(agent);
  });

  afterEach(async () => {
    agent.assertNoPendingInterceptors();
    await agent.close();
  });

  it('needs no logger and names itself in the hints an operator reads', async () => {
    agent.get(ORIGIN).intercept({ path: '/api/calm-tasks/v1/tasks' }).reply(403, 'Forbidden');
    agent
      .get(ORIGIN)
      .intercept({ path: '/api/calm-tasks/v1/moved' })
      .reply(302, '', { headers: { location: 'https://login.example/x' } });

    const clients = new CalmClients(new StubAuth(), { timeoutMs: 5000 });
    await expect(clients.getRest('tasks', '/tasks')).rejects.toMatchObject({
      status: 403,
      hint: expect.stringContaining('behind calm-client probably lacks the scope'),
    });
    await expect(clients.getRest('tasks', '/moved')).rejects.toThrow(
      'calm-client does not follow redirects.',
    );
  });

  it('uses the name of its host application where one is given', async () => {
    agent.get(ORIGIN).intercept({ path: '/api/calm-tasks/v1/tasks' }).reply(403, 'Forbidden');
    const clients = new CalmClients(new StubAuth(), { timeoutMs: 5000, applicationName: 'ECF' });
    await expect(clients.getRest('tasks', '/tasks')).rejects.toMatchObject({
      hint: expect.stringContaining('behind ECF probably lacks the scope calm-api.tasks.read'),
    });
    expect(forbiddenHint('features', 'PATCH', 'ECF')).toContain(
      'behind ECF probably lacks the scope calm-api.features.write',
    );
  });

  it('reads only unless its host switches creating and updating on', async () => {
    // No interceptor: with net connect disabled, a request that left would fail differently.
    const readOnly = new CalmClients(new StubAuth(), { timeoutMs: 5000 });
    expect(readOnly.writeEnabled).toBe(false);
    expect(readOnly.updateEnabled).toBe(false);
    await expect(readOnly.create('tasks', 'tasks', {})).rejects.toThrow(
      'Create access is switched off for this Cloud ALM client.',
    );
    await expect(readOnly.updateOData('features', 'Features', 'k', {})).rejects.toThrow(
      'Update access is switched off for this Cloud ALM client.',
    );
    await expect(readOnly.postChange('tasks', '/tasks/updateTags', {})).rejects.toBeInstanceOf(
      ConfigError,
    );

    // Creating does not include updating.
    const creating = new CalmClients(new StubAuth(), { timeoutMs: 5000, writeEnabled: true });
    agent
      .get(ORIGIN)
      .intercept({ path: '/api/calm-tasks/v1/tasks', method: 'POST' })
      .reply(201, { id: 't1' });
    await expect(creating.create('tasks', 'tasks', { title: 'x' })).resolves.toEqual({ id: 't1' });
    await expect(creating.updateOData('features', 'Features', 'k', {})).rejects.toBeInstanceOf(
      ConfigError,
    );
  });

  it('waits for the rate limiter before every request, a retry included', async () => {
    const limiter = new CountingLimiter();
    const auth = new StubAuth();
    const client = new CalmHttpClient(auth, 'features', { timeoutMs: 5000, rateLimiter: limiter });
    const features = agent.get(ORIGIN);
    features.intercept({ path: '/api/calm-features/v1/Features' }).reply(200, { value: [] });
    await client.get('/Features');
    expect(limiter.acquired).toBe(1);

    // A refused token is one more request to Cloud ALM, and so is a throttled GET sent again.
    features.intercept({ path: '/api/calm-features/v1/Features' }).reply(401, 'expired');
    features
      .intercept({ path: '/api/calm-features/v1/Features' })
      .reply(429, 'slow down', { headers: { 'retry-after': '0' } });
    features.intercept({ path: '/api/calm-features/v1/Features' }).reply(200, { value: [] });
    await client.get('/Features');
    expect(limiter.acquired).toBe(4);
  });

  it('sends nothing when the rate limiter does not let the request through', async () => {
    const limiter = new CountingLimiter();
    limiter.refuse = true;
    let authorized = 0;
    const auth: AuthProvider = {
      async authorize() {
        authorized += 1;
        return { baseUrl: `${ORIGIN}/api`, headers: {} };
      },
    };
    const client = new CalmHttpClient(auth, 'features', { timeoutMs: 5000, rateLimiter: limiter });
    // No interceptor: a request that left anyway would fail as a network error, not as this one.
    await expect(client.get('/Features')).rejects.toMatchObject({ transport: 'cancelled' });
    // Not even a token was asked for.
    expect(authorized).toBe(0);
  });

  it('sends requests and token requests through a dispatcher of its own when given one', async () => {
    // The global dispatcher refuses everything; only the one passed in knows the answers.
    const own = new MockAgent();
    own.disableNetConnect();
    own
      .get('https://acme.authentication.eu10.hana.ondemand.com')
      .intercept({ path: '/oauth/token', method: 'POST' })
      .reply(200, { access_token: 'tok', expires_in: 3600 });
    own
      .get(ORIGIN)
      .intercept({
        path: '/api/calm-projects/v1/projects',
        headers: { authorization: 'Bearer tok' },
      })
      .reply(200, [{ id: 'p1' }]);

    const connection = new ConnectionConfig({
      sandbox: false,
      tenant: 'acme',
      region: 'eu10',
      clientId: 'id',
      clientSecret: 'secret',
      timeoutSeconds: 30,
      tokenRefreshBufferSeconds: 5,
    });
    connection.validate();
    const auth = new ClientCredentialsAuthProvider(connection, undefined, { dispatcher: own });
    const clients = new CalmClients(auth, { timeoutMs: connection.timeoutMs(), dispatcher: own });
    await expect(clients.getRest('projects', '/projects')).resolves.toEqual([{ id: 'p1' }]);
    own.assertNoPendingInterceptors();
    await own.close();
  });

  it('validates a connection without knowing where its settings came from', () => {
    const settings = {
      sandbox: false,
      tenant: 'acme',
      region: 'eu10-004',
      clientId: 'id',
      clientSecret: 'secret',
      timeoutSeconds: 30,
      tokenRefreshBufferSeconds: 5,
    };
    const connection = new ConnectionConfig(settings);
    connection.validate();
    expect(connection.tokenUrl()).toBe(
      'https://acme.authentication.eu10.hana.ondemand.com/oauth/token',
    );
    expect(connection.serviceUrl('tasks')).toBe(
      'https://acme.eu10-004.alm.cloud.sap/api/calm-tasks/v1',
    );
    // The message names the setting in the client's own words, not a variable of some host.
    expect(() =>
      new ConnectionConfig({ ...settings, authRegion: 'evil.example.com/x' }).validate(),
    ).toThrow("Invalid auth region 'evil.example.com/x'");
    expect(() => new ConnectionConfig({ ...settings, tenant: 'a.b/c' }).validate()).toThrow(
      ConfigError,
    );
  });
});
