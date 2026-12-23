# calmcp: SAP Cloud ALM MCP Server

calmcp connects AI assistants to **SAP Cloud ALM** (CALM) through the
[Model Context Protocol](https://modelcontextprotocol.io) (MCP). Claude, GitHub Copilot,
Microsoft Copilot Studio, Gemini, Cursor and every other MCP client can then answer questions
about the requirements, user stories, defects, features, test cases, documents, process
hierarchy and analytics of your Cloud ALM tenant, and, when you allow it, create tasks,
features, documents, comments and links.

- **Runs where you need it.** Locally over stdio, with a one-click Claude Desktop extension, or
  as a shared Streamable HTTP server on **SAP BTP Cloud Foundry** with XSUAA sign-in and role
  collections, for a whole team, claude.ai or Copilot Studio.
- **Read-only by default, never deletes.** An operator opts in to **creating** documents,
  features, tasks, task comments, library entries and links with `CALM_WRITE_ENABLED=true`
  ([Write access](#write-access-opt-in)), and separately to **changing fields of existing
  features and the tags of tasks** with `CALM_UPDATE_ENABLED=true`
  ([Update access](#update-access-opt-in)). There is no delete.
- **Complete answers, or a clear statement that they are not.** "How many?" is one call
  (`count_only`, `group_by`), tenant-wide or per project. An unknown parameter or field is
  refused instead of ignored, and a result too large for the client is withheld with a summary
  instead of being cut off mid-record.
- **Small tool surface.** Four intent-based read tools (plus two opt-in write tools) cover all
  of Cloud ALM's public APIs: Tasks, Projects, Features, Documents, Test Management, Process
  Hierarchy, Analytics, Status Events, Landscape and the Cross-Library.

Ask, for example:

- *"How many open defects are there per project?"*
- *"Which user stories in Sprint 5 are still open, and who owns them?"*
- *"Which features of project S4 Transformation are in testing?"*
- *"Create a user story for the credit check in project S4 Transformation."*

## Quick start

| You want | Do this |
| --- | --- |
| Claude Desktop on your computer | Download `calmcp-<version>.mcpb` from the [latest release](https://github.com/consetto/calmcp/releases/latest), double-click it and enter your Cloud ALM service key details. [Details](#install-in-claude-desktop-one-click-mcpb) |
| To try it without a tenant | Use the free SAP Business Accelerator Hub sandbox: `CALM_SANDBOX=true` and your hub API key. [Configuration](#configuration) |
| Claude Code, Codex, Cursor, VS Code or another local MCP client | Run `npx -y @consetto/calmcp setup` with the service key file from SAP BTP. [Install with npx](#install-with-npx-any-local-mcp-client) |
| Your team, claude.ai or Copilot Studio | Deploy it to SAP BTP Cloud Foundry; every user signs in with their BTP user. [Deploy](#deploy-to-sap-btp-cloud-foundry), [Copilot Studio](docs/copilot-studio.md) |

## Tools

| Tool | Purpose |
| --- | --- |
| `calm_list` | List/query any collection — tasks (incl. **requirements**, **user stories** and **defects**), projects, features, documents, test cases, hierarchy nodes, cross-library objects, landscape objects, status events, code lists. OData resources accept `filter`, `select`, `expand`, `orderby`; every resource pages with `top`/`skip`; REST resources accept contextual params (`project_id`, or `project_name` resolved to it, `task_id`, `task_type`, `timebox_id`/`timebox_name`, …). `fields` projects the response on any resource; `count_only`/`group_by` return a live count instead of the records. |
| `calm_get` | Fetch a single entity by id (a feature also by display id, e.g. `6-123`). |
| `calm_analytics` | Query an analytics provider (`Defects`, `Tasks`, `Tests`, …). Providers span the whole tenant, so `count_only`/`group_by` here answer "how many across all projects". It aggregates but does **not** sort: `$orderby` is silently ignored by the service, so it is not offered. |
| `calm_resources` | Discovery: the catalog of resources/providers, per-provider analytics dimensions and measures, the task type/status/priority code lists, and worked recipes. With write or update access on, also the fields `calm_create` and `calm_update` accept, per resource by `topic`. |
| `calm_create` | **Only when `CALM_WRITE_ENABLED=true`.** Create a new document, feature, task (incl. user story, defect, requirement, sub-task, risk), task comment or library entry (cross-library application, configuration, configuration activity, development, interface), or link existing objects. Never changes or deletes. See [Write access](#write-access-opt-in). |
| `calm_update` | **Only when `CALM_UPDATE_ENABLED=true`.** Change fields of an existing feature, guarded against overwriting concurrent edits and losing images, or add and remove tags of a task (user story, defect, ...). See [Update access](#update-access-opt-in). |

### Worked examples

- **How many user stories are there in the tenant?**

  ```json
  calm_analytics({ "provider": "Tasks", "filter": "typeID eq 'CALMUS'", "count_only": true })
  ```

- **Open defects per project**

  ```json
  calm_analytics({ "provider": "Defects", "filter": "defectStatus eq 'CIPDFCTOPEN'", "group_by": "projectName" })
  ```

- **All open defects ordered by priority** (sort the records yourself; nothing in Cloud ALM sorts
  these, and analytics ignores `$orderby`)

  ```json
  calm_list({ "resource": "tasks", "project_id": "<uuid>", "task_type": "CALMDEF",
              "status": "CIPDFCTOPEN", "fields": "displayId,title,priority,assigneeName" })
  ```

- **Assigned features for defect `Y`** (two steps)

  ```json
  calm_list({ "resource": "task_feature_assignments", "task_id": "Y" })   // -> featureIds
  calm_get({ "resource": "feature", "id": "<featureId>" })                 // -> details
  ```

- **Open user stories in a sprint**

  ```json
  calm_list({
    "resource": "tasks", "project_name": "S4 Transformation",
    "task_type": "CALMUS", "status": "CIPUSOPEN", "timebox_name": "Sprint 5",
    "fields": "displayId,title,status,assigneeName,dueDate"
  })
  ```

Call `calm_resources` (optionally `{ "topic": "recipes" }`) at any time to discover valid
`resource`/`provider` values and required parameters.

### Keeping responses small

A task carries 67 attributes, most of them null, and the Tasks REST endpoint supports neither
`$select` nor a timebox filter. Unprojected task lists therefore run to hundreds of KB and overflow
agent hosts such as Microsoft Copilot Studio. `calm_list` adds two options, both applied by calmcp
after fetching: `fields` projects the records, and `timebox_id`/`timebox_name` selects one sprint
(paging through the project so the filter is complete). Unknown field names and unknown timebox
names are rejected rather than silently ignored.

REST services cut a list at their own default page size and never say so, so calmcp always asks
for a page size: `top`, or 500 when the call names none. A full page then carries `nextPage` with
the `skip` of the next one, on every resource and in `calm_analytics`.

REST resources have no server-side `$filter`, and each reads only a few parameters. A parameter the
chosen resource does not read (for example `filter` on a REST resource, or `project_id` on an OData
one) is rejected with the list of parameters it does read, rather than left off the request: an
unfiltered answer to a filtered question reads as authoritative and is wrong. `calm_resources`
reports those `parameters` per resource, derived from how calmcp builds the request.

calmcp also caps the response itself. A payload over `CALM_MAX_RESPONSE_BYTES` (default 100 KB) is
withheld and replaced by a summary (`reason: "RESPONSE_TOO_LARGE"`, `complete: false`) naming how
many records matched, which fields they carry, and how to ask again. Handing the payload over instead means the client truncates the JSON mid-record
and the model answers from a fragment, which reads as authoritative and is wrong.

### Counting and breakdowns

Never answer "how many?" by listing records and counting them. Both query tools take:

| Option | Effect |
| --- | --- |
| `count_only: true` | Returns only the total. One `$count` request on OData and analytics; on REST resources calmcp pages and keeps just the tally. |
| `group_by: "status"` | Returns `{ total, groups: [{ value, count }] }` instead of records. Accepts several fields (`"projectName,priority"`). Doubles as a way to discover the values a field actually takes. |
| `group_limit` | Caps the number of groups (default 50); the tail folds into `otherCount` rather than being dropped. |
| `with_count: true` | Returns the total *alongside* the records (OData and analytics only). |

A count returns no records, so `top`, `skip`, `select` and `with_count` are refused next to
`count_only` or `group_by` rather than ignored.

Which tool you call decides where the number comes from:

- **`calm_analytics`** counts tenant-wide, with no `project_id`. It reads a daily snapshot, so the
  result says so. An analytics row is a data point rather than a record: the service emits one row
  per combination of a record's dimension values, so one task with several tags and workstreams can
  produce a hundred rows. Counting rows would overstate the answer badly, so calmcp instead selects
  the provider's count measure and lets the service aggregate, or counts distinct record ids for a
  grand total. Results carry `unit: "entities"`. A provider whose identity and measure calmcp does
  not know is counted by rows and labelled `unit: "rows"` with a warning.
- **`calm_list`** counts live, within whatever the resource is scoped to (`resource: "tasks"` needs
  a `project_id`).

The analytics service drops a `$filter` on a field it does not support instead of rejecting it,
and then answers with every row, so a wrong field name yields a confident count of the wrong thing.
A filtered analytics count therefore also counts the same window unfiltered, and sets
`filterVerified: false` when the two totals match. That detects a dropped filter but cannot prove
one was applied, so prefer `group_by` on the field you would have filtered: it sends no filter, so
nothing can be dropped, and it returns every value with its count in one call.

Filters a tenant was seen to drop (names, texts and dates on the project providers, `priority` on
Tasks, `metricName` on Metrics) are refused before any request, with what to use instead;
`calm_resources({ topic: "<provider>" })` lists them. The service treats `$select` the same way:
it drops a field it does not know (names are case-sensitive there: `taskID`, not `taskId`) and
aggregates over the rest. calmcp reports that as an unknown field in `select` or `group_by`
instead of returning those rows. A count that names no `period`, on a provider without a record
identity (events, metrics, jobs), covers the current day only and says so.

The service also does not evaluate a filter as OData would (checked on a tenant). It reads the
`field eq value` pairs out of it: `ne`, `gt` and the other comparisons are answered as `eq`, `not`
is ignored, `or` between different fields is answered as `and`, two `and` clauses on one field as
alternatives, and `in`, functions such as `contains()` and `eq null` are dropped. calmcp refuses
these forms and says what to do instead; `(status eq 'A' or status eq 'B') and typeID eq 'C'` is
the shape that works. A snapshot provider (Tasks, Defects, Features, Requirements) counted over a
`period` of several days would count every record once per day, so that is refused unless
`group_by` holds a time dimension such as `date`.

Every counting result reports `method`, the effective `filter`, and `complete`. A walk stopped by
the 20 000-record page cap, or by the 40-second time budget for one count (`stoppedBy: "time"`),
comes back with `complete: false` and says the real total is higher, rather than presenting a floor
as the answer.

Some analytics providers insist on a filter before they answer: `ServiceLevels` needs
`businessServiceId`, `MonitoringEvents` at least one dimension filter such as `serviceId`.
`calm_resources({ topic: "<provider>" })` states this as `requires`.

### Errors

A failed call returns an error result whose text is a JSON object, so a client can branch on it
without parsing prose:

```json
{ "error": "FORBIDDEN", "retryable": false, "status": 403, "message": "HTTP error 403: ...",
  "hint": "The Cloud ALM API service instance behind calmcp probably lacks the scope calm-api.features.read. ..." }
```

Codes: `INVALID_ARGUMENT` (fix the call), `NOT_FOUND`, `BAD_REQUEST`, `UNAUTHORIZED`, `FORBIDDEN`,
`CONFLICT`, `RATE_LIMITED`, `UPSTREAM_ERROR`, `TIMEOUT`, `NETWORK`, `CANCELLED`, `AUTH`, `CONFIG`,
`RESPONSE_TOO_LARGE` (a Cloud ALM answer over 8 MB, not read), `INTERNAL`. A read answered with 429
or 503 is retried once, after the wait Cloud ALM asks for (at most 5 seconds; 1 second when it
names none). A create or update is
never retried after Cloud ALM processed it; the one exception is a 401, which Cloud ALM answers
before processing anything, so any request is sent once more with a fresh token. A call the client
cancels stops issuing requests.
A `FORBIDDEN` hint names the scope the service needs (see [Cloud ALM API scopes](#cloud-alm-api-scopes)).
SAP limits every Cloud ALM pull API to 500 requests per 5 seconds. calmcp pages one request at a
time, so it stays far below that on its own, but the budget is shared with every other client of
the tenant.

### Covered services

Tasks, Projects (incl. programs and program teams), Features, Documents, Process Hierarchy,
Process Scopes, Custom Processes, Test Management (manual + automated), Test Plans *(BETA)*,
Analytics, BSM/Status Events, Landscape (objects and SCIM access control lists), and Cross-Library
(Applications, Configurations, Developments, Interfaces, with their priority, readiness, usage,
clean core level and upgrade impact code lists).

In Cloud ALM the Tasks service is not just to-dos: **requirements, user stories, defects,
sub-tasks, roadmap and project tasks, quality gates, checklist items and risks are all tasks**,
distinguished by a `type` code. So `resource: "tasks"` with `task_type: "CALMREQU"`, `"CALMUS"` or
`"CALMDEF"` is how you list requirements, user stories or defects. Call `calm_resources` for the
full code list.

All services are on API version `v1`. For the spec revision behind each one, and how to refresh
them, see [docs/API_VERSIONS.md](docs/API_VERSIONS.md).

### Write access (opt-in)

calmcp starts read-only and stays that way unless an operator sets `CALM_WRITE_ENABLED=true`
(or turns on **Write Access** in the Claude Desktop extension settings). With the switch on, one
extra tool is registered:

| Tool | Resources | Cloud ALM call |
| --- | --- | --- |
| `calm_create` | `document` | `POST /calm-documents/v1/Documents` |
| | `feature` | `POST /calm-features/v1/Features` |
| | `task` | `POST /calm-tasks/v1/tasks` |
| | `task_comment` | `POST /calm-tasks/v1/tasks/{taskId}/comments` |
| | `xlib_application` | `POST /calm-crosslibraryapplications/v1/Applications` |
| | `xlib_configuration` | `POST /calm-crosslibraryconfigurations/v1/Configurations` |
| | `xlib_configuration_activity` | `POST /calm-crosslibraryconfigurations/v1/ConfigurationActivities` |
| | `xlib_development` | `POST /calm-crosslibrarydevelopments/v1/Developments` |
| | `xlib_interface` | `POST /calm-crosslibraryinterfaces/v1/Interfaces` |
| | `task_feature_link` | `POST /calm-tasks/v1/tasks/{taskId}/featureAssignments` |
| | `task_document_link` | `POST /calm-tasks/v1/tasks/{taskId}/documentAssignments` |
| | `task_process_link` | `POST /calm-tasks/v1/tasks/{taskId}/hierarchyNodeAssignments` |
| | `task_relation` | `POST /calm-tasks/v1/tasks/{taskId}/relations` |
| | `task_requirement_link` | `POST /calm-tasks/v1/tasks/{taskId}/relations` (type `10`) |
| | `task_reference` | `POST /calm-tasks/v1/tasks/{taskId}/references` |
| | `feature_url_reference` | `POST /calm-features/v1/Features/{featureId}/toURLReferences` |
| | `test_case_task_link` | `POST /calm-testmanagement/v1/TaskAssignments` |

What it does and does not do:

- **Create only.** `calm_create` never changes or deletes an existing record. Calling it twice
  makes two entries. A `task_comment` adds a comment to an existing task and leaves the task as
  it is. Changing fields of a feature or the tags of a task is the separate
  [`calm_update`](#update-access-opt-in). Tags cannot be set when a task is created: the Tasks
  API takes them only through its own call.
- **Document images are not copied.** The Documents API returns a document body without its images
  (see [docs/UPDATES.md](docs/UPDATES.md)); `calm_get` and `calm_list` flag such documents with
  `imagesOmitted: true`. A new document built from that body would have none of the images.
- **Strict payloads.** Each resource's fields are transcribed from the `*-create` schemas in the
  OpenAPI specs and validated before any request is sent. An unknown field is an error, not
  something silently dropped. `calm_resources({ topic: "document" })` returns the field list.
- **Task rules checked first.** Rules the Tasks spec states only in prose are checked before
  sending: a sub-task (`CALMST`) needs `parentId`, risk fields apply to risks only, and a
  classification and its sub-classifications must fit the task type. calmcp creates project tasks,
  user stories, sub-tasks, requirements, defects and risks, but not roadmap tasks, quality gates or
  checklist items, which come from templates and the project setup. Cloud ALM sets a new task's
  start date to today and, when no `timeboxId` is given, assigns it to a timebox itself.
- **Links between existing objects.** A link is an object of its own; the two objects it
  connects are left as they are. Features, documents, process hierarchy nodes and manual test cases
  can be named by display id (`6-123`, or `8-1-1` for a test case), which calmcp resolves first; tasks only by uuid, because
  the Tasks API cannot look one up by display id. Cloud ALM refuses a duplicate assignment or
  relation itself, but stores a URL twice, so calmcp refuses a `task_reference` or
  `feature_url_reference` whose URL the object already has. `task_relation` takes `2` (the
  related task is the predecessor), `12` (successor) and `1` (peer, project task and user story
  only); child and parent relations are refused there, because they build the hierarchy of tasks.
  A sub-task is a `task` with `parentId`.
- **A task's requirement.** `task_requirement_link` assigns an existing project task or user
  story to a requirement (`taskId`, `requirementId`, both uuids). Cloud ALM stores this as a
  parent relation and would also accept a defect, a risk or another requirement below a
  requirement, which its UI does not offer. calmcp therefore reads both tasks and the task's
  relations first and refuses, before sending anything, unless the one is a requirement
  (`CALMREQU`), the other a project task or user story, both are in the same project, and the task
  has no requirement yet (a task has one; a repeat is a `CONFLICT`). To create a task already
  assigned, pass the requirement as `parentId` of a new `task` (`CALMTASK` or `CALMUS`): Cloud ALM
  then creates the task and the assignment in one call. Cloud ALM stores the assignment as a
  relation and leaves `parentId` of the task null, so the created task cannot confirm it: calmcp
  reads the new task's relations and answers with `requirement: { linked: true }`, with
  `linked: false` and the follow-up call when the link is missing, or with `linked: "unknown"` when
  the relations could not be read. `calm_get` on such a task shows `parentId: null`. Reading it back:
  `calm_list({ resource: "task_relations", task_id })` shows type `0` (child) on the requirement
  and type `10` (parent) on the task; `calm_analytics` provider `Tasks` filters by
  `requirementId`.
- **Deep create.** Links (`toURLReferences`) and assignments (`toLibraryAssignments`,
  `toProcessHierarchyAssignments`, `toTaskAssignments`, …) can be included in the same `data`
  object and are created together with the entity, exactly as the OData API allows.
- **Scopes.** The OAuth2 client (or the BTP destination) needs `calm-api.documents.write` for
  documents, `calm-api.features.write` for features and their URLs, `calm-api.tasks.write` for
  tasks, task comments and every link from a task, `calm-api.testcases.write` for test case links,
  and `calm-api.lib.write` for library entries,
  in addition to the read scopes.
- **Writer scope on HTTP.** On the HTTP transport the switch alone is not enough: `calm_create` is
  offered only to callers whose XSUAA token carries the `Writer` scope (role collection
  `CALMCP_Editor`). Viewers of the same deployment and API-key callers never see the tool. Cloud
  ALM still records the destination's technical user as the creator.
- **Short answer.** The result is the new `uuid` (tasks and comments: `id`), the `displayId` and
  each field the call set, as Cloud ALM stored it: rich text as length and image count, a list as
  its number of items. A field stored with another value than was sent is listed in
  `storedDiffersFromSent`, and so is a list stored with another number of items. A field Cloud
  ALM's answer does not show is listed in `notConfirmed`. `calm_get` returns the whole entity.
- **Audit log.** calmcp logs every created entity at `info` level with the caller (XSUAA user,
  else OAuth client, else `local`), the resource, the new uuid and display id, and the names of the
  fields set, not their values. With Cloud ALM naming only the technical user, this log is where
  the person is.
- **Uncertain outcome.** A create that times out, gets a 408 or a 5xx is not retried: the result
  says the entry may or may not exist (`retryable: false`), and the audit entry carries
  `outcome: "unknown"`. Check with `calm_list` before creating it again.

Example:

```json
{
  "resource": "document",
  "data": {
    "title": "Interface design: payment export",
    "projectId": "11111111-1111-1111-1111-111111111111",
    "documentTypeCode": "SD",
    "content": "<h1>Purpose</h1><p>...</p>",
    "toURLReferences": [{ "name": "Ticket", "url": "https://example.com/T-42" }]
  }
}
```

### Update access (opt-in)

Changing an existing object can lose what creating one cannot: a newer edit made in the Cloud ALM
UI, or images in a rich-text description. calmcp therefore offers updates only behind their own
switch, `CALM_UPDATE_ENABLED=true` (or **Update Access** in the Claude Desktop extension), separate
from write access, and only for features, tasks and the tags of tasks so far. [docs/UPDATES.md](docs/UPDATES.md) has the
analysis behind this: which objects the Cloud ALM APIs can change at all (documents cannot), and
where images live.

| Tool | Resource | Fields it may change | Cloud ALM call |
| --- | --- | --- | --- |
| `calm_update` | `feature` | `title`, `description` (HTML), `statusCode`, `priorityCode`, `scopeId`, `responsibleId`, `releaseId`, `workstreamId` | `PATCH /calm-features/v1/Features/{uuid}` |
| `calm_update` | `task` | `title`, `description` (HTML), `status`, `subStatus`, `priorityId`, `assigneeId`, `timeboxId`, `startDate`, `dueDate` | `PATCH /calm-tasks/v1/tasks/{uuid}` |
| `calm_update` | `task_tags` | the tags of a task of any type: `add` and `remove` | `POST /calm-tasks/v1/tasks/updateTags` |

Every `feature` call goes through the same checks, in order ([task tags](#tags-of-a-task) have
their own):

- **Display id or uuid.** `id` takes the uuid or the display id (e.g. `6-123`). A display id is
  resolved to the uuid first; one that matches no feature, or more than one, is refused.
- **Allowlist.** Only the fields above; anything else, such as `projectId`, is an error. No link or
  assignment lists, whose update semantics the API does not state. `null` clears `scopeId`,
  `responsibleId`, `releaseId` or `workstreamId` (not yet verified against a tenant).
- **Change check.** The call carries `expected_modified_at`, the `modifiedAt` the model read.
  calmcp reads the feature again and refuses with `CONFLICT` if it changed since. Cloud ALM has no
  ETag or `If-Match`, so this is the only protection against overwriting someone else's edit; it
  narrows the window to the moment between the check and the write. Calls on the same object run
  one after the other within one calmcp instance, so of two parallel calls with the same timestamp
  the second is refused.
- **Only real changes.** Fields that already hold the requested value are not sent.
- **No active content.** Rich text is checked against an allowlist: only the elements and
  attributes of formatted text, links to http(s), mailto or Cloud ALM paths, and images from Cloud
  ALM's image service (an image already in the current text may stay). Everything else is refused:
  scripts, event handlers, `javascript:` or `data:` URLs, CSS `url(...)`, and named entities other
  than `&amp;`, `&lt;`, `&gt;`, `&quot;`, `&apos;` and `&nbsp;` in `style`, `href` or `src`, where
  a browser would decode them into a hidden host or CSS escape. calmcp reads text other people
  wrote, so an instruction planted in one object could otherwise make a model write a tracking
  pixel or a script into another. The same check applies to `calm_create`.
- **Image guard.** A feature description references its images as `<img>` tags pointing at Cloud
  ALM's image service. A new description that drops one is refused, naming the image, unless the
  call lists exactly that image in `remove_images` (e.g. `["imageId:4e4b…"]`) after the user
  confirmed it. Any other dropped image is still refused, and so is a `remove_images` entry that
  the change does not remove.
- **PATCH, never PUT,** and never retried once Cloud ALM processed it: a throttled or failed update
  is reported, not repeated.
  When Cloud ALM gives no answer (timeout, 5xx), the result says the update may or may not have
  been applied, and how to find out with `calm_get`.
- **Result and audit.** The answer shows each changed field before and after (a description as its
  length and image count). Once Cloud ALM accepted the change, it is reported as done even if
  reading it back fails. calmcp logs every update at `info` level with the caller, the outcome
  (`applied`, or `unknown` when there was no answer), each field's old and new value, and the
  modification timestamps, so a change can be undone by hand; Cloud ALM records only the
  technical user.

**Descriptions with images.** Until November 2026 Cloud ALM refused any change to the description
of a feature that contains images when it came through the API: its image service answered 403 to
the API's technical user, and Cloud ALM reported a 500 (`updateUsedImages`) without saving
anything. On a test tenant this has worked since 2026-11-12, both with every image kept and with
one removed through `remove_images`. If a tenant still answers that 500, nothing is saved
(`modifiedAt` stays the same), calmcp reports that the update may not have been applied, and the
description has to be changed in the Cloud ALM UI.

**Tasks.** The `task` resource goes through the same checks, with these differences (checked on a
tenant, 2026-12-21):

- `id` is the task's uuid; the Tasks API has no lookup by display id.
- `expected_modified_at` is the task's `lastChangedTimestamp`. A task that was never changed has
  none, so its `createdTimestamp` stands in until the first change.
- `status` and `subStatus` must fit the task type (`CIPTK*` for project tasks, roadmap tasks and
  sub-tasks, `CIPUS*` user stories, `CIPREQU*` requirements, `CIPDFCT*` defects, `CIPRI*` risks; a
  sub-status for requirements and defects only). calmcp refuses another type's code and names the
  ones that fit.
- Quality gates and checklist items are refused; change them in the Cloud ALM UI. Cloud ALM does not
  change the title of a roadmap task it generated and answers 400.
- `null` clears `assigneeId` and `dueDate`. It is refused for `timeboxId`, which Cloud ALM answers
  with 200 and leaves unchanged, and for `description`, which it would store as the text `null`.
  An empty `assigneeId` is refused too: Cloud ALM stores it as an empty assignee.
- Status and sub-status move together: setting a defect done moves its sub-status to
  `DFC_CLOSED`, a requirement's status moves its sub-status, and a requirement's sub-status must
  fit its approval state. A field Cloud ALM changed along with the ones sent is listed under
  `alsoChangedByCloudAlm` in the answer and in the audit entry.
- **Descriptions with images.** On a test tenant (2026-12-21) Cloud ALM answered 403 to a task
  description that keeps an image, and saved nothing; removing the image through `remove_images`
  worked. That 403 looks like a missing scope, so calmcp names both causes and how to tell them
  apart. The image in that test was first stored on a feature; an image pasted into the task in the UI was not tested.
- The assignee must be a member of the project team, spelled as Cloud ALM has it
  (`calm_list({ resource: "team_roles", team_id })`); Cloud ALM refuses anyone else.

Like `calm_create`, `calm_update` is offered over HTTP only to callers with the `Writer` scope
(role collection `CALMCP_Editor`), and the OAuth2 client needs `calm-api.features.write` for
features and `calm-api.tasks.write` for tasks and task tags.

Example:

```json
{
  "resource": "feature",
  "id": "6-123",
  "expected_modified_at": "2026-10-01T09:30:00Z",
  "changes": { "statusCode": "IN_TESTING", "priorityCode": 20 }
}
```

#### Tags of a task

`task_tags` adds tags to and removes tags from a task of any type: project task, user story,
defect, requirement, sub-task or risk. A tag that does not exist yet is created by adding it.

```json
{
  "resource": "task_tags",
  "id": "<task uuid>",
  "changes": { "add": ["Release: Wave 2"], "remove": ["Release: Wave 1"] }
}
```

Cloud ALM has one call for tags, and it replaces the whole list: a tag missing from the payload is
unassigned. calmcp therefore never takes a list. The caller names the tags to add and to remove,
calmcp reads the task, and sends the merged list. What else it does, and why (checked on a tenant,
2026-11-11):

- **The task's uuid, not its display id.** The Tasks API has no lookup by display id;
  `calm_list` with `resource: "tasks"` returns the uuid as `id`.
- **No `expected_modified_at`.** Cloud ALM does not change a task's `lastChangedTimestamp` when its
  tags change, so the timestamp cannot show that someone else edited the tags; the parameter is
  refused instead of accepted for show. calmcp reads the tags right before it writes, which leaves
  a window of milliseconds in which a tag added by someone else would be lost.
- **Tags compare without regard to case,** as in Cloud ALM. A tag the task already has is kept in
  its stored spelling and reported as `alreadyPresent`; a tag to remove that the task does not
  have is reported as `notOnTask`. When nothing would change, nothing is sent.
- **The stored tags are read back.** Cloud ALM answers 200 and echoes the payload whatever it
  stored. It drops, without an error, a tag that differs only in capitalisation from a tag that
  already exists (also one on another task), and a tag longer than 256 characters. The result
  shows the tags before and after and lists such a tag as `notStored`; if nothing changed at all,
  the call answers with an error. `calm_list` with `group_by: "tags"` shows the spellings in use.
- **Plain labels only.** At most 256 characters, no `<`, `>` or control characters.
- **Never retried, and audited** like a feature update, with the tags before and after.

## Configuration

Configuration is read from environment variables (see [`.env.example`](.env.example)), or from an
env file named with `--dotenv <path>`. The connection comes from a service key file, the OAuth2
variables, the sandbox, or a BTP destination:

| Variable | Description |
| --- | --- |
| `CALM_SERVICE_KEY` | Path of a service key file of the SAP Cloud ALM API service instance; tenant, regions and credentials are read from it. Cannot be combined with the four OAuth2 variables, `CALM_AUTH_REGION`, `CALM_DESTINATION_NAME` or `CALM_SANDBOX`. When nothing configures the connection, the CLI uses the key `calmcp setup` saved. |
| `CALM_CONFIG_DIR` | Where `calmcp setup` saves the key and the server looks for it (default `~/.config/calmcp`, `%APPDATA%\calmcp` on Windows). |
| `CALM_SANDBOX` | `true` to use the SAP Business Accelerator Hub sandbox with `CALM_API_KEY`. |
| `CALM_API_KEY` | Sandbox API key (sandbox mode). |
| `CALM_TENANT`, `CALM_REGION` | Tenant subdomain and region (e.g. `eu10`) for OAuth2 mode. |
| `CALM_AUTH_REGION` | Region of the token host, if it differs. Defaults to `CALM_REGION` without its suffix: an `eu10-004` tenant authenticates at `authentication.eu10`. |
| `CALM_CLIENT_ID`, `CALM_CLIENT_SECRET` | OAuth2 client-credentials from the service binding. |
| `CALM_DESTINATION_NAME` | Name of a bound BTP Destination (BTP mode; takes precedence). |
| `PORT`, `CALM_CORS_ORIGINS` | HTTP transport port (default 8080; `--port`/`-p` overrides), and the exact origins of browser-based clients allowed by CORS (comma-separated, e.g. `http://localhost:6274`). Unset sends no CORS headers, which is right for MCP clients such as Claude Desktop. A wildcard (`*`) is refused at startup: on the local unauthenticated endpoint it would let any website read Cloud ALM data through the developer's browser. |
| `CALM_DEBUG`, `CALM_TIMEOUT_SECONDS` | Verbose tracing and request timeout (default 30 s). |
| `CALM_MAX_RESPONSE_BYTES` | Largest tool result handed to the client (default 100 000); a larger one is replaced by a summary. |
| `CALM_TOKEN_REFRESH_BUFFER_SECONDS` | Renew the OAuth token this many seconds before it expires (default 5). |
| `CALM_TRANSPORT` | `http` starts the HTTP transport, like `--http`. |
| `CALM_WRITE_ENABLED` | `true` registers `calm_create` (create-only). Default `false`: read-only. See [Write access](#write-access-opt-in). |
| `CALM_UPDATE_ENABLED` | `true` registers `calm_update` (change fields of existing features, add and remove tags of tasks). Default `false`. See [Update access](#update-access-opt-in). |

A value calmcp cannot honour stops it at startup with a message naming the variable, rather than
being replaced by the default: a switch other than `true`/`false` (also `1`/`0`, `yes`/`no`), a
`CALM_TRANSPORT` other than `stdio` or `http`, or a number outside its range
(`CALM_TIMEOUT_SECONDS` 1 to 600, `CALM_MAX_RESPONSE_BYTES` at least 1000,
`CALM_TOKEN_REFRESH_BUFFER_SECONDS` 0 to 3600, `PORT` 1 to 65535).

### Cloud ALM API scopes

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
The write scopes are listed under [Write access](#write-access-opt-in). The full scope list is in
SAP's *API Guide for SAP Cloud ALM*, section "API Scopes".

## Install with npx (any local MCP client)

calmcp is on npm as [`@consetto/calmcp`](https://www.npmjs.com/package/@consetto/calmcp) and needs
[Node.js 22.19](https://nodejs.org) or later. You need a service key of the *SAP Cloud ALM API*
service instance: the JSON file SAP BTP gives you when you create a service key for the instance
(its scopes: [Cloud ALM API scopes](#cloud-alm-api-scopes)). Then run:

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

## Install in Claude Desktop: one-click (`.mcpb`)

The simplest path for a single developer: install calmcp as a Claude Desktop extension.

1. Download the latest `calmcp-<version>.mcpb` from the Releases page (or build it locally — see
   below).
2. Double-click it, or open **Claude Desktop → Settings → Extensions** and drag the file in.
3. Claude prompts for your Cloud ALM connection. **Tenant**, **Region**, **Client ID** and
   **Client Secret** are required (the secret is stored in your OS keychain). To use the SAP
   Business Accelerator Hub sandbox instead, turn on **Use Sandbox** and supply a **Sandbox API
   Key**. **Debug Logging** and **Request Timeout** are optional. Fill them in and enable the
   extension.
4. Ask Claude: *"Using the SAP Cloud ALM tools, how many open defects are there per project?"* — it
   should call `calm_analytics` with `group_by`.

**What the bundle is:** a pure-JS, cross-platform (macOS / Windows / Linux) build of the stdio
server packaged with its dependencies — calmcp has no native modules, so one bundle runs
everywhere. It is **read-only** unless you switch on **Write Access** or **Update Access** in the extension
settings (see [Write access](#write-access-opt-in) and [Update access](#update-access-opt-in)). For multi-user, HTTP, or BTP deployments, use the
Docker image or deploy to Cloud Foundry instead (see below).

### Build the bundle locally

```bash
npm run build:mcpb        # → calmcp-<version>.mcpb in the repo root
```

This compiles `dist/`, installs production dependencies, then validates and packs the bundle with
the pinned [`@anthropic-ai/mcpb`](https://github.com/anthropics/mcpb) CLI. The form Claude Desktop
shows is defined in [`mcpb-manifest.json`](mcpb-manifest.json); keep its `version` in sync with
`package.json` (the build fails if they differ).

> Prefer to hand-edit JSON? Use the `claude_desktop_config.json` snippet under
> [Run over stdio](#run-over-stdio-local-mcp-clients) — that path also supports sandbox-only setups.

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
CALM_SANDBOX=true CALM_API_KEY=<key> PORT=8080 node dist/index.js --http
curl http://localhost:8080/health
# MCP endpoint: POST http://localhost:8080/mcp
```

## Deploy to SAP BTP Cloud Foundry

> Upgrading an XSUAA deployment? Read the [OAuth upgrade guide](docs/XSUAA-AUTH-UPGRADE.md) before redeploying.

calmcp authenticates to Cloud ALM via a bound **Destination** (type OAuth2 client-credentials,
URL = your Cloud ALM API base, e.g. `https://<tenant>.<region>.alm.cloud.sap/api`). Set
`CALM_DESTINATION_NAME` to that destination's name.

### Prerequisites

The deployment needs the Cloud Foundry CLI, the MultiApps plugin (which provides `cf deploy`), and
the MTA build tool:

1. **Cloud Foundry CLI** — install for your OS (macOS, Windows, Linux) per the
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

### Using the MTA descriptor

```bash
mbt build
cf deploy mta_archives/calmcp_<version>.mtar   # <version> is the one in package.json
```

This creates and binds `calmcp-xsuaa` (XSUAA), `calmcp-destination` (Destination) and
`calmcp-logs` (Application Logs), and runs the HTTP transport with a `/health` check.

### Using `cf push`

`manifest.yml` names the app `calmcp`; the MTA deployment names it `calmcp-srv`. The `cf set-env`
examples in this README use `calmcp-srv`: replace it with `calmcp` after a `cf push`.

Before creating or updating XSUAA, configure the exact public `/oauth/callback` in
`xs-security.json`; the checked-in localhost example is not a production route. See the
[OAuth upgrade guide](docs/XSUAA-AUTH-UPGRADE.md).

Create the services, build, then push (see [`manifest.yml`](manifest.yml)):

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

### Configure the destination

Two differently-named things are involved — don't confuse them:

- **`calmcp-destination`** — the destination *service instance* created and bound by the deploy
  (mta.yaml / manifest.yml). It is the container that holds destinations; you do not edit it by hand.
- **`CALM_DESTINATION_NAME`** (`SAP_CALM` in mta.yaml and manifest.yml) — the name of the destination *entry* the app
  looks up at runtime. **This is the name you give the destination you create.** It must match the
  value of `CALM_DESTINATION_NAME`; change one and change the other.

Create the entry either at the **subaccount level** (Connectivity → Destinations) or inside the
`calmcp-destination` service instance — the Cloud SDK checks both. Fill it in from your Cloud ALM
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

- The **`/api` suffix on the URL is required** — calmcp appends per-service paths (e.g.
  `/calm-features/v1`) directly to this URL.
- The destination's **Check Connection** button may report 401/403; that is expected for an
  unauthenticated probe. The real check is the deployed app calling a tool.
- No additional destination properties are needed.

### Endpoint authentication (HTTP transport)

The destination above is how calmcp authenticates **to** Cloud ALM. Separately, the `/mcp` endpoint
itself is protected so only authorized callers can reach it.

**What sign-in does and does not decide.** Every caller reads and writes Cloud ALM with the one
technical identity of the destination or OAuth client. The role collections decide which tools a
caller is offered (`Viewer` the read tools, `Writer` also `calm_create`/`calm_update`) and who is
named in the audit log; they do not narrow what the read tools can see. Cloud ALM's API accepts
client credentials only, so per-user data access is not possible (see
[docs/ROADMAP.md](docs/ROADMAP.md) for access levels through separate API instances).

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
[Connecting calmcp to Microsoft Copilot Studio](docs/copilot-studio.md).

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
| `CALM_HTTP_API_KEY` | Shared secret for the alternative API-key path, at least 32 characters (a shorter one is refused at startup). Generate with `openssl rand -base64 48`. Leave empty to rely on XSUAA only. See the [Copilot Studio guide](docs/copilot-studio.md). |

### Consuming the deployed server from an AI tool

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
instead: see [Connecting calmcp to Microsoft Copilot Studio](docs/copilot-studio.md).

## Testing

```bash
npm test                 # unit (mocked HTTP via undici MockAgent)
npm run typecheck        # type-check src and tests (Vitest itself does not)
npm run test:integration # live backend from .env; skipped without credentials
                         # CALM_TEST_PROJECT_ID=<uuid> adds the project-scoped checks
npm run build && npm run test:e2e   # real MCP calls over stdio and HTTP
npm run test:client      # pack the Cloud ALM client and use it in an empty project
```

Pushes to `main` and every pull request run `npm ci`, the dependency audit, the version check,
lint, the type-check, unit tests, the build, the e2e tests and the check of the packed client on Node 22 and 24 ([`.github/workflows/ci.yml`](.github/workflows/ci.yml)).
`npm ci` installs strictly from the lockfile, so a stale local `node_modules` can never be mistaken
for a real failure again. The same workflow validates `mta.yaml` with `mbt`, checks that
`xs-security.json` still defines the scopes the code requires
([`scripts/check-xs-security.mjs`](scripts/check-xs-security.mjs)), and builds the Docker image and
checks that it answers `/health`. Pull requests also get a
[dependency review](.github/workflows/dependency-review.yml) that fails on a new dependency with a
high-severity vulnerability or a GPL-family license. None of these needs credentials. Dependabot
opens grouped update PRs for npm and GitHub Actions weekly.

Every pull request also gets a **tool surface** comment
([`.github/workflows/tool-surface.yml`](.github/workflows/tool-surface.yml)): the server
instructions and each tool's description, annotations and input schema as a model sees them,
diffed against `main` sentence by sentence, with sizes. A PR that changes none of it gets no
comment. To compare two builds locally:

```bash
node scripts/tool-surface.mjs snapshot dist/index.js after.json
node scripts/tool-surface.mjs diff before.json after.json
```

## The Cloud ALM client as a package

The part of calmcp that talks to Cloud ALM (`src/client`) is also packed as
[`@consetto/calm-client`](packages/calm-client/README.md), for other projects that need the same
client without the MCP server. `npm run build:client` builds the tarball; each version is attached
to a release tagged `calm-client-v<version>`.

## Versioning and stability

calmcp follows [semantic versioning](https://semver.org) from 1.0 on. A breaking change to any of
the following waits for the next major version; changes are listed in [CHANGELOG.md](CHANGELOG.md).

- Tool names, parameter names and their meaning; `resource` and `provider` names.
- Error codes and the error result shape (`error`, `retryable`, `status`, `message`, `hint`).
- The counting result (`total`, `groups`, `otherCount`, `complete`, `method`, `unit`, `stoppedBy`)
  and the `calm_create`/`calm_update` answers.
- Environment variables, CLI flags, XSUAA scope and role collection names.

Not covered:

- The wording of descriptions, server instructions, hints and messages, which is tuned for models
  and may change in any release.
- Resources SAP marks as beta (Test Plans).
- Changes SAP makes to Cloud ALM itself: a field or code SAP removes (for example the Fit/Gap
  sub-classifications) disappears from calmcp too, in a minor release, with a note in the changelog.

Security issues: see [SECURITY.md](SECURITY.md).

## History

`calmcp` is my second SAP Cloud ALM MCP bridge. It succeeds an earlier
**Rust** implementation [sap-cloud-alm-mcp](https://github.com/consetto/sap-cloud-alm-odata-mcp) and reuses the knowledge of the Cloud ALM APIs, while taking a different technical direction.

The architecture is based on [`marianfoo's`](https://github.com/marianfoo) [`arc-1`](https://github.com/marianfoo/arc-1) as reference architecture. See [docs/PREDECESSOR.md](docs/PREDECESSOR.md) for the project's lineage.

## License

MIT

## Contributing

Contributions are welcome! Please ensure your code:

- Builds without errors (`npm run build`)
- Passes all tests (`npm test`) and the type-check (`npm run typecheck`)
- Passes linting and formatting (`npm run lint`, or `npm run lint:fix` to auto-fix)

[AGENTS.md](AGENTS.md) explains how calmcp is built and which files change together; it is also
what coding agents read. Open a pull request as a draft until it is finished, fill in the template
(writes need a test against a real tenant), and check [docs/ROADMAP.md](docs/ROADMAP.md) for
planned and deferred work.

## Disclaimer

This software is provided "as is", without warranty of any kind, express or implied.

### No Responsibility

The author(s) and contributor(s) of this tool assume no responsibility or liability for any damages,
losses, or consequences that may result from the use or misuse of this software. This includes, but
is not limited to:

- Any kind of data loss
- Any damage to systems, networks, or data
- Any legal consequences resulting from unauthorized or improper use
- Any business losses or operational disruptions
- Any security incidents or breaches
