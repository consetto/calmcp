# Changelog of the Cloud ALM client

The client has its own version, independent of calmcp's. Before 1.0 a minor version may change the
interface.

## Unreleased

- `engines` says Node.js `>=22.19.0` instead of `>=22`: undici 8, which the client uses, needs it and
  fails to load on 22.14 and older.
- The token request of `ClientCredentialsAuthProvider` no longer follows a redirect (an
  `AuthError` names the status), reads at most 256 KB of the answer, and `authorize(signal)` stops
  waiting when the caller's signal fires. `AuthProvider.authorize` takes the signal as an optional
  parameter; the HTTP clients pass theirs.
- `CalmClients.updateRest(service, path, body)`: PATCH of a REST resource such as `/tasks/<id>`,
  behind the update switch like `updateOData`.

## 0.1.0

The first version: the client calmcp is built on, packed for other projects.

- Authentication: OAuth2 client credentials, the sandbox API key, and a BTP Destination as a
  separate entry point.
- One HTTP client per Cloud ALM service, with reads, and creating and updating behind two switches
  that are off by default.
- OData and REST query building, the error types, and validated connection settings.
- A request budget: at most a given number of requests in any window of a given length.
