# Creating and changing objects

[Back to the README](../README.md)

calmcp is read-only until an operator switches on write access, update access or both. Nothing is
ever deleted.

## Write access (opt-in)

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
  it is. Changing fields or tags of an existing object is the separate
  [`calm_update`](#update-access-opt-in). Tags cannot be set when a task is created: the Tasks
  API takes them only through its own call.
- **Document images are not copied.** The Documents API returns a document body without its images
  (see [the analysis](UPDATES.md)); `calm_get` and `calm_list` flag such documents with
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

## Update access (opt-in)

Changing an existing object can lose what creating one cannot: a newer edit made in the Cloud ALM
UI, or images in a rich-text description. calmcp therefore offers updates only behind their own
switch, `CALM_UPDATE_ENABLED=true` (or **Update Access** in the Claude Desktop extension), separate
from write access, and only for features, tasks and the tags of tasks so far. [The analysis](UPDATES.md) has the
reasoning behind this: which objects the Cloud ALM APIs can change at all (documents cannot), and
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
  `responsibleId`, `releaseId` or `workstreamId` (checked on a tenant for the first two).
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
- **Descriptions with images** can be changed with every image kept, or with one removed through
  `remove_images` (tenant, 2026-12-23, with images first stored on a feature; one pasted into the
  task in the UI was not tested). Cloud ALM answers 403 and saves nothing when an image id in the
  text is not a uuid. That 403 looks like a missing scope, so calmcp names both causes.
- **Requirements** take a new description only while their status and approval state allow it. Once
  one is in progress, Cloud ALM can refuse it with 400, and calmcp passes the reason on.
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

### Tags of a task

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
