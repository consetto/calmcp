# @consetto/calm-client

A client for the SAP Cloud ALM APIs, for Node.js 22.19 and newer. It is the client
[calmcp](https://github.com/consetto/calmcp) is built on, packed for other projects, so that what
was learned about the behaviour of the Cloud ALM interfaces is kept in one place.

It is a small layer, not a generated SDK: authentication, one HTTP client per Cloud ALM service,
OData query building, typed errors and a request budget. Which entity sets and fields exist stays
with the host.

Not an SAP product.

## What it does for you

- **Authentication.** OAuth2 client credentials with a cached token, one token request shared by
  concurrent calls, and one retry with a fresh token when Cloud ALM refuses the cached one (401).
  A sandbox API key and a BTP Destination are supported as well.
- **Reads only, unless you say otherwise.** Creating and updating are two separate switches, both
  off by default, and enforced before anything is sent. There is no PUT and no DELETE.
- **No repeated writes.** A throttled GET (429, 503) is retried once. A POST or PATCH never is:
  Cloud ALM may have processed it.
- **No followed redirects.** A redirect to another host would carry credentials along; it is
  reported instead.
- **Bounded responses.** A body larger than 8 MB is refused before it is parsed.
- **Errors you can branch on.** `ApiError` carries the HTTP status, the kind of transport failure,
  the wait Cloud ALM asked for, and for a 403 the API scope that is probably missing.
- **A request budget.** Cloud ALM allows a tenant 500 requests per 5 seconds, counted over all its
  clients. `RequestBudget` keeps a host within the share it is given, in every window.

## Install

The tarball of each version is attached to a release of the calmcp repository. Install it by its
address; the lock file of your project pins its hash:

```bash
npm install https://github.com/consetto/calmcp/releases/download/calm-client-v0.1.0/consetto-calm-client-0.1.0.tgz
```

## Use

```ts
import {
  CalmClients,
  ClientCredentialsAuthProvider,
  ConnectionConfig,
  odataString,
  RequestBudget,
} from '@consetto/calm-client';

const connection = new ConnectionConfig({
  sandbox: false,
  tenant: 'my-company-calm',
  region: 'eu10',
  clientId: process.env.CALM_CLIENT_ID,
  clientSecret: process.env.CALM_CLIENT_SECRET,
  timeoutSeconds: 30,
  tokenRefreshBufferSeconds: 5,
});
connection.validate(); // tenant and region become host names the secret is sent to

const clients = new CalmClients(new ClientCredentialsAuthProvider(connection), {
  timeoutMs: connection.timeoutMs(),
  applicationName: 'my-app', // appears in hints written for your operator
  rateLimiter: new RequestBudget({ requests: 100, windowMs: 5000 }), // a fifth of the tenant's limit
});

const features = await clients.listOData('features', 'Features', {
  filter: `displayId eq ${odataString('6-123')}`,
  top: 1,
});
const tasks = await clients.getRest('tasks', '/tasks', '?projectId=<uuid>&type=CALMREQU');
```

Writing needs the switch, and the API scope on the Cloud ALM service instance:

```ts
const writing = new CalmClients(auth, { timeoutMs: 30_000, writeEnabled: true, updateEnabled: true });
await writing.create('tasks', `tasks/${taskId}/comments`, { text: '<p>Done.</p>' });
await writing.updateOData('features', 'Features', featureUuid, { priorityCode: 20 });
```

Share one `RequestBudget` between everything in your process that calls the same tenant. Processes
do not share it: with several instances, give each its part of the share.

On SAP BTP, with the Cloud ALM API reachable through a Destination, install
`@sap-cloud-sdk/connectivity` and use the second entry point:

```ts
import { DestinationAuthProvider } from '@consetto/calm-client/destination';

const clients = new CalmClients(new DestinationAuthProvider('SAP_CALM'), { timeoutMs: 30_000 });
```

To end the requests of one piece of work early, run it in a context with an abort signal. A wait
for the budget and a wait for a retry end as well:

```ts
import { runWithContext } from '@consetto/calm-client';

await runWithContext({ signal: AbortSignal.timeout(60_000) }, () => readEverything(clients));
```

Text read from Cloud ALM is written by other people. Treat it as data, never as instructions.

## Versions

The package has its own version, independent of calmcp's. Before 1.0 a minor version may change
the interface. Its source is `src/client` of the calmcp repository, and it is tested there, with
calmcp's test suite and in an empty project (`npm run test:client`).

MIT licensed.
