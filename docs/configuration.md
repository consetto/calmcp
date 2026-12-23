# Configuration

[Back to the README](../README.md)

Configuration is read from environment variables (see [`.env.example`](../.env.example)), or from an
env file named with `--dotenv <path>`. The connection comes from a service key file, the OAuth2
variables, the sandbox, or a BTP destination:

| Variable | Description |
| --- | --- |
| `CALM_SERVICE_KEY` | Path of a service key file of the SAP Cloud ALM API service instance; tenant, regions and credentials are read from it. Cannot be combined with the four OAuth2 variables, `CALM_AUTH_REGION`, `CALM_DESTINATION_NAME` or `CALM_SANDBOX`. When nothing configures the connection, the CLI uses the key `calmcp setup` saved. |
| `CALM_CONFIG_DIR` | Where `calmcp setup` saves the key and the server looks for it (default `$XDG_CONFIG_HOME/calmcp`, else `~/.config/calmcp`; `%APPDATA%\calmcp` on Windows). |
| `CALM_SANDBOX` | `true` to use the SAP Business Accelerator Hub sandbox with `CALM_API_KEY`. |
| `CALM_API_KEY` | Sandbox API key (sandbox mode). |
| `CALM_TENANT`, `CALM_REGION` | Tenant subdomain and region (e.g. `eu10`) for OAuth2 mode. |
| `CALM_AUTH_REGION` | Region of the token host, if it differs. Defaults to `CALM_REGION` without its suffix: an `eu10-004` tenant authenticates at `authentication.eu10`. |
| `CALM_CLIENT_ID`, `CALM_CLIENT_SECRET` | OAuth2 client-credentials from the service binding. |
| `CALM_DESTINATION_NAME` | Name of a bound BTP Destination (BTP mode; takes precedence). |
| `PORT`, `CALM_CORS_ORIGINS` | HTTP transport port (default 8080; `--port`/`-p` overrides), and the exact origins of browser-based clients allowed by CORS (comma-separated, e.g. `http://localhost:6274`). Unset sends no CORS headers from `/mcp` (the OAuth routes send their own), which is right for MCP clients such as Claude Desktop. A wildcard (`*`) is refused at startup: on the local unauthenticated endpoint it would let any website read Cloud ALM data through the developer's browser. |
| `CALM_DEBUG`, `CALM_TIMEOUT_SECONDS` | Verbose tracing and request timeout (default 30 s). With `CALM_DEBUG=true` the log also holds the arguments of each tool call and the start of each Cloud ALM answer, so it can contain project data. |
| `CALM_MAX_RESPONSE_BYTES` | Largest tool result handed to the client (default 100 000); a larger one is replaced by a summary. |
| `CALM_TOKEN_REFRESH_BUFFER_SECONDS` | Renew the OAuth token this many seconds before it expires (default 5). |
| `CALM_TRANSPORT` | `http` starts the HTTP transport, like `--http`. |
| `CALM_WRITE_ENABLED` | `true` registers `calm_create` (create-only). Default `false`: read-only. See [Write access](write-access.md#write-access-opt-in). |
| `CALM_UPDATE_ENABLED` | `true` registers `calm_update` (change fields of existing features and tasks, add and remove tags of tasks). Default `false`. See [Update access](write-access.md#update-access-opt-in). |

A value calmcp cannot honour stops it at startup with a message naming the variable, rather than
being replaced by the default: a switch other than `true`/`false` (also `1`/`0`, `yes`/`no`), a
`CALM_TRANSPORT` other than `stdio` or `http`, or a number outside its range
(`CALM_TIMEOUT_SECONDS` 1 to 600, `CALM_MAX_RESPONSE_BYTES` at least 1000,
`CALM_TOKEN_REFRESH_BUFFER_SECONDS` 0 to 3600, `PORT` 1 to 65535).

## Cloud ALM API scopes

What calmcp can read is decided by the scopes of the SAP Cloud ALM API service instance behind the
OAuth2 client or the BTP destination. They are `authorities` of that instance, set in the SAP BTP
cockpit (update the instance), not of any person. calmcp uses this instance for every caller.

| Scope | Needed for |
| --- | --- |
| `calm-api.tasks.read` | Tasks, including requirements, user stories and defects; `Tasks` analytics |
| `calm-api.projects.read` | Projects, programs, teams, timeboxes; `Projects` analytics |
| `calm-api.features.read` | Features; `Features` analytics |
| `calm-api.documents.read` | Documents |
| `calm-api.processhierarchy.read` | Process hierarchy |
| `calm-api.processmanagement.read`, `calm-api.processauthoring.read` | Process scopes, custom processes |
| `calm-api.testcases.read`, `calm-api.testplans.read` | Test cases, test plans |
| `calm-api.lib.read` | Cross-library applications, configurations, developments, interfaces |
| `calm-api.landscape.read` | Landscape objects |
| `calm-api.landscape.access-control.admin` | Landscape access control lists |
| `calm-api.bsm.read` | Status events |
| `calm-api.analytics.read`, `calm-api.analytics.providers.read` | `calm_analytics`, plus each provider's own scope |
| `calm-api.tasks.read`, `defects.read`, `requirements.read`, `tests.read`, `features.read`, `projects.read` | Analytics providers `Tasks`, `Defects`, `Requirements`, `Tests`, `Features`, `Projects` |
| `calm-api.metrics.read`, `jobs.read`, `exm.read`, `iep.read`, `integration-monitoring.read`, `rum.read`, `sum.read`, `csa.read` | The operations providers (`Metrics`, `Jobs`, `Exceptions`, `MonitoringEvents`, `Messages`, `Requests`, `ScenarioExecutions`, `ConfigurationItems`, ...). Tested as a set; the exact scope per provider is SAP's |

Two groups of scopes are easy to leave out, and a missing one does not have to show up as an
error:

- **Private and protected projects** need `calm-api.projects.private.read` and
  `calm-api.projects.protected.read` (Projects API and analytics). Without them, totals can come back
  lower than the Cloud ALM UI shows.
- **Personal data** needs a `*.personal.read` scope per analytics provider:
  `calm-api.tasks.personal.read` (`processor`), `calm-api.defects.personal.read` and
  `calm-api.requirements.personal.read` (`assignee`), `calm-api.features.personal.read`
  (`responsible`). Without them, those fields are not readable.

The scopes are set as `authorities` when the instance of the **SAP Cloud ALM API** service is
created or updated in the BTP cockpit. A service key created later inherits them. A complete set
for every calmcp feature, reads and writes:

```json
{
  "xs-security": {
    "xsappname": "calmcp-api",
    "authorities": [
      "$XSMASTERAPPNAME.calm-api.tasks.read", "$XSMASTERAPPNAME.calm-api.tasks.personal.read",
      "$XSMASTERAPPNAME.calm-api.projects.read", "$XSMASTERAPPNAME.calm-api.projects.private.read",
      "$XSMASTERAPPNAME.calm-api.projects.protected.read",
      "$XSMASTERAPPNAME.calm-api.features.read", "$XSMASTERAPPNAME.calm-api.features.personal.read",
      "$XSMASTERAPPNAME.calm-api.documents.read", "$XSMASTERAPPNAME.calm-api.processhierarchy.read",
      "$XSMASTERAPPNAME.calm-api.processmanagement.read", "$XSMASTERAPPNAME.calm-api.processauthoring.read",
      "$XSMASTERAPPNAME.calm-api.testcases.read", "$XSMASTERAPPNAME.calm-api.testplans.read",
      "$XSMASTERAPPNAME.calm-api.lib.read", "$XSMASTERAPPNAME.calm-api.landscape.read",
      "$XSMASTERAPPNAME.calm-api.bsm.read",
      "$XSMASTERAPPNAME.calm-api.analytics.read", "$XSMASTERAPPNAME.calm-api.analytics.providers.read",
      "$XSMASTERAPPNAME.calm-api.defects.read", "$XSMASTERAPPNAME.calm-api.defects.personal.read",
      "$XSMASTERAPPNAME.calm-api.requirements.read", "$XSMASTERAPPNAME.calm-api.requirements.personal.read",
      "$XSMASTERAPPNAME.calm-api.tests.read",
      "$XSMASTERAPPNAME.calm-api.documents.write", "$XSMASTERAPPNAME.calm-api.features.write",
      "$XSMASTERAPPNAME.calm-api.tasks.write", "$XSMASTERAPPNAME.calm-api.testcases.write",
      "$XSMASTERAPPNAME.calm-api.lib.write"
    ]
  }
}
```

Leave out the `.write` scopes for a read-only deployment. Add the operations scopes from the table
above for the operations analytics providers, and `calm-api.landscape.access-control.admin` for
access control lists.

Grant only what the deployment should expose: every caller of calmcp sees what these scopes allow.
The write scopes are listed under [Write access](write-access.md#write-access-opt-in). The full scope list is in
SAP's *API Guide for SAP Cloud ALM*, section "API Scopes".
