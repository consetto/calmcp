# Developing calmcp

[Back to the README](../README.md)

[AGENTS.md](../AGENTS.md) explains how the code is built and which files change together.

## Local development

```bash
npm install
npm run build
npm test          # unit tests (mocked HTTP)
npm run lint      # biome
```

### Run over stdio (local MCP clients)

```bash
CALM_SANDBOX=true CALM_API_KEY=<key> node dist/index.js
node dist/index.js --dotenv /absolute/path/to/.env   # or the settings from an env file
```

calmcp reads an env file only when `--dotenv` names it. A `.env` in the working directory is not
read on its own: an MCP client often starts a server in the folder of the project you have open,
and a file in someone else's repository must not be able to switch on writes. Variables that are
already set win over the file.

Example client config (Claude Desktop):

```json
{
  "mcpServers": {
    "calmcp": {
      "command": "node",
      "args": ["/absolute/path/to/calmcp/dist/index.js"],
      "env": { "CALM_SANDBOX": "true", "CALM_API_KEY": "<key>" }
    }
  }
}
```

### Run over HTTP

```bash
# without XSUAA or an API key the endpoint is open, so it listens on 127.0.0.1 only
CALM_HTTP_ALLOW_UNAUTHENTICATED=true CALM_SANDBOX=true CALM_API_KEY=<key> PORT=8080 node dist/index.js --http
curl http://localhost:8080/health
# MCP endpoint: POST http://localhost:8080/mcp
```

## Testing

```bash
npm test                 # unit (mocked HTTP via undici MockAgent)
npm run typecheck        # type-check src and tests (Vitest itself does not)
npm run test:integration # live backend from .env; skipped without credentials
                         # CALM_TEST_PROJECT_ID=<uuid> adds the project-scoped checks
npm run build && npm run test:e2e   # real MCP calls over stdio and HTTP
npm run test:client      # pack the Cloud ALM client and use it in an empty project
npm run test:npm         # pack calmcp, install it and start the installed binary
```

Pushes to `main` and every pull request run `npm ci`, the dependency audit, the version check,
lint, the type-check, unit tests, the build, the e2e tests and the checks of the two npm packages
on Node 22 and 24 ([`.github/workflows/ci.yml`](../.github/workflows/ci.yml)).
`npm ci` installs strictly from the lockfile, so a stale local `node_modules` can never be mistaken
for a real failure again. The same workflow validates `mta.yaml` with `mbt`, checks that
`xs-security.json` still defines the scopes the code requires
([`scripts/check-xs-security.mjs`](../scripts/check-xs-security.mjs)), and builds the Docker image and
checks that it answers `/health`. Pull requests also get a
[dependency review](../.github/workflows/dependency-review.yml) that fails on a new dependency with a
high-severity vulnerability or a GPL-family license. None of these needs credentials. Dependabot
opens grouped update PRs for npm and GitHub Actions weekly.

Every pull request also gets a **tool surface** comment
([`.github/workflows/tool-surface.yml`](../.github/workflows/tool-surface.yml)): the server
instructions and each tool's description, annotations and input schema as a model sees them,
diffed against `main` sentence by sentence, with sizes. A PR that changes none of it gets no
comment. To compare two builds locally:

```bash
node scripts/tool-surface.mjs snapshot dist/index.js after.json
node scripts/tool-surface.mjs diff before.json after.json
```

## The Cloud ALM client as a package

The part of calmcp that talks to Cloud ALM (`src/client`) is also packed as
[`@consetto/calm-client`](../packages/calm-client/README.md), for other projects that need the same
client without the MCP server. `npm run build:client` builds the tarball; each version is attached
to a release tagged `calm-client-v<version>`.
