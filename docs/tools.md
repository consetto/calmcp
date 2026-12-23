# Tools of the SAP Cloud ALM MCP server

[Back to the README](../README.md)

What the read tools do beyond the overview in the README: worked examples, small responses, exact
counts, errors, and the Cloud ALM services behind them. For `calm_create` and `calm_update` see
[Creating and changing objects](write-access.md).

## Tools

| Tool | Purpose |
| --- | --- |
| `calm_list` | List/query any collection: tasks (incl. **requirements**, **user stories** and **defects**), projects, features, documents, test cases, hierarchy nodes, cross-library objects, landscape objects, status events, code lists. OData resources accept `filter`, `select`, `expand`, `orderby`; most resources page with `top`/`skip` (`calm_resources` lists the parameters of each); REST resources accept contextual params (`project_id`, or `project_name` resolved to it, `task_id`, `task_type`, `timebox_id`/`timebox_name`, …). `fields` projects the response on any resource; `count_only`/`group_by` return a live count instead of the records. |
| `calm_get` | Fetch a single entity by id (a feature also by display id, e.g. `6-123`). |
| `calm_analytics` | Query an analytics provider (`Defects`, `Tasks`, `Tests`, …). Providers span the whole tenant, so `count_only`/`group_by` here answer "how many across all projects". It aggregates but does **not** sort: `$orderby` is silently ignored by the service, so it is not offered. |
| `calm_resources` | Discovery: the catalog of resources/providers, per-provider analytics dimensions and measures, the task type/status/priority code lists, and worked recipes. With write or update access on, also the fields `calm_create` and `calm_update` accept, per resource by `topic`. |
| `calm_create` | **Only when `CALM_WRITE_ENABLED=true`.** Create a new document, feature, task (incl. user story, defect, requirement, sub-task, risk), task comment or library entry (cross-library application, configuration, configuration activity, development, interface), or link existing objects. Never changes or deletes. See [Write access](write-access.md#write-access-opt-in). |
| `calm_update` | **Only when `CALM_UPDATE_ENABLED=true`.** Change fields of an existing feature or task, guarded against overwriting concurrent edits and losing images, or add and remove tags of a task (user story, defect, ...). See [Update access](write-access.md#update-access-opt-in). |

## Worked examples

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

## Keeping responses small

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

## Counting and breakdowns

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

## Errors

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
A `FORBIDDEN` hint names the scope the service needs (see [Cloud ALM API scopes](configuration.md#cloud-alm-api-scopes)).
SAP limits every Cloud ALM pull API to 500 requests per 5 seconds. calmcp pages one request at a
time, so it stays far below that on its own, but the budget is shared with every other client of
the tenant.

## Covered services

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
them, see [docs/API_VERSIONS.md](API_VERSIONS.md).
