# Changelog

calmcp follows [semantic versioning](https://semver.org) from 1.0 on; the README section
"Versioning and stability" says what counts as the public interface. Releases before 1.0 are
described on the [GitHub releases page](https://github.com/consetto/calmcp/releases).

## 1.5.1

Security updates of dependencies. Tools and settings are unchanged.

### Security

- Updated three indirect dependencies with known vulnerabilities: `node-forge` 1.7.0, `axios` 1.23.0
  and `hono` 4.13.28. `node-forge` and `axios` are used for connections through a BTP destination;
  the `hono` advisory affects only AWS Lambda adapters, which calmcp does not use.

### Changed

- Updated `@arc-mcp/xsuaa-auth` to 1.2.4 (sign-in on SAP BTP). It accepts the loopback redirect of a
  dynamically registered client on another port and no longer makes an extra token request for
  principal propagation.
- The badges in the README and the installation guide are stored in the repository and no longer
  depend on shields.io. The npm version badge is gone.

## 1.5.0

`calm_update` changes tasks as well as features. One call that 1.4.1 accepted is now refused:
`remove_images` where it has no effect (see Changed).

### Added

- **`calm_update` for tasks** (resource `task`): title, HTML description, status, sub-status,
  priority, assignee, sprint, start and due date of a task, through
  `PATCH /calm-tasks/v1/tasks/{id}`, with the checks features have (change check, allowlist, image
  guard, audit). A status or sub-status that does not fit the task type is refused before sending;
  `null` clears the assignee and the due date and is refused where Cloud ALM would ignore it
  (sprint) or store it as text (description). A status or sub-status Cloud ALM moved along with
  the change is listed under `alsoChangedByCloudAlm`. Quality gates and checklist items are
  refused. Needs `calm-api.tasks.write`.

### Changed

- `calm_update` refuses `remove_images` where it had no effect: without a new description, or for an
  image that is not in the current text or still in the new one. It was ignored without a word.
- `calm_create` lists a field missing from Cloud ALM's answer under `notConfirmed` instead of
  showing it as stored, and a list stored with another number of items under
  `storedDiffersFromSent`.
- The README is a short overview now; installation, deployment, configuration, tools, write access and
  development have their own pages in `docs/`, checked against the code and a tenant.
- Updated dependencies: MCP SDK 1.32.3 and helmet 9 (security headers of the HTTP transport).

### Fixed

- The `timeboxId` of a new task named the list resource `timeboxes`, which does not exist; it is
  `project_timeboxes`.
- Two parallel `calm_update` calls on the same feature with the same timestamp could both pass the
  change check, and the later one overwrote the earlier. Calls on one object now run one after the
  other within a calmcp instance, so the second is refused with `CONFLICT`.
- A feature link (`feature_url_reference`) given with an upper-case feature uuid was not checked
  against the existing links, so a duplicate could be created.
- `timebox_id` in upper case matched no task and answered "No records matched".

## 1.4.1

No change of behaviour a caller relies on: `calm_create` accepts the values of SAP's new
cross-library specs, and four fixes make writes safer. Nothing that 1.4.0 accepted is refused.

### Added

- **Cross-library values of the 2026-11-30 specs** for `calm_create` (Applications 1.0.5,
  Configurations 1.0.3, Developments 1.0.5, Interfaces 1.0.5): application types `APP_AI_AGENT`
  and `APP_WEB_CLIENT_UI`, configuration type `CFG_WORKFLOW`, configuration activity types
  `CONF_ACT_FIORI_APPLICATION` and `CONF_ACT_CBC_SSCUI`, 26 more development types (CDS, RAP, CAP,
  Web Dynpro and others), and on interfaces `interfaceUsageFrequencyCode`,
  `interfaceUsageScheduleCode`, `interfaceDataFlowDirectionCode` and `interfaceExecutionModeCode`.
  Each was created and read back on a tenant.

### Changed

- The default development type named in the `xlib_development` schema is `DEV_BTP_APP_EXTENSION`,
  which Cloud ALM now assigns. `DEV_FUNCTION_MODULE`, `ODATA_V2` and `ODATA_V4` are deprecated:
  still accepted, and the schema says that Cloud ALM stores them as `DEV_FUNCTION_GROUP` and
  `ODATA`.

### Fixed

- **The stale-check refusal of `calm_update` no longer prints the current `modifiedAt`.** A model
  could resend its outdated change with that value instead of reading again; the message now says
  only that the timestamp differs and to read the object with `calm_get`.
- **The OAuth token request does not follow redirects** (it would have used a token from another
  host, and a 307 or 308 would have sent the client secret there), reads at most 256 KB of the
  answer, and stops waiting when the tool call is cancelled.
- **Upper-case uuids in `calm_create`** are compared without regard to case: a requirement link or
  sub-task parent sent in upper case was reported as not stored, or as stored differently, because
  Cloud ALM answers in lower case. The same holds for the change check of `calm_update`.
- **Parallel `task_tags` updates of one task no longer lose a tag.** Calls on the same task run one
  after the other within the process; two calls adding different tags both read the old list
  before, and the later write dropped the earlier tag. Other instances and edits in the Cloud ALM
  UI can still interleave.

## 1.4.0

`calm_analytics` refuses the questions Cloud ALM's Analytics service would answer wrongly, and
every analytics provider has a field catalogue. Calls that used to return a number now return an
error naming what to do instead, so a script or prompt that relied on one of them needs a change:

- an analytics `filter` on a field the service drops or matches against other values, or written
  with `ne`, `gt`, `not`, `in`, functions, `or` across fields or `and` within one field;
- `count_only` or `group_by` on Tasks, Defects, Features or Requirements over a `period` longer
  than a day, without a time dimension in `group_by`;
- an analytics `select` or `group_by` naming a field the provider does not have;
- an OAuth sign-in from Copilot Studio, until the operator adds the connector's exact redirect URI
  to `CALM_OAUTH_REDIRECT_PATTERNS` (see Security);
- open HTTP mode (`CALM_HTTP_ALLOW_UNAUTHENTICATED=true`) together with writes or updates;
- comments and declarations (`<!-- -->`, `<!…>`, `<?…>`) in rich text of `calm_create` and
  `calm_update`.

### Changed

- **Analytics filters the service drops are refused** before any request, with the field to use
  instead ([#119](https://github.com/consetto/calmcp/issues/119)). The service answers a `$filter`
  on a field it does not support with every row and status 200. Checked on a tenant: Metrics
  `metricName` and `serviceName` (use `metricId`, `serviceId`), Tasks `type` (`typeID`),
  `priority`, `name`, `statusText`, `projectName`, `scopeName`, `workstream`, `timeboxName`,
  `release`, `process` and the date fields, the matching ones on Defects, Features and
  Requirements, StatusEvents `eventDescription`. The check ignores case, as the service does.
- **Analytics filters matched against other values than the rows show are refused**, because the
  0 they give reads as "there are none": Tasks `phase`, `tag`, `parentTask`, `requirement`,
  Features `priority`, Requirements `approval`.
- **Analytics filters the service misreads are refused.** The service does not evaluate `$filter`
  as OData: it reads the `field eq value` pairs, takes the values of one field as alternatives and
  requires every field to match. `status ne 'X'` answered the rows that equal X, `or` across
  fields answered `and`, `in`, `contains`, `startswith` and `eq null` were dropped. What it
  answers as written still passes: `eq` joined by `and` between fields and by `or` within one
  field, with parentheses.
- **Snapshot counts over several days are refused.** Tasks, Defects, Features and Requirements
  hold every record once per day, so `count_only` over `L1W` counted 63 tasks as 441. Such a count
  needs a time dimension in `group_by`; the result then says that `total` adds up the buckets.
- **Unknown fields in analytics `select` and `group_by` are refused** with a "did you mean". The
  service dropped them and aggregated over the rest: `group_by` on `taskId` gave one group per
  task. calmcp also compares the fields of the answer with the request and withholds rows the
  service aggregated differently.
- A filtered analytics count or breakdown is compared with the unfiltered one; a match is marked
  `filterVerified: false`.
- Features breakdowns add up rows with the same labels (`CREATED: 30`, not 30 groups of 1).
- Counting rows of a provider without a record identity asks `$count` once instead of paging up
  to 20 000 rows.
- A count of a time series (StatusEvents and others) says it covers the current day and to pass
  `period`.
- **Open HTTP mode with writes no longer starts.** Without authentication every caller counted as
  a writer, so anything that reached the port could create and update in Cloud ALM. Use stdio for
  writes, or HTTP behind XSUAA. Open read-only mode is unchanged.

### Added

- Field catalogues in `calm_resources` for every analytics provider: Metrics and StatusEvents
  checked on a tenant; Jobs, Exceptions, Requests, MonitoringEvents, Messages,
  ScenarioExecutions, ServiceLevels, Projects, Tests and QualityGates transcribed from the spec and
  marked as such (shown under `calm_resources({ topic })` only).
- Recipe: daily maximum of a metric per system. The Jobs notes say how to find aborted runs.

### Fixed

- The analytics catalogue named fields the service does not have (Tasks `taskId`, `overDue`,
  `storyPoint`; Defects `testCaseId`, `testCaseName`) and time dimensions as the spec spells them
  (`dayOfweek`, `Hour`, `Minute`). Every catalogued name of the tenant-checked providers now
  equals a row key.
- The "open defects" recipe returned 0: `defectStatus` holds the sub-status, not `CIPDFCTOPEN`.
  The "ordered by priority" recipe asked for a field `calm_list` refuses.
- With the port in use, calmcp logged "listening" and ended with exit code 0. It now fails to start
  with the error and exit code 1.
- `calmcp setup` left a client's configuration file readable by others (`0600` became `0644`) and
  replaced a symbolic link with a regular file. It now keeps the mode and writes through the link;
  a new file is created `0600`.
- The release workflow waits until npm serves the new version before listing it in the MCP
  Registry.

### Security

- **Copilot Studio redirects are no longer admitted by default.** The OAuth redirect allowlist held
  `https://global.consent.azure-apim.net/redirect/**`, which matches every Power Platform
  connector of every tenant. Someone could register their own connector with a calmcp deployment
  and send a user a sign-in link; once the user approved the consent page, their authorization
  code went to that connector. Only a deployment with XSUAA sign-in is affected; stdio, the API
  key and tokens already issued are not. If you sign in from Copilot Studio with OAuth, set
  `CALM_OAUTH_REDIRECT_PATTERNS` to your connector's exact redirect URI
  (`https://global.consent.azure-apim.net/redirect/<connector>`). The API-key connector
  described in `docs/copilot-studio.md` needs no change.
- The rich-text check read attribute whitespace differently from a browser: with a no-break space
  after `=`, an image from another host, a `style` with `url(...)` or an event handler passed as a
  harmless quoted value. Attributes are now split at HTML whitespace only.
- The image guard of `calm_update` counted an `<img>` inside a comment, after `<?` or `</ `,
  written `< img` or as `</img ...>`, so a description could drop an image without
  `remove_images`. Comments and declarations are refused in rich text; only `<img` counts.
- `mta.yaml` ignores `*.local` files, as `.cfignore` does.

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
