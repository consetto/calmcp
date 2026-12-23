# Deploy the Cloud ALM MCP server to SAP BTP Cloud Foundry

[Back to the README](../README.md)
> Upgrading an XSUAA deployment? Read the [OAuth upgrade guide](XSUAA-AUTH-UPGRADE.md) before redeploying.

calmcp authenticates to Cloud ALM via a bound **Destination** (type OAuth2 client-credentials,
URL = your Cloud ALM API base, e.g. `https://<tenant>.<region>.alm.cloud.sap/api`). Set
`CALM_DESTINATION_NAME` to that destination's name.

## Prerequisites

The deployment needs the Cloud Foundry CLI, the MultiApps plugin (which provides `cf deploy`), and
the MTA build tool:

1. **Cloud Foundry CLI:** install for your OS (macOS, Windows, Linux) per the
   [official guide](https://docs.cloudfoundry.org/cf-cli/install-go-cli.html).
2. **MultiApps plugin and MTA build tool** (cross-platform):

   ```bash
   cf install-plugin multiapps -f   # registers the `cf deploy` command used below
   npm install --global mbt         # MTA build tool

   cf login -a https://api.cf.<region>.hana.ondemand.com --sso   # then pick the org/space
   ```

> If `cf install-plugin multiapps` fails with `bad CPU type` / architecture errors (e.g. on
> arm64 machines), download the matching binary for your platform from the
> [MultiApps releases](https://github.com/cloudfoundry/multiapps-cli-plugin/releases) and install it
> from file: `cf install-plugin <downloaded-binary> -f`.

## Using the MTA descriptor

```bash
mbt build
cf deploy mta_archives/calmcp_<version>.mtar   # <version> is the one in package.json
```

This creates and binds `calmcp-xsuaa` (XSUAA), `calmcp-destination` (Destination) and
`calmcp-logs` (Application Logs), and runs the HTTP transport with a `/health` check.

## Using `cf push`

`manifest.yml` names the app `calmcp`; the MTA deployment names it `calmcp-srv`. The `cf set-env`
examples on this page use `calmcp-srv`: replace it with `calmcp` after a `cf push`.

Before creating or updating XSUAA, configure the exact public `/oauth/callback` in
`xs-security.json`; the checked-in localhost example is not a production route. See the
[OAuth upgrade guide](XSUAA-AUTH-UPGRADE.md).

Create the services, build, then push (see [`manifest.yml`](../manifest.yml)):

```bash
cf create-service xsuaa application calmcp-xsuaa -c xs-security.json
cf create-service destination lite calmcp-destination
cf create-service application-logs lite calmcp-logs
npm run build
cf push
```

After deploy, assign the `CALMCP_Viewer` role collection to authorized users (or `CALMCP_Editor`
for users who may use `calm_create` and `calm_update` when writes and updates are enabled) and create the **destination** as
described below.

## Configure the destination

Two differently-named things are involved, do not confuse them:

- **`calmcp-destination`**: the destination *service instance* created and bound by the deploy
  (mta.yaml / manifest.yml). It is the container that holds destinations; you do not edit it by hand.
- **`CALM_DESTINATION_NAME`** (`SAP_CALM` in mta.yaml and manifest.yml): the name of the destination *entry* the app
  looks up at runtime. **This is the name you give the destination you create.** It must match the
  value of `CALM_DESTINATION_NAME`; change one and change the other.

Create the entry either at the **subaccount level** (Connectivity → Destinations) or inside the
`calmcp-destination` service instance. The Cloud SDK checks both. Fill it in from your Cloud ALM
API service key (an OAuth2 client-credentials key for the Cloud ALM API):

| Field | Value |
| --- | --- |
| **Name** | the value of `CALM_DESTINATION_NAME` (`SAP_CALM` in the descriptors) |
| **Type** | `HTTP` |
| **Proxy Type** | `Internet` |
| **URL** | your Cloud ALM API base **including the `/api` suffix**: `https://<tenant>.<region>.alm.cloud.sap/api` (the region-only form `https://<region>.alm.cloud.sap/api` works too) |
| **Authentication** | `OAuth2ClientCredentials` |
| **Client ID** | `clientid` from the service key |
| **Client Secret** | `clientsecret` from the service key |
| **Token Service URL** | the service key's `url` plus `/oauth/token`: `https://<tenant>.authentication.<region>.hana.ondemand.com/oauth/token`. Copy it from the service key: its region can differ from the one in the API URL (an `eu10-004` tenant authenticates at `authentication.eu10`) |
| **Token Service URL Type** | `Dedicated` |

Notes:

- The **`/api` suffix on the URL is required**: calmcp appends per-service paths (e.g.
  `/calm-features/v1`) directly to this URL.
- The destination's **Check Connection** button may report 401/403; that is expected for an
  unauthenticated probe. The real check is the deployed app calling a tool.
- No additional destination properties are needed.

## Endpoint authentication (HTTP transport)

The [destination](#configure-the-destination) is how calmcp authenticates **to** Cloud ALM. Separately, the `/mcp` endpoint
itself is protected so only authorized callers can reach it.

**What sign-in does and does not decide.** Every caller reads and writes Cloud ALM with the one
technical identity of the destination or OAuth client. The role collections decide which tools a
caller is offered (`Viewer` the read tools, `Writer` also `calm_create`/`calm_update`) and who is
named in the audit log; they do not narrow what the read tools can see. Cloud ALM's API accepts
client credentials only, so per-user data access is not possible (see
[docs/ROADMAP.md](ROADMAP.md) for access levels through separate API instances).

**Standard approach: a BTP user signing in from an AI tool.** When the `calmcp-xsuaa` service is
bound, `/mcp` requires a valid XSUAA token carrying the `Viewer` scope (granted via the
`CALMCP_Viewer` role collection). calmcp detects the bound service from `VCAP_SERVICES` and enables
this automatically. It also exposes MCP-native OAuth (RFC 8414 discovery + RFC 7591 dynamic client
registration, proxied to XSUAA), so an AI tool such as Claude Desktop, Cursor or VS Code **signs the
user in interactively** with no manual token handling. The OAuth flow is delegated to XSUAA; calmcp
never sees the user's password. This is the recommended path: each user authenticates as themselves
with a BTP user and the `CALMCP_Viewer` role collection.

**Alternative: a static API key** for non-interactive, server-to-server callers (for example
Microsoft Copilot Studio). Set `CALM_HTTP_API_KEY` and the caller sends `Authorization: Bearer <key>`.
This authenticates the caller, not a user. Both methods coexist on the one endpoint. See
[Connecting calmcp to Microsoft Copilot Studio](copilot-studio.md).

**With neither configured, the HTTP transport refuses to start.** For local development only,
`CALM_HTTP_ALLOW_UNAUTHENTICATED=true` serves an open `/mcp` bound to `127.0.0.1` that accepts only
loopback `Host` headers. The switch is ignored on Cloud Foundry, and a bound but unreadable XSUAA
service is a startup error, so a broken binding never exposes Cloud ALM data publicly. An open
endpoint is read-only: combined with `CALM_WRITE_ENABLED` or `CALM_UPDATE_ENABLED` it refuses to
start, because every local caller would get the write tools. Use stdio for writes.

Relevant environment variables (HTTP transport):

| Variable | Description |
| --- | --- |
| `CALM_PUBLIC_URL` | Public base URL used in OAuth metadata and the callback. Defaults to the first route in `VCAP_APPLICATION`, so it's normally not needed. |
| `CALM_DCR_SIGNING_SECRET` | Secret for HMAC-signing dynamic client registrations. Set it (e.g. `cf set-env calmcp-srv CALM_DCR_SIGNING_SECRET "$(openssl rand -base64 48)"`) so registered clients survive a `cf deploy` (which rotates the XSUAA `clientsecret`). Defaults to the XSUAA `clientsecret`, with a warning in the log at startup. |
| `CALM_HTTP_ALLOW_UNAUTHENTICATED` | `true` allows an open `/mcp` on `127.0.0.1` when no auth is configured. Local development only; ignored on Cloud Foundry. |
| `CALM_OAUTH_REDIRECT_PATTERNS` | Extra redirect URIs (comma-separated globs, `*` within a segment, `**` across) an MCP client may receive its OAuth code at. calmcp accepts localhost, Claude, ChatGPT, Cursor, VS Code and Mistral; any other `https://` redirect is refused at registration, so a link to someone else's app cannot carry a user's code there. For Copilot Studio's OAuth sign-in, add your connector's exact redirect URI (`https://global.consent.azure-apim.net/redirect/<connector>`), not a pattern: a wildcard there admits every Power Platform connector. |
| `CALM_HTTP_API_KEY` | Shared secret for the alternative API-key path, at least 32 characters (a shorter one is refused at startup). Generate with `openssl rand -base64 48`. Leave empty to rely on XSUAA only. See the [Copilot Studio guide](copilot-studio.md). |

## Consuming the deployed server from an AI tool

This is the standard way to use the deployed server. `/mcp` speaks the **Streamable HTTP** MCP
transport, so point a remote-MCP-capable client at it:

- **Claude Code:** `claude mcp add --transport http calmcp https://<route>/mcp`
- **Claude Desktop:** Settings → Connectors → add a custom connector with the `/mcp` URL.
- **Cursor / VS Code / others:** add an MCP server of type HTTP (Streamable) at the `/mcp` URL.

On first connect the client triggers the OAuth login; **sign in with your BTP user**, which must hold
the `CALMCP_Viewer` role collection. The four read tools (`calm_list`, `calm_get`,
`calm_analytics`, `calm_resources`) then appear; a user with `CALMCP_Editor` also gets `calm_create`
and `calm_update` when the deployment enables them.

For non-interactive server-to-server callers such as Microsoft Copilot Studio, use the API-key path
instead: see [Connecting calmcp to Microsoft Copilot Studio](copilot-studio.md).
