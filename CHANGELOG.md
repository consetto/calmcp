# Changelog

calmcp follows [semantic versioning](https://semver.org) from 1.0 on; the README section
"Versioning and stability" says what counts as the public interface. Releases before 1.0 are
described on the [GitHub releases page](https://github.com/consetto/calmcp/releases).

## 1.3.2

The Claude Desktop extension starts again.

### Fixed

- The Claude Desktop extension did not start: Claude Desktop showed "Server disconnected"
  ([#113](https://github.com/consetto/calmcp/issues/113)). Claude Desktop runs an extension with
  the Node.js inside its Electron app, and the command-line parser then took the path of calmcp's
  own script for an argument and stopped with "too many arguments". calmcp now always reads its
  arguments the way Node.js passes them. Affected 1.2.0 and 1.3.1; started with `node` or `npx`,
  calmcp was not affected.
- On a Node.js older than 22.19, calmcp crashed at startup inside its HTTP library (undici 8 needs
  zlib's zstd, which Node.js 22.15 added, and declares 22.19) with a `TypeError` that did not say
  why. calmcp now checks the version before loading anything else and names the one it needs. The
  bundle declares `compatibility.runtimes.node: >=22.19.0`, package.json `engines` says
  `>=22.19.0` instead of `>=22`, and `calmcp doctor` checks the same.

## 1.3.1

calmcp is on npm and in the official MCP Registry, and sets itself up: `npx -y @consetto/calmcp setup`.
Existing configurations keep working unchanged. 1.3.0 was tagged but not released: npm refused
the package name `calmcp` as too similar to an existing package.

### Added

- **npm package `@consetto/calmcp`**: any local MCP client starts calmcp with `npx -y @consetto/calmcp`. Published
  from GitHub Actions with npm trusted publishing and provenance.
- **`calmcp setup`** checks a service key of the SAP Cloud ALM API instance (a token, its scopes,
  one read of the project list) and only then saves it, readable only by you, to
  `~/.config/calmcp/service-key.json` (`%APPDATA%\calmcp` on Windows, `CALM_CONFIG_DIR` to
  choose). It then adds calmcp to Claude Code, Codex, Cursor, Claude Desktop and VS Code as
  `npx -y @consetto/calmcp`, without settings, so no client configuration holds the secret. An entry named
  calmcp that a client already has is kept, and a configuration file with comments is not
  rewritten. `--client` and `--no-input` for unattended runs.
- **`calmcp doctor`** checks Node.js, where the connection comes from, token, scopes, one read
  and which clients have calmcp, and names the step that fails.
- **`CALM_SERVICE_KEY`** names a service key file instead of the four OAuth2 variables. It cannot
  be combined with them, `CALM_AUTH_REGION`, `CALM_DESTINATION_NAME` or `CALM_SANDBOX`. calmcp
  takes only tenant and regions from the key's URLs and refuses a key whose URLs are not SAP's
  token and Cloud ALM hosts.
- When nothing configures the connection, the server uses the key `setup` saved. With no key
  either, it says to run setup instead of "Missing required field: tenant".
- **MCP Registry**: each published release is listed as `io.github.consetto/calmcp`, with the npm
  package and the Claude Desktop bundle.

### Documentation

- README: what calmcp does and a quick start come first; install with `npx`, `setup` and
  install buttons for Cursor and VS Code.

### Security

- `node-forge` 1.4.4 by a lockfile update, for GHSA-w73w-hhm4-q25p (low): a multi-prime RSA
  private key is read as a two-prime key, and signatures made with it reveal a factor of the
  modulus. calmcp does not reach that code: the library comes in through the SAP Cloud SDK, which
  uses it only to convert a Java keystore of a BTP destination to PEM; forge signs nothing there.

## 1.2.0

Security hardening, and the Cloud ALM client as a package of its own. Two changes can stop an
existing setup from starting; check them before updating:

- calmcp started next to a `.env` that it relied on: add `--dotenv .env` (or an absolute path).
- `CALM_HTTP_API_KEY` shorter than 32 characters: set a new key (`openssl rand -base64 48`) and
  update the clients that send it.

Both are described under Security.

### Security

- A `.env` file in the working directory is no longer read on its own. An MCP client often starts
  a stdio server in the folder of the project a user has open, so a `.env` in someone else's
  repository could set whatever the client had left unset, `CALM_WRITE_ENABLED` and
  `CALM_UPDATE_ENABLED` among them (reproduced: the write tools appeared). **If you start calmcp
  next to a `.env` and rely on it, add `--dotenv .env`** (or an absolute path); calmcp says so
  when it cannot start and finds an unread `.env`. Settings passed by the MCP client, the MCPB
  bundle, Docker or Cloud Foundry are not affected.
- `CALM_HTTP_API_KEY` must have at least 32 characters. A shorter key, such as `test`, started a
  server that looked protected; it now stops at startup with a message that gives the length and
  how to generate a key. **A deployment with a shorter key does not start after this update:** set
  a new one first (`openssl rand -base64 48`) and update the clients that send it. An unfilled
  `${user_config.…}` placeholder is read as no key instead of being used as the key.
- Rich text with `data-mce-*` attributes is refused. These belong to Cloud ALM's editor, which
  keeps the original `src`, `href` and `style` of an element in them and writes them back on save,
  so a value there could have replaced the attribute calmcp checked once a user edited the object.
  Cloud ALM's server removes them today; calmcp no longer relies on that. Other `data-` attributes
  are still accepted.
- A redirect is no longer followed. Until now calmcp went wherever a redirect pointed and reported
  that answer; on a redirect to another host the sandbox API key and the headers of a BTP
  destination would have gone along, and a 307 or 308 would have sent a write there a second
  time. A redirect is now an `UPSTREAM_ERROR` that names the host it pointed to, and for a write
  the result says the outcome is unknown. Cloud ALM's API does not redirect (every read resource
  and analytics provider checked on a tenant), so nothing changes in normal operation.
- `node-forge` 1.4.3 by a lockfile update, for four advisories in its TLS client, `forge.http` and
  Ed25519 code (GHSA-j8rw-jp99-435v, GHSA-6cv4-p8m7-4r25, GHSA-w4xr-hqv8-ch44,
  GHSA-6889-vf6x-f3g5). calmcp does not reach that code: the library comes in through the SAP
  Cloud SDK, which uses it only to read a Java keystore of a BTP destination.
- `hono` 4.13.18 and `@hono/node-server` 2.1.8 by a lockfile update, for seven advisories in
  Hono's router, `mount()`, `csrf()`, form validator and `css` helper and in the node server's
  path parsing and WebSocket upgrade (GHSA-h7mg-cq63-vhpq, GHSA-4h7h-rv7c-7m2v,
  GHSA-3gg2-335m-rxc6, GHSA-4m76-xfj5-7975, GHSA-46wx-v44x-9hh2, GHSA-jpvv-r467-5p4w,
  GHSA-qv5m-9pm6-hqp3). calmcp does not reach that code: the MCP SDK uses one function of the
  node server to convert a request, behind calmcp's own Express routing and bearer check.
- `cross-spawn` 7.1.2 by a lockfile update, for three advisories about command and argument
  injection on Windows when a batch file is spawned (GHSA-ghv9-86vm-4v8m, GHSA-m6qr-m48x-3xhh,
  GHSA-w3gc-668g-rf8f). calmcp does not reach that code: the library comes in through the MCP SDK,
  which uses it only in its stdio client, to start a server; calmcp is the server.

### Added

- The Cloud ALM client that calmcp is built on is now also a package of its own,
  `@consetto/calm-client`, for other projects that talk to Cloud ALM: authentication, the HTTP
  client per service, OData query building, the error types and the connection settings. Its
  source moved to `src/client`; `npm run build:client` packs it. calmcp behaves as before: its
  tests pass unchanged, and what models see (tools, descriptions, messages) is identical.
- The client can limit how fast it sends requests (`RequestBudget`, at most a given number of
  requests in any window of a given length), so that a host can stay within a share of the
  tenant's 500 requests per 5 seconds. calmcp itself does not set a limit yet.
- `--dotenv <path>` reads settings from an env file. Variables that are already set keep their
  value, and a file that cannot be read stops the server.

### Dependencies

- `undici` 8.14.0, the HTTP client calmcp talks to Cloud ALM with (no advisory). Other runtime
  and development dependencies are raised to their latest patch releases.

### Documentation

- The README no longer calls it a limitation that a feature description with images cannot be
  changed. Cloud ALM answered such a change with a 500 until November 2026; on a test tenant it
  has been stored since (2026-11-12 and 2026-11-25), with every image kept and with one removed
  through `remove_images`. The README says what to expect from a tenant that still refuses.

## 1.1.0

Tags of tasks and requirement assignments, stricter handling of what calmcp cannot honour
(configuration values, `rest_filters` keys), and hardening of the HTTP transport and the rich-text
check after a security review.

### Added

- `calm_update` takes a second resource, `task_tags`: add tags to and remove tags from a task of
  any type (project task, user story, defect, requirement, sub-task, risk), with
  `changes: { add: [...], remove: [...] }`. The task's other tags stay; a tag that does not exist
  yet is created. Needs `CALM_UPDATE_ENABLED=true` and the `calm-api.tasks.write` scope. See the
  README, "Tags of a task".
- `calm_create` takes `task_requirement_link`: assign an existing project task or user story to
  a requirement of the same project. calmcp reads both first and refuses anything else, a second
  requirement for a task, and a repeat. The README, "Write access", also says how to create a task
  already assigned (the requirement as `parentId`).
- Creating a task with a requirement as `parentId` answers with `requirement: { linked: true }`.
  Cloud ALM stores that link as a relation and leaves `parentId` null, so 1.0.0 reported
  `parentId` under `storedDiffersFromSent` although the link existed. calmcp now reads the new
  task's relations and says what they show: linked, not linked (with the call that links it), or
  unknown. A sub-task, whose parent Cloud ALM keeps in `parentId`, is reported as before.
- `calm_resources` says how to read the tasks of a requirement and the requirement of a task
  (`task_relations`, types `0` and `10`), with two new recipes.
- `expected_modified_at` of `calm_update` is optional in the tool schema. `feature` still requires
  it and refuses a call without it; `task_tags` refuses a call with it.

### Behaviour changes

- `calm_list` refuses a `rest_filters` key that the endpoint does not take, naming the accepted
  keys and the right spelling of one that differs only in case. Cloud ALM ignores an unknown key
  and answers with the unfiltered list (`objecttype=BusinessService` on `landscape_objects`
  returned every object), so a misspelled filter looked applied. `calm_resources` lists the
  accepted keys of each resource as `restFilters`.
- Configuration is checked at startup. A malformed or out-of-range number (`CALM_TIMEOUT_SECONDS=0`,
  `CALM_MAX_RESPONSE_BYTES=100kb`, `PORT=99999`), a switch that is neither true nor false
  (`CALM_WRITE_ENABLED=ture`) and an unknown `CALM_TRANSPORT` now stop calmcp with a message naming
  the variable. Before, a number fell back to its default, a switch read as false and an unknown
  transport started stdio. `CALM_TRANSPORT` and `CALM_HTTP_ALLOW_UNAUTHENTICATED` now accept the same
  spellings as the other switches (`HTTP`, `1`, `yes`). A deployment with such a value stops
  starting after the upgrade; that is intended.
- With XSUAA bound and no `CALM_DCR_SIGNING_SECRET`, calmcp logs a warning that client
  registrations are lost when the XSUAA client secret rotates.

### Security

- Rich text is checked in linear time. One `calm_create` or `calm_update` call with a `<` or `=`
  followed by a long run of spaces took minutes and stalled the server for every caller. The
  summary of an upstream error body is bounded the same way.
- HTTP transport: the rate limit and the bearer check now come before a request body is parsed, a
  request whose body fails to parse counts towards the rate limit, and a compressed request body
  is refused with 415 instead of being inflated. A caller without a valid token gets 401 where a
  malformed body used to give 400.

### Fixes

- Tenants in `eu10-004` can sign in with tenant and region. calmcp requested the token from
  `authentication.eu10-004.hana.ondemand.com`, which does not exist; it now uses the region without
  its data-centre suffix (`authentication.eu10`). `CALM_AUTH_REGION` overrides the token host region.
- BTP destination: after Cloud ALM refused a token (401), for example after the client secret was
  rotated, calmcp kept getting the refused token from the Cloud SDK's destination cache, which does
  not store an uncached lookup. Every later request was refused once before its retry, and of
  several requests refused at the same time only one was sure to retry with a fresh token. calmcp
  now remembers the refused token, fetches the destination afresh once for all waiting requests,
  and uses the fresh token until it expires.
- A browser-based MCP client (listed in `CALM_CORS_ORIGINS`) can call the server after
  `initialize`: CORS now allows the `mcp-protocol-version` header.

## 1.0.0

The first stable release. It settles the parameter names before semver locks them, adds links
between existing objects, and hardens how calmcp reads from Cloud ALM and how it reports writes.

### Breaking changes

| 0.9 | 1.0 | Note |
| --- | --- | --- |
| `limit`, `offset` (REST resources) | `top`, `skip` | One paging pair for every resource; calmcp translates it for each service. `nextPage` is always `{ skip }`. |
| `filters` | `rest_filters` | Query parameters of `landscape_objects`, `landscape_access_control_lists`, `bsm_events`. |
| `count` | `with_count` | Total alongside the records; `count_only` is unchanged. |

A call with an old name is refused before anything is sent, and the message names the new one
("'limit' is now 'top'").

Other changes a client may notice:

- `calm_create` and `calm_update` called with the write switch off answer `CONFIG` instead of
  `INVALID_ARGUMENT` (#59).
- Rich text is checked against an allowlist of elements, attributes and URL schemes instead of a
  blocklist, so HTML outside it is refused (#55). HTML from the Cloud ALM editor passes.
- A create or update that times out or gets a 408 or 5xx answers `retryable: false` and says it may
  or may not have been applied; the audit entry carries `outcome: "unknown"` (#54).
- A REST list without `top` asks for 500 records and announces a full page with `nextPage`; before,
  the service's own default (100 for landscape objects) came back with no hint of more.
- `top`, `skip`, `select` and `with_count` next to `count_only`/`group_by`, and paging keys inside
  `rest_filters`, are refused instead of ignored.
- An id that is neither a uuid nor a display id is refused before any lookup.
- Tool results are compact JSON (no indentation), about a third smaller.
- A Cloud ALM page that is neither an array, `{ value }` nor `{ Resources }` is `UPSTREAM_ERROR`
  instead of being read as empty (#58). A Cloud ALM answer over 8 MB is `RESPONSE_TOO_LARGE` (#57).

### Features

- **Links between existing objects** in `calm_create`: `task_feature_link`, `task_document_link`,
  `task_process_link`, `task_relation`, `task_reference`, `feature_url_reference`,
  `test_case_task_link`. Features, documents, process nodes and manual test cases can be named by
  display id. Needs `calm-api.testcases.write` for test case links (#53).
- **Transports of features**: `feature_transports` and `feature_transport_references` (#51).
- **One display-id lookup** for `calm_get` (features), `calm_create` and `calm_update`, which
  refuses an answer for another object (#56). Three-part display ids such as `8-1-1` (manual test
  cases) are accepted in `calm_create` links.
- **Counts stop after 40 seconds** with `complete: false` and `stoppedBy: "time"` instead of running
  into the client's timeout (#58). The budget also cuts off a page still in flight, and covers
  analytics breakdowns and the timebox walk.
- **`calm_analytics` gives `nextPage`** for a full page, like `calm_list`.
- **Analytics providers that need a filter** (`ServiceLevels`, `MonitoringEvents`) say so in
  `calm_resources` as `requires`.
- **403 hints** name the analytics provider scopes, the operations scopes and the scope for
  landscape access control lists.

### Fixes

- Counting `ConfigurationItems` no longer sends a `resolution`, which that provider does not have.
- `group_by` no longer refuses a field that is missing from the first page but present on later
  ones (Cloud ALM leaves empty attributes out); on OData resources it fetches only the grouped
  fields.
- A page holding a null entry no longer ends paging early; the dropped-filter check of analytics
  counts uses the caller's own time window.
- A burst of 401s no longer discards a freshly fetched token, and BTP destination mode fetches a
  new token after a 401.
- Document lists skip the image lookup when the result is too large to hand over anyway.
- The integration test for the next-page hint no longer fails on an empty tenant (#60).

### Security and operations

- Rich text: named entities in `style`, `href` and `src` (`&sol;`, `&colon;`, `&bsol;`, ...) are
  refused, and numeric ones decoded before the check, so a host or CSS escape cannot hide behind
  them. The tag scanner runs in linear time (crafted input took seconds before).
- OAuth: dynamic client registration and the built-in client accept only the redirect URIs of
  known MCP clients (`CALM_OAUTH_REDIRECT_PATTERNS` adds more); before, any `https://` redirect and
  any app on `*.hana.ondemand.com`.
- CI: actions pinned by commit, no persisted git credentials, and the release token only on the
  upload step.
- HTTP hardening: bodies are streamed with an 8 MB cap, a 401 is retried once with a fresh token,
  token fetches are single-flight and validated, and errors on `/mcp` are JSON-RPC errors without
  stack traces (#57).
- `.cfignore`, a new `.dockerignore`, `.gitignore` and the `mta.yaml` ignore list keep local notes,
  scripts, assistant settings and old archives out of every package (#60).
- follow-redirects advisory GHSA-mrwp-f3q8-3g9p fixed by a lockfile update (#60).

### Documentation

- README: the full set of Cloud ALM API scopes as instance JSON, the operations scopes, the
  versioning promise, and a known Cloud ALM limitation: a feature description that contains images
  cannot be changed through the API (Cloud ALM's image service refuses the technical user).
- `SECURITY.md`, this changelog, specs of 2026-10-08 and a reworked roadmap (#52).

### Upgrading from 0.9

- Rename `limit`/`offset` to `top`/`skip`, `filters` to `rest_filters`, `count` to `with_count` in
  saved prompts, recipes or Copilot Studio actions.
- For test case links, add `calm-api.testcases.write` to the Cloud ALM API instance.
- Nothing changes in XSUAA or the destination. If an MCP client other than Claude, ChatGPT, Cursor,
  VS Code, Mistral, Copilot Studio or a localhost callback signs in over OAuth, add its redirect URI
  with `CALM_OAUTH_REDIRECT_PATTERNS`.
