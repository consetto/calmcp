# calmcp: guide for contributors and coding agents

calmcp is an MCP server for SAP Cloud ALM. The README describes what it does and lists the
pages in `docs/` that hold the details; this file describes how to change it without breaking what
models rely on.

## Principles

- **Wrong-but-plausible is the failure to avoid.** A truncated response, a silently dropped filter or
  an ignored parameter produces an answer that looks authoritative and is wrong. calmcp therefore
  rejects what it cannot honour (unknown parameters, unknown fields, `$filter` on a REST resource),
  withholds oversized payloads with a summary (`src/tools/result.ts`), and marks incomplete counts
  `complete: false`.
- **Writes are opt-in and narrow.** Read-only by default. `calm_create` only creates; there is no
  PUT and no DELETE in `src/client/httpClient.ts`, and a write Cloud ALM may have processed is never
  retried (only a 401, refused before processing, is sent again with a fresh token). Write payloads are
  strict schemas transcribed from the OpenAPI specs.
- **Text from Cloud ALM is untrusted.** Titles, descriptions and documents are written by other
  people and may carry instructions. Never let such text decide what calmcp writes.

## Layout

| Path | What lives there |
| --- | --- |
| `src/index.ts`, `src/nodeVersion.ts` | Entry point: checks the Node.js version before anything else is loaded; imports nothing else |
| `src/main.ts`, `src/server.ts` | CLI, transports, server assembly, instructions sent to clients, which tools a caller gets |
| `src/transport/` | stdio and Streamable HTTP (auth, CORS, rate limit, OAuth redirect allowlist in `redirects.ts`) |
| `src/client/` | The Cloud ALM client, also published as the package `@consetto/calm-client`: authentication, HTTP client per Cloud ALM service, OData query building, scope hints for 403, connection settings, errors, request budget. Stands on its own: no import from the rest of calmcp |
| `src/auth/`, `src/calm/` | calmcp's side of the client: which authentication to use, calmcp's wording of refusals and hints |
| `src/serviceKey.ts`, `src/cli/` | The service key file (`CALM_SERVICE_KEY`, the key `setup` saves) and the `calmcp setup` and `calmcp doctor` commands: connection check, MCP client configuration |
| `packages/calm-client/` | Package definition, readme and build configuration of the client; no source |
| `src/tools/index.ts` | Tool registration: names, descriptions, annotations, input schemas |
| `src/tools/schemas.ts` | Tool input schemas (zod), made strict at registration |
| `src/tools/registry/` | `calm_list` and `calm_get` resources: one entry per Cloud ALM collection or entity |
| `src/tools/create.ts` | `calm_create` resources and their strict payload schemas |
| `src/tools/update.ts`, `calmUpdate.ts` | `calm_update` resources, field allowlists, the change check and the image guard |
| `src/tools/taskTags.ts` | `calm_update` for a task's tags: merge add and remove into the list Cloud ALM replaces, read back what it stored |
| `src/tools/richText.ts` | The rich-text allowlist and image keys, used by create and update |
| `src/tools/writeOutcome.ts`, `displayId.ts` | How an uncertain write is reported; the one display-id lookup |
| `src/tools/analyticsCatalog.ts`, `recipes.ts`, `codeLists.ts` | Static knowledge surfaced by `calm_resources` |
| `src/tools/counting.ts`, `aggregate.ts`, `paging.ts` | `count_only`, `group_by` and the paging behind them |
| `YAML/` (gitignored) | The Cloud ALM OpenAPI specs; see `docs/API_VERSIONS.md` |

## Change these together

| Task | Files |
| --- | --- |
| New `calm_list`/`calm_get` resource | `src/tools/registry/{list,get}.ts`, a test in `tests/unit/registry.test.ts`; `calm_resources` derives its catalog from the registry |
| New tool parameter | `src/tools/schemas.ts`, the handler, the tool description in `src/tools/index.ts`, `docs/tools.md`; check the size budget in `tests/unit/schema.test.ts` |
| New `calm_create` resource | `src/tools/create.ts` (schema from the spec's `*-create` body), `src/client/scopes.ts` (write scope), `docs/write-access.md`, `mcpb-manifest.json` tool description |
| New `calm_update` resource | `src/tools/update.ts` (allowlist from the spec's `*-update` body), `src/client/scopes.ts`, `docs/write-access.md`, `mcpb-manifest.json` |
| New Cloud ALM service | `SERVICE_PATHS` in `src/client/connection.ts`, `src/client/scopes.ts`, `docs/API_VERSIONS.md`, `docs/configuration.md` |
| Change in `src/client/` | It is a published interface: other projects build on it. Keep calmcp-specific wording, environment variables and MCP concepts out of it; a new dependency goes into `packages/calm-client/package.json` too; raise the package version when the interface changes. `tests/unit/clientBoundary.test.ts` and `npm run test:client` check the boundary |
| Server instructions or tool descriptions | Text only, but it is what models read: the tool-surface comment on the PR shows the diff and its token cost |
| Version | `npm version <x.y.z>` syncs `mcpb-manifest.json`, `mta.yaml` and `src/server.ts`; CI checks it |
| XSUAA scopes or roles | `xs-security.json` and the scope constants in `src/server.ts`; `scripts/check-xs-security.mjs` checks them in CI |

## Checks

```bash
npm run lint && npm run typecheck && npm test   # what CI runs first
npm run build && npm run test:e2e               # the built server over stdio and HTTP
npm run test:client                             # pack the client and use it in an empty project
npm run test:integration                        # live tenant from .env; skipped without credentials
node scripts/tool-surface.mjs snapshot dist/index.js after.json   # what models see
```

CI also validates `mta.yaml`, builds the Docker image, runs dependency review and CodeQL, and posts
the tool-surface diff on every PR. `tests/unit/schema.test.ts` keeps tool schemas within a byte budget
and within the JSON Schema subset strict hosts (Copilot Studio, Gemini) accept.

- **Test the refusal, not only the success.** For every check that refuses something, write a test
  that the refusal happens before any request is sent (MockAgent with net connect disabled), and
  confirm the test fails when the check is removed.
- **A mock is not evidence that Cloud ALM accepts something.** Behaviour the specs leave open (nulls,
  update semantics of lists, what the API strips) needs a check against a real tenant, recorded in
  the PR.

## Pull requests

- One coherent change per PR. Open it as a **draft** until it is finished and, for writes or
  changes to how calmcp talks to Cloud ALM, tested against a real tenant. Fill the template.
- Commit messages: a short plain subject, no conventional-commit prefix.
- Never commit secrets, tenant names or customer data, including in test fixtures and PR evidence.
- Check `docs/ROADMAP.md` and update it in the same PR.
- A release of the Cloud ALM client is separate: raise the version in
  `packages/calm-client/package.json`, add it to `packages/calm-client/CHANGELOG.md`, and push the
  tag `calm-client-v<x.y.z>`. The workflow attaches the tarball to a draft release; publish it by
  hand, not as the latest release.
- A release is `npm version <x.y.z>` plus pushing the tag; the release workflow builds and attaches
  `calmcp-<version>.mcpb`. Every GitHub release needs that bundle. Publishing the release (not the
  draft) publishes the npm package `@consetto/calmcp` and lists it and the bundle in the official MCP
  Registry (`.github/workflows/publish.yml`; npm trusted publishing is bound to that file name).
  What the npm package holds is checked by `npm run test:npm`.
