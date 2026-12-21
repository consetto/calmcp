# Roadmap

Ideas and deferred work, roughly in order of value. Every PR checks this file: add what it defers,
narrow what it partly does, and remove what it completes. Link the PR or analysis behind an item.

## Next

- **`calm_update` for tasks** (status, assignee, sprint, priority), reusing the feature guards.
  First sample whether task descriptions hold images; the Tasks REST API has no server-side filter.
- **`project_name` for `calm_create`**, resolved like `calm_list` does, for documents, features and
  tasks.
- **Text search** on task titles (case-insensitive, applied while paging, like the timebox filter).
- **Several ids in one `calm_get`**, e.g. all features of a defect in one call.
- **Display ids in `calm_get` for documents, process nodes and test cases**, with the lookup
  `calm_create` already uses (only features take one today).
- **Check the spec-only analytics catalogues on a tenant with monitoring data** (Jobs, Exceptions,
  Requests, MonitoringEvents, Messages, ScenarioExecutions, ServiceLevels, Projects, Tests,
  QualityGates): which filters the service applies, and the measure names. Our tenant has no such
  data. Refuse each dropped filter up front, as for Metrics and StatusEvents (issue #119).
- **Analytics filters the service applies to other values than its rows show** (Tasks `phase`,
  `tag`, `parentTask`, `requirement`; Features `priority`; Requirements `approval`): refused today
  because a value copied from a row matched nothing. Find the values they do take (ids or codes),
  then allow them again with a hint. Defects and Requirements `priority` answer 502.
- **Usage per call** (tool, parameters, rows, response size; no content), asked for in issue #119.
  Open: who reads it, and whether the debug log is enough.

## Reach

From the comparison with DidroAI/cloud-alm-mcp-server of 2026-12-08: what makes it easier to find,
install and try calmcp, and to get an answer in one step. Done: the MCP Registry entry, the npm
package `@consetto/calmcp` (`.github/workflows/publish.yml`), and `calmcp setup` and `calmcp doctor`.

- **`setup` for more clients**: Windsurf, Zed, Gemini CLI, Claude Code project scope. Today it
  knows Claude Code, Codex, Cursor, Claude Desktop and VS Code.
- **A demo without credentials** on a made-up tenant, beyond the sandbox (which still needs a hub
  API key). Also lets directories such as Glama start and score the server.
- **Workflows as MCP prompts**: project status, trace a requirement, test gaps, test readiness,
  built from the recipes. They cost no tool budget.
- **Plain-word statuses** next to the codes (`open`, `retest`) in task output and filters, and
  **links to the Cloud ALM UI** on records.
- **An eval set**: a fixed list of questions run against the own tenant before a release.
- **Outside the repository**: GitHub topics and social preview, the Glama listing (its text still
  says read-only), PulseMCP, Smithery, awesome-mcp-servers, marianfoo/sap-ai-mcp-servers, a
  pointer from the archived Rust predecessor, an SAP Community post.

## Architecture

From the architecture review of 2026-11-05, in the order proposed.

- **`CALM_DCR_SIGNING_SECRET` required on Cloud Foundry.** Today calmcp falls back to the XSUAA
  client secret and logs a warning; requiring it stops existing deployments from starting, so it
  waits for a minor release.
- **Declarative resources and domain modules.** Parameters of REST resources declared as data
  instead of probed from `build` closures, explicit paging styles, and one file per Cloud ALM area
  for list, get, create and update entries, with services, paths and scopes in one `SERVICES`
  table. A refactor first that agents cannot notice, then deliberate changes in a minor release.
  Before the next batch of "More reads". See [the design](REGISTRY-DESIGN.md).
- **Spec drift check.** A local script comparing the registries and the create and update schemas
  with `YAML/` (paths, query parameters, required fields, enums, lengths, scopes where the spec has
  them), run with every spec refresh.
- **One context per tool call.** The response budget is module state (`configureResults`), so it
  cannot differ per client although Copilot Studio and Claude have different limits. Pass a context
  (clients, budget, signal, audit, logger, caller) to the handlers; choose the budget by the
  client's `clientInfo`. Fold `ShapeError` and `LookupError` into `CalmError` with a code.
- **Outbound rate limit and cache.** Cloud ALM allows 500 requests per 5 seconds per tenant, shared
  with every other integration; nothing in calmcp limits concurrent calls across users. The client
  has the limiter (`RequestBudget`, option `rateLimiter`); calmcp does not set one yet, because the
  right share and what a waiting tool call should report are open. Also a short-lived cache for projects, timeboxes, code lists and
  display id to uuid lookups (which never change). The inbound rate limit is per instance; document
  that or move it to a shared store.
- **Audit log retention.** Writes are audited only in the application log, which Cloud Foundry
  keeps briefly. Document a log drain as a requirement for write-enabled deployments, or add a
  separate audit sink.
- **Tool schemas per access level.** Every HTTP request builds a server and converts the input
  schemas again; there are three access levels, so the converted schemas can be cached.

## Watch

- **MCP protocol 2026-07-28.** calmcp is on the TypeScript SDK v1 and speaks revisions up to
  2025-11-25; 2026-07-28 (no `initialize`, `server/discover`, multi-round-trip input requests,
  stricter OAuth) needs the SDK v2 (`@modelcontextprotocol/server`). No client calmcp serves has
  announced 2026-07-28 yet, and a client that speaks both falls back to `initialize` on the 400 and
  `-32000` that `tests/unit/mcpEra.test.ts` pins. Migrate, answering both revisions on one
  endpoint, when Claude, Copilot Studio, VS Code Copilot or Gemini announce 2026-07-28 or deprecate
  `initialize`, or a browser client uses v2's automatic negotiation. calmcp is already stateless
  and never elicits, so the work is the SDK imports (12 files), the transports, and a review of the
  OAuth proxy against the new `iss` and `application_type` rules.

- **Analytics `QualityGates` answers 403** with every documented read scope on the instance; the
  scope it needs is not documented. `document_approval_states` answers 404 on a tenant whose
  `$metadata` lists it.

- **Deprecated cross-library types** (2026-11-30 specs): `DEV_FUNCTION_MODULE`, `ODATA_V2` and
  `ODATA_V4` left the enums and Cloud ALM rewrites them to `DEV_FUNCTION_GROUP` and `ODATA`.
  calmcp 1.4.x still accepts them; drop them in a minor release, or when Cloud ALM starts to
  refuse them. See docs/API_VERSIONS.md.

- **Fit and Gap sub-classifications are being discontinued.** The Cloud ALM Tasks app announces
  (seen 2026-10-28) that sub-classifications under Fit and Gap will be deleted from requirements
  and user stories in an upcoming release; the classifications stay. When the Tasks spec drops
  them, remove the `US_FIT`/`US_GAP`/`REQ_FIT`/`REQ_GAP` sub-classification lists from `task`
  create (`src/tools/create.ts`).

## More reads

- **Test execution history**: `/testcases/executionhistory` and `/testdatavariants` (Test
  Automation), for "which automated tests failed in their last runs".
- **Service events with filters**: `/eventsData` (Status Events, OData-like `$filter`), next to the
  plain `/events` behind `bsm_events`.
- **Business services with relations**: `/businessServices` and `/properties` (Landscape).
- **Process flow diagrams**: `solutionProcessFlowDiagrams/{id}/diagramElements` and
  `solutionValueFlowDiagram` (Custom Processes), so a model can walk a flow. Needs
  `processauthoring.read`.
- **Document approval and external files**: `Documents/{uuid}/toApproval`, `/ExternalFiles`.
- **Releases**: `/releases/{id}` (Projects), to resolve the `releaseId` of tasks and features.
- **Analytics provider `ConfigurationChecks`** (Analytics 1.1.0, 2026-10-08).
- **`ownerId` of process hierarchy nodes** (Process Hierarchy 1.3.0): check that
  `hierarchy_nodes` passes it through and add it to the field hints.
- **Evaluate the APIs calmcp does not call yet** (specs in `YAML/`): ITSM, service requests (`SR`),
  raw logs, metrics and traces, resource changes.

## More writes

- **Manual test cases** with activities and actions (`ManualTestCases`, `toActivities`). One POST
  takes the whole structure (tenant test 2026-10-31); it needs `projectId` and `scopeId`.
- **`parentId` of a new task is not checked.** `calm_create` passes it on for every task type, and
  Cloud ALM uses it for sub-tasks and for the requirement of a project task or user story (tenant,
  2026-11-11). Read the parent first, as `task_requirement_link` does, and refuse a parent that
  fits neither, in another project, or below a defect or risk. A narrowing of what 1.0 accepts,
  so it needs a look at what Cloud ALM does with the other combinations first.
- **Removing a task from its requirement**, with "Changing and removing links" below.
- **Tags on documents** (`/updateTags` of the Documents API), like the `task_tags` resource of
  `calm_update`. The call replaces the tag list, so it needs the same add and remove interface;
  check on a tenant whether it also drops tags silently, as the Tasks call does.
- **Timeboxes and workstreams** (`POST /projects/{id}/timeboxes`, `POST /workstreams`).
- **Changing and removing links** (needs research). Most links cannot be changed in place: task
  assignments to features, documents and process nodes, task relations, test case to task links and
  feature URLs have only POST and DELETE, so changing one means removing it. Only task URL
  references (`PATCH /tasks/references/{id}`) and task comments (`PATCH /tasks/comments/{id}`) can
  be changed in place; these fit `calm_update`. Removing links would break "nothing is ever
  deleted": it would need its own switch, a tool limited to link objects, and changes to AGENTS.md,
  the README and the server instructions. Transports of features are read-only in the API.

## Reliability

- **Progress notifications** during long walks, so clients keep waiting and users see progress.
  Over HTTP the server is stateless, one server per POST, so it cannot send them today. Answer the
  POST as an SSE stream (Streamable HTTP allows that without sessions) rather than switching to
  sessions with sticky routing.
- **Shutdown on SIGTERM.** Cloud Foundry stops an instance on every restage and deploy; calmcp
  exits at once, so a write in flight is cut and reported as "outcome unknown". Stop accepting
  requests, let running calls finish within the grace period, then exit.

## Security and operations

- **XSUAA upgrade rollout.** The 1.2.0 dependency and local approval regression are in place;
  an operator still needs to verify real-tenant sign-in and reconnect after applying the exact
  callback configuration. See [the upgrade guide](XSUAA-AUTH-UPGRADE.md).

- **Access levels through Cloud ALM API scopes.** Two API service instances and destinations, one
  without the private-project and `*.personal.read` scopes, picked by a new XSUAA role. User
  propagation is not possible: the Cloud ALM API accepts client credentials only, and project
  visibility is a scope of the service instance (SAP API guide, 2026-09-29).

From the security review of 2026-11-11 (fixed there: #72, #73, #74):

- **A link can be styled to cover the page.** The rich-text allowlist (`src/tools/richText.ts`)
  refuses styles that load something, not styles that position: `position:fixed` with a full
  width and height on an `<a>` is accepted. Check on a tenant what Cloud ALM's sanitiser and UI
  make of it, then refuse `position` and `z-index` or allow a list of properties.
- **Inbound rate limit by caller.** The limit is per client address. Hosted clients (claude.ai,
  Copilot Studio) presumably call from a few shared addresses, so all their users would share one
  bucket of 120 requests a minute; not measured. Keep the address limit ahead of sign-in and add
  one per token subject or API key behind it.
- **A log line per read.** Only writes are audited. Every caller reads with the one technical
  identity, so calmcp's log is the only place that can say who read what: caller, tool and resource
  at `info`, no parameters or values. Goes with "Audit log retention" above.
- **Debug mode writes Cloud ALM content to the log.** With `CALM_DEBUG=true` the log holds the
  arguments of every tool call and the first 500 characters of every response; redaction covers
  headers only. On Cloud Foundry that goes to the application-logs service. Say so in the README,
  or log sizes and field names instead of values (review of 2026-11-25).
- Smaller: string settings other than `CALM_HTTP_API_KEY` do not read an unfilled
  `${user_config.…}` placeholder as unset, as booleans and numbers do. The Dockerfile's base image is not pinned by digest and
  its `npm ci` runs install scripts.
  `trust proxy` is set on Cloud Foundry only, so a container behind another reverse proxy puts
  every client into one rate-limit bucket.

## Smaller

- `structuredContent` with an `outputSchema` for count and group-by results.
- A coverage floor in `vitest.config.ts`.
- Read the server version from `package.json` instead of syncing it into `src/server.ts`.
- A pre-commit hook running Biome on staged files.

## From the review of 2026-12-13

Found in a review of the code base and a run against a tenant before the release after 1.3.2,
and not fixed there (fixed: #123, #124, #125, #126). Roughly by weight within each group.

Security and writes:

- **Parallel `task_tags` calls lose an update.** Read, merge and write are not serialised per
  task: two calls adding different tags both read the old list, and the later write wins. A queue
  per task in the process; several instances and UI edits stay racy.
- **The stale-check refusal prints the value that passes it.** The CONFLICT message of
  `calm_update` names the current `modifiedAt`, so a model can resend its stale text with it
  instead of reading again. Say only that it differs.
- **The token request follows redirects** (`src/client/clientCredentials.ts`) and takes the token
  the other host answers with; its body and the OAuth `error` text are read without a size limit,
  and it ignores the caller's abort signal. `redirect: 'error'` and a bounded read.
- **uuids are compared as written** in `src/tools/create.ts` (parent of a sub-task, requirement
  link), while the schema accepts upper case: an upper-case id reads as "link not stored".
- **Sign-in events of the OAuth proxy are not logged.** The logger adapter in
  `src/transport/http.ts` has no `emitAudit`, so a refused client registration leaves no line.
- **`Cross-Origin-Opener-Policy` on the OAuth pages.** helmet sends `same-origin`; the
  xsuaa-auth readme says popup sign-in needs it unset. Check with one popup client.
- **`CALM_DCR_SIGNING_SECRET` has no minimum length**, unlike the API key (32).
- **Refusals that stop ordinary text.** `<a href="…?a=1&b=2">` is refused as the unknown entity
  `&b`; an `<img src="data:…">` already in a description blocks every update of it.
- **"null clears scope, responsible, release or workstream"** in the `calm_update` description
  was never checked on a tenant.

Reads and counts:

- **A short page is taken as the last one** (`src/tools/paging.ts`). An endpoint that caps its
  pages below 500 without a next link would be counted as complete after one page; SCIM
  `totalResults` is not compared, and the REST walk advances by 500 whatever came back. No such
  endpoint is known. On count paths, probe once past a short first page.
- **"Every resource pages with top/skip" holds for 65 of 81 list resources.** `projects`,
  `programs`, `workstreams`, `deliverables`, the team and the task child collections take neither
  (README, `calm_list` description). Reword, or apply `top`/`skip` locally. Check on a tenant
  with more than 100 projects whether `/projects` cuts its answer.
- **Analytics filters on a field the provider does not have** (a typo) are flagged when
  counting, not when listing rows; a filter dropped in part never equals the unfiltered count and
  is never flagged. Refuse filter fields missing from a tenant-checked catalogue.
- **`calm_resources` answers an unknown topic with the full catalogue** (50 KB), topics are
  case-sensitive, and the examples for `ServiceLevels` and `MonitoringEvents` lack the filter
  their own `requires` demands. `listResources` repeats one parameter list for every OData
  resource: 28 KB that could be stated once.
- **An unknown `timebox_id` answers "No records matched"** instead of naming the project's
  timeboxes, as `timebox_name` does.
- **`calm_get` for a task by display id** (`3-36`) passes Cloud ALM's 400 on; see "Display ids in
  `calm_get`" above.
- **Parameters taken without effect**: `group_limit` without `group_by`; `with_count` on
  analytics returns the row count with no word that rows are not records.
- **A breakdown by a multi-valued analytics dimension** (`tag`) counts a record once per value
  and still says `unit: 'entities'` without `multiValued`.
- **Spec defaults nobody states**: `bsm_events` covers the last 24 hours, `deployment_plans` the
  active ones.
- **The timebox filter holds up to 5000 full tasks** before filtering; filter per page.

Client and errors:

- **Every network failure reads "fetch failed".** The reason (ECONNREFUSED, ENOTFOUND, a
  certificate) is in `error.cause`, which nothing reads; a wrong region and a proxy problem look
  alike in `setup`, `doctor` and tool errors.
- **The `code` of an OData error is not shortened**, unlike its message.
- **A token whose lifetime is at most the refresh buffer is never cached**, so every request
  fetches one. Cap the buffer at half the lifetime.
- **`.` and `..` as a key leave the entity set** in the published client (`getOData`, `getRest`);
  calmcp refuses them in its schemas, a user of `@consetto/calm-client` is not protected.
- **`@consetto/calm-client` 0.1.0** has a change under "Unreleased" (`engines`): raise the
  version before the next tag.

Command line, documentation, release:

- **`--port` without `--http` starts stdio** without a word; `--version` is not an option.
- **README**: the "Run over HTTP" example exits with "needs authentication"; "see below" for
  Docker points to nothing; "unset sends no CORS headers" does not hold for the OAuth routes of
  the SDK. `.env.example` describes `CALM_UPDATE_ENABLED` as features only and lacks
  `CALM_SERVICE_KEY`. The Node.js version is stated four ways (package.json, lock file,
  `docs/XSUAA-AUTH-UPGRADE.md`, `src/nodeVersion.ts`).
- **`setup` for Codex** misses the inline form (`[mcp_servers]` with `calmcp = {…}`) and appends
  a second table.
- **The wait for npm in `publish.yml`** asks `npm view`, which reads the package document; the
  MCP Registry asks for the version's own address. If the two differ in time, publishing fails as
  before and needs a rerun. Poll `registry.npmjs.org/<name>/<version>`.
- **Rerunning "Release bundle" on a published tag** uploads with `--clobber` a bundle with new
  zip timestamps, while the registry entry pins the old hash. Skip the upload unless the release
  is a draft.
- **Ignore lists differ**: `mta.yaml` leaves out `packages/`, `.cfignore` and `.dockerignore` do
  not, and none leaves out a `consetto-calmcp-*.tgz` in the root.

## Not planned

- **Operations writes with outside effects**: closing event situations (`/event-situations`, which
  also closes mapped external tickets), updating issues and actions (`/updateIssueAction`) and
  starting test runs (`/testcases/execute`).
- **Team members** (`/scim/v2/Groups`, `PATCH` on teams): replaces the whole member list.
- **Deletes** of any kind.
- **Updating documents.** The Documents API cannot change a document's title or body
  (docs/UPDATES.md, in #24).
- **Live tests in CI.** The sandbox API key changes regularly, so a stored secret would go stale;
  integration tests run locally against a tenant from `.env`.
