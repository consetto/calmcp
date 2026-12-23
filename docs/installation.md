# Install the SAP Cloud ALM MCP server on your computer

[Back to the README](../README.md)

For a shared server for a team, see [Deploy to SAP BTP Cloud Foundry](deploy-btp.md).

## Install in Claude Desktop: one-click (`.mcpb`)

The simplest path for a single developer: install calmcp as a Claude Desktop extension.

1. Download the latest `calmcp-<version>.mcpb` from the [latest release](https://github.com/consetto/calmcp/releases/latest) (or build it locally, see
   below).
2. Double-click it, or open **Claude Desktop → Settings → Extensions** and drag the file in.
3. Claude prompts for your Cloud ALM connection. **Tenant**, **Region**, **Client ID** and
   **Client Secret** are required (the secret is stored in your OS keychain). To use the SAP
   Business Accelerator Hub sandbox instead, turn on **Use Sandbox** and supply a **Sandbox API
   Key**. **Debug Logging** and **Request Timeout** are optional. Fill them in and enable the
   extension.
4. Ask Claude: *"Using the SAP Cloud ALM tools, how many open defects are there per project?"* It
   should call `calm_analytics` with `group_by`.

**What the bundle is:** a pure-JS, cross-platform (macOS / Windows / Linux) build of the stdio
server packaged with its dependencies. calmcp has no native modules, so one bundle runs
everywhere. It is **read-only** unless you switch on **Write Access** or **Update Access** in the extension
settings (see [Write access](write-access.md#write-access-opt-in) and [Update access](write-access.md#update-access-opt-in)). For several users, or over HTTP, build the
image from the [`Dockerfile`](../Dockerfile) or [deploy to Cloud Foundry](deploy-btp.md).

### Build the bundle locally

```bash
npm run build:mcpb        # → calmcp-<version>.mcpb in the repo root
```

This compiles `dist/`, installs production dependencies, then validates and packs the bundle with
the pinned [`@anthropic-ai/mcpb`](https://github.com/modelcontextprotocol/mcpb) CLI. The form Claude Desktop
shows is defined in [`mcpb-manifest.json`](../mcpb-manifest.json); keep its `version` in sync with
`package.json` (the build fails if they differ).

> Prefer to hand-edit JSON? Use the `claude_desktop_config.json` snippet under
> [Run over stdio](development.md#run-over-stdio-local-mcp-clients): that path also supports sandbox-only setups.

## Install with npx (any local MCP client)

calmcp is on npm as [`@consetto/calmcp`](https://www.npmjs.com/package/@consetto/calmcp) and needs
[Node.js 22.19](https://nodejs.org) or later. You need a service key of the *SAP Cloud ALM API*
service instance: the JSON file SAP BTP gives you when you create a service key for the instance
(its scopes: [Cloud ALM API scopes](configuration.md#cloud-alm-api-scopes)). Then run:

```bash
npx -y @consetto/calmcp setup
```

`setup` asks for the key file (it offers service keys downloaded in the last two weeks), checks it
against Cloud ALM (a token, its scopes, one read of the project list) and only then saves it,
readable only by you, in `~/.config/calmcp/service-key.json` (`%APPDATA%\calmcp` on Windows). It
then offers to add calmcp to the MCP clients it finds: Claude Code, Codex, Cursor, Claude Desktop
and VS Code. Each gets the same entry, `npx -y @consetto/calmcp`, without settings: calmcp reads the saved
key, so no client configuration holds the secret. An entry named calmcp that a client already has
is left as it is, and a configuration file with comments is not rewritten: setup prints the entry
to add instead.

```bash
npx -y @consetto/calmcp setup ~/Downloads/key.json --client claude-code,cursor   # ask nothing
npx -y @consetto/calmcp doctor   # Node.js, the saved key, token, scopes, one read, which clients have calmcp
```

Run `setup` again after the key changes. After it saved the key, these buttons add calmcp to
Cursor and VS Code:

[![Install in Cursor](https://cursor.com/deeplink/mcp-install-dark.svg)](https://cursor.com/install-mcp?name=calmcp&config=eyJjb21tYW5kIjoibnB4IiwiYXJncyI6WyIteSIsIkBjb25zZXR0by9jYWxtY3AiXX0=)
[![Install in VS Code](https://img.shields.io/badge/VS_Code-Install_calmcp-0098FF?style=flat-square&logo=visualstudiocode&logoColor=white)](https://vscode.dev/redirect?url=vscode%3Amcp%2Finstall%3F%257B%2522name%2522%253A%2522calmcp%2522%252C%2522command%2522%253A%2522npx%2522%252C%2522args%2522%253A%255B%2522-y%2522%252C%2522%2540consetto%252Fcalmcp%2522%255D%257D)

calmcp stays read-only. Add `CALM_WRITE_ENABLED` or `CALM_UPDATE_ENABLED` to a client's calmcp
entry only if the assistant there may create or change objects.

### Without setup

Instead of the saved key, a client entry can name the key file with `CALM_SERVICE_KEY`, or pass
the connection in four variables: tenant subdomain and region of your Cloud ALM tenant, and the
client id and secret from the service key.

**Claude Code**

```bash
claude mcp add calmcp \
  -e CALM_TENANT=<tenant> -e CALM_REGION=<region> \
  -e CALM_CLIENT_ID=<client id> -e CALM_CLIENT_SECRET=<client secret> \
  -- npx -y @consetto/calmcp
```

**Codex**

```bash
codex mcp add calmcp \
  --env CALM_TENANT=<tenant> --env CALM_REGION=<region> \
  --env CALM_CLIENT_ID=<client id> --env CALM_CLIENT_SECRET=<client secret> \
  -- npx -y @consetto/calmcp
```

**Cursor** (`~/.cursor/mcp.json`), **Claude Desktop** (`claude_desktop_config.json`) and others:

```json
{
  "mcpServers": {
    "calmcp": {
      "command": "npx",
      "args": ["-y", "@consetto/calmcp"],
      "env": {
        "CALM_TENANT": "<tenant>",
        "CALM_REGION": "<region>",
        "CALM_CLIENT_ID": "<client id>",
        "CALM_CLIENT_SECRET": "<client secret>"
      }
    }
  }
}
```

**VS Code** (`.vscode/mcp.json`; VS Code asks for the secret and keeps it out of the file):

```json
{
  "inputs": [
    { "id": "calm-secret", "type": "promptString", "description": "Cloud ALM client secret", "password": true }
  ],
  "servers": {
    "calmcp": {
      "command": "npx",
      "args": ["-y", "@consetto/calmcp"],
      "env": {
        "CALM_TENANT": "<tenant>",
        "CALM_REGION": "<region>",
        "CALM_CLIENT_ID": "<client id>",
        "CALM_CLIENT_SECRET": "${input:calm-secret}"
      }
    }
  }
}
```

To try calmcp without a tenant, set `CALM_SANDBOX=true` and `CALM_API_KEY=<your SAP Business
Accelerator Hub API key>` instead of the four connection variables. `npx -y @consetto/calmcp@<version>` pins
a version; without one, npx asks npm for the newest version at each start.
