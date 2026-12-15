# Connecting calmcp to Microsoft Copilot Studio

The standard way to consume calmcp is from an MCP-capable AI tool where a **BTP user signs in
interactively** (see the [Endpoint authentication](../README.md#endpoint-authentication-http-transport)
section of the README). Microsoft Copilot Studio is different: it is a non-interactive, server-to-server
caller, so it uses a **static API key** instead of a per-user login.

> API-key access authenticates the *caller* (the Copilot Studio agent), not an end user. Every request
> still reads SAP Cloud ALM as the bound Destination's technical identity, so there is no per-user data
> filtering. The interactive OAuth path identifies the user to calmcp (role collections, audit log),
> but Cloud ALM data is still read with the same technical identity.

## Prerequisites

- calmcp deployed to SAP BTP Cloud Foundry (see [Deploy to SAP BTP Cloud Foundry](../README.md#deploy-to-sap-btp-cloud-foundry)).
- The Cloud ALM **destination** configured (see [Configure the destination](../README.md#configure-the-destination)).

## Steps

1. **Set an API key** on the deployed app and restart:

   ```bash
   cf set-env calmcp-srv CALM_HTTP_API_KEY "$(openssl rand -base64 48)"
   cf restart calmcp-srv
   ```

   This protects `/mcp` with a shared secret. It coexists with XSUAA OAuth, so interactive clients
   (Claude Desktop, Cursor, VS Code) keep working on the same endpoint. `cf restart` is enough for an
   environment change; `restage` (a rebuild of the droplet) is not needed.

   The command above never prints the generated key. Read it back from the app environment:

   ```bash
   cf env calmcp-srv | grep CALM_HTTP_API_KEY
   ```

   `cf env` also prints the bound services' credentials, so do not paste its full output anywhere.

2. **Create a custom connector** in Power Platform (Power Apps or Power Automate, then Custom
   connectors, then New, then Import an OpenAPI file). Import
   [`copilot-studio/calmcp-connector.json`](../copilot-studio/calmcp-connector.json) from this repo.
   Before importing, edit its `host` to your Cloud Foundry route, for example
   `calmcp-srv-<suffix>.cfapps.eu10.hana.ondemand.com`.

3. **Create the connection.** The connector uses API-key authentication with the `Authorization`
   header. When prompted for the key, enter the full header value including the scheme:

   ```
   Bearer <your-key>
   ```

4. **Add the connector to your agent** in Copilot Studio (Tools, then Add a tool, then the custom
   connector) and call calmcp. The four tools are `calm_list`, `calm_get`, `calm_analytics`, and
   `calm_resources`. `calm_create` and `calm_update` are never offered to API-key callers.

## Verify

```bash
ROUTE=https://calmcp-srv-<suffix>.cfapps.eu10.hana.ondemand.com
# Without the key -> 401
curl -s -o /dev/null -w "%{http_code}\n" -X POST "$ROUTE/mcp" \
  -H "Content-Type: application/json" -d '{"jsonrpc":"2.0","id":1,"method":"tools/list"}'
# With the key -> 200 and the four tool names
curl -s -X POST "$ROUTE/mcp" \
  -H "Authorization: Bearer <your-key>" \
  -H "Content-Type: application/json" \
  -H "Accept: application/json, text/event-stream" \
  -d '{"jsonrpc":"2.0","id":1,"method":"tools/list","params":{}}' \
  | sed 's/^data: //' | grep -o '"name":"calm_[a-z]*"'
```

Note that `GET /mcp` answers `405`: the transport runs in stateless mode, which the MCP specification
allows. That is not a fault, and the connector needs only the single `POST` operation.

## After a calmcp upgrade: refresh the tool list

The connector carries no tool definitions: it is a single `POST /mcp` operation marked
`x-ms-agentic-protocol`, and Copilot Studio discovers the tools over MCP at design time. So the
connector never needs re-importing, and the connection and its key are unaffected by a redeploy.

Copilot Studio does cache that discovery, including each tool's input schema. An upgrade that adds
a tool **or a parameter** therefore stays invisible until the tool list is refreshed: remove the
MCP server from the agent's Tools and add it again (some versions offer a Refresh action on the
tool instead). Topics, instructions and other tools are unaffected.

Purely behavioural changes need none of this. The response-size cap and the recipes returned by
`calm_resources`, for instance, take effect as soon as the new build is running.

Verify what the agent can currently see with the `tools/list` call above, and compare the parameter
names against the release you deployed.

## Troubleshooting

**The agent says the response was truncated, or it counted records by listing them.** That is the
symptom of a query that returned every matching record. Instruct the agent to use `count_only: true`
for a total and `group_by: "<field>"` for a breakdown, and to pass `fields` whenever it does need
the records. If the agent has no such parameters, its cached tool list predates them; refresh it as
described above. calmcp itself will no longer hand over an oversized payload: past
`CALM_MAX_RESPONSE_BYTES` it returns a summary telling the agent how to narrow the query.

**Copilot Studio shows "No tools found" while the connection is green.** Power Platform does not call
the server when a connection is saved, so green only means a value was stored. Run the `tools/list`
check above to see what the endpoint really answers. A `401` points at the key (the connection value
must include the `Bearer ` prefix), a `406` means the client sent `Accept: application/json` without
`text/event-stream`. After fixing the cause, remove the MCP server from the agent's Tools and add it
again, because the failed discovery is cached.

## Rotate or revoke the key

- **Rotate:** set a new `CALM_HTTP_API_KEY`, `cf restart`, then update the Copilot Studio connection.
  The key of an existing connection cannot be edited, so delete it and create a new one.
- **Revoke:** clear `CALM_HTTP_API_KEY` and restart. If XSUAA is still bound, `/mcp` remains protected
  by OAuth; with neither, the app refuses to start.

## Notes

- The built-in Copilot Studio MCP wizard (OAuth 2.0 dynamic discovery) is an alternative to the custom
  connector but is still rolling out per tenant and region, and needs extra OAuth handling on the
  server side. The API-key custom connector above is the reliable path today. To use OAuth anyway,
  set `CALM_OAUTH_REDIRECT_PATTERNS` to your connector's exact redirect URI
  (`https://global.consent.azure-apim.net/redirect/<connector>`, shown on the connector's Security
  tab). Since 1.4.0 calmcp no longer admits every Power Platform connector by default.
