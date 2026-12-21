import { MockAgent, setGlobalDispatcher } from 'undici';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ClientCredentialsAuthProvider } from '../../src/auth/clientCredentials.js';
import { DestinationAuthProvider } from '../../src/auth/destination.js';
import { createAuthProvider } from '../../src/auth/index.js';
import { Config } from '../../src/config.js';
import { createLogger } from '../../src/logging.js';

const logger = createLogger(false);

function oauthConfig() {
  return new Config({
    sandbox: false,
    tenant: 'acme',
    region: 'eu10',
    clientId: 'id',
    clientSecret: 'secret',
    debug: false,
    timeoutSeconds: 30,
    tokenRefreshBufferSeconds: 5,
  });
}

describe('ClientCredentialsAuthProvider', () => {
  it('returns an APIKey header in sandbox mode without any HTTP call', async () => {
    const config = new Config({
      sandbox: true,
      apiKey: 'sk-123',
      debug: false,
      timeoutSeconds: 30,
      tokenRefreshBufferSeconds: 5,
    });
    const provider = new ClientCredentialsAuthProvider(config, logger);
    const ctx = await provider.authorize();
    expect(ctx.baseUrl).toBe('https://sandbox.api.sap.com/SAPCALM');
    expect(ctx.headers).toEqual({ APIKey: 'sk-123' });
  });

  describe('OAuth2 token flow', () => {
    let agent: MockAgent;

    beforeEach(() => {
      agent = new MockAgent();
      agent.disableNetConnect();
      setGlobalDispatcher(agent);
    });

    afterEach(async () => {
      await agent.close();
    });

    it('fetches and caches a bearer token', async () => {
      const pool = agent.get('https://acme.authentication.eu10.hana.ondemand.com');
      // Intercept exactly once; a second authorize() must hit the cache, not the network.
      pool
        .intercept({ path: '/oauth/token', method: 'POST' })
        .reply(200, { access_token: 'tok-abc', expires_in: 3600 });

      const provider = new ClientCredentialsAuthProvider(oauthConfig(), logger);

      const first = await provider.authorize();
      expect(first.baseUrl).toBe('https://acme.eu10.alm.cloud.sap/api');
      expect(first.headers).toEqual({ Authorization: 'Bearer tok-abc' });

      // No second interceptor registered → if this made a request, MockAgent would throw.
      const second = await provider.authorize();
      expect(second.headers).toEqual({ Authorization: 'Bearer tok-abc' });
    });

    it('fetches one token for calls that need one at the same time', async () => {
      // Intercept exactly once: a second token request would find no interceptor and fail.
      agent
        .get('https://acme.authentication.eu10.hana.ondemand.com')
        .intercept({ path: '/oauth/token', method: 'POST' })
        .reply(200, { access_token: 'tok-1', expires_in: 3600 })
        .delay(20);
      const provider = new ClientCredentialsAuthProvider(oauthConfig(), logger);
      const all = await Promise.all([
        provider.authorize(),
        provider.authorize(),
        provider.authorize(),
      ]);
      expect(all.map((ctx) => ctx.headers.Authorization)).toEqual([
        'Bearer tok-1',
        'Bearer tok-1',
        'Bearer tok-1',
      ]);
    });

    it('fetches a new token after invalidate', async () => {
      const pool = agent.get('https://acme.authentication.eu10.hana.ondemand.com');
      pool
        .intercept({ path: '/oauth/token', method: 'POST' })
        .reply(200, { access_token: 'tok-1', expires_in: 3600 });
      pool
        .intercept({ path: '/oauth/token', method: 'POST' })
        .reply(200, { access_token: 'tok-2', expires_in: 3600 });
      const provider = new ClientCredentialsAuthProvider(oauthConfig(), logger);
      provider.invalidate(await provider.authorize());
      expect((await provider.authorize()).headers.Authorization).toBe('Bearer tok-2');
    });

    it('keeps a renewed token when a late 401 reports the old one', async () => {
      const pool = agent.get('https://acme.authentication.eu10.hana.ondemand.com');
      pool
        .intercept({ path: '/oauth/token', method: 'POST' })
        .reply(200, { access_token: 'tok-1', expires_in: 3600 });
      pool
        .intercept({ path: '/oauth/token', method: 'POST' })
        .reply(200, { access_token: 'tok-2', expires_in: 3600 });
      const provider = new ClientCredentialsAuthProvider(oauthConfig(), logger);
      const old = await provider.authorize();
      provider.invalidate(old);
      await provider.authorize(); // tok-2
      provider.invalidate(old); // a second request sent with tok-1 is refused late
      expect((await provider.authorize()).headers.Authorization).toBe('Bearer tok-2');
    });

    it('throws AuthError when the token response cannot be read', async () => {
      agent
        .get('https://acme.authentication.eu10.hana.ondemand.com')
        .intercept({ path: '/oauth/token', method: 'POST' })
        .reply(200, '<html>maintenance</html>');
      const provider = new ClientCredentialsAuthProvider(oauthConfig(), logger);
      await expect(provider.authorize()).rejects.toThrow(/Token response/);
    });

    it('refuses a redirected token request instead of following it', async () => {
      // Only the first host is intercepted: following the redirect would hit disabled net connect
      // with another error, and taking a token from there would pass the test.
      agent
        .get('https://acme.authentication.eu10.hana.ondemand.com')
        .intercept({ path: '/oauth/token', method: 'POST' })
        .reply(307, '', { headers: { location: 'https://elsewhere.example/oauth/token' } });
      agent
        .get('https://elsewhere.example')
        .intercept({ path: '/oauth/token', method: 'POST' })
        .reply(200, { access_token: 'foreign', expires_in: 3600 });
      const provider = new ClientCredentialsAuthProvider(oauthConfig(), logger);
      await expect(provider.authorize()).rejects.toThrow(/redirected \(status 307\)/);
    });

    it('refuses a token response larger than a token endpoint sends', async () => {
      agent
        .get('https://acme.authentication.eu10.hana.ondemand.com')
        .intercept({ path: '/oauth/token', method: 'POST' })
        .reply(200, JSON.stringify({ access_token: 'x'.repeat(300 * 1024), expires_in: 3600 }));
      const provider = new ClientCredentialsAuthProvider(oauthConfig(), logger);
      await expect(provider.authorize()).rejects.toThrow(/Token response could not be read/);
    });

    it('stops waiting for a token when the caller cancels, and still caches it', async () => {
      agent
        .get('https://acme.authentication.eu10.hana.ondemand.com')
        .intercept({ path: '/oauth/token', method: 'POST' })
        .reply(200, { access_token: 'tok-late', expires_in: 3600 })
        .delay(50);
      const provider = new ClientCredentialsAuthProvider(oauthConfig(), logger);
      const controller = new AbortController();
      const cancelled = provider.authorize(controller.signal);
      const waiting = provider.authorize();
      controller.abort(new Error('cancelled by the caller'));
      await expect(cancelled).rejects.toThrow(/cancelled by the caller/);
      // The other caller still gets the shared token, and the cache answers without a request.
      expect((await waiting).headers.Authorization).toBe('Bearer tok-late');
      expect((await provider.authorize()).headers.Authorization).toBe('Bearer tok-late');
    });

    it('throws at once for a caller already cancelled', async () => {
      const provider = new ClientCredentialsAuthProvider(oauthConfig(), logger);
      const controller = new AbortController();
      controller.abort(new Error('gone'));
      await expect(provider.authorize(controller.signal)).rejects.toThrow(/gone/);
    });

    it('throws AuthError on a failed token request', async () => {
      agent
        .get('https://acme.authentication.eu10.hana.ondemand.com')
        .intercept({ path: '/oauth/token', method: 'POST' })
        .reply(401, 'invalid_client');

      const provider = new ClientCredentialsAuthProvider(oauthConfig(), logger);
      await expect(provider.authorize()).rejects.toThrow(/401/);
    });
  });
});

describe('createAuthProvider', () => {
  it('selects the destination provider when one is bound', () => {
    const config = Config.fromEnv({ CALM_DESTINATION_NAME: 'SAP_CALM' });
    expect(createAuthProvider(config, logger)).toBeInstanceOf(DestinationAuthProvider);
  });

  it('selects local credentials otherwise', () => {
    expect(createAuthProvider(oauthConfig(), logger)).toBeInstanceOf(ClientCredentialsAuthProvider);
  });
});
