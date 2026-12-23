// Zod input schemas (raw shapes) for the six MCP tools (four read tools, calm_create, calm_update). The MCP SDK turns these into the JSON
// Schema advertised to clients and validates incoming arguments against them.

import { z } from 'zod';
import { ANALYTICS_PROVIDERS, TASK_TYPE_CODES } from './constants.js';
import { CREATE_RESOURCE_NAMES } from './create.js';
import { GET_RESOURCE_NAMES, LIST_RESOURCE_NAMES } from './registry.js';
import { UPDATE_RESOURCE_NAMES } from './update.js';

/** Cast a string list to the non-empty tuple shape `z.enum` requires. */
function toEnumValues(values: string[]): [string, ...string[]] {
  return values as [string, ...string[]];
}

/**
 * An id that calmcp places in a URL path segment. `encodeURIComponent` leaves dots alone, so "."
 * or ".." would climb out of the segment (e.g. `/tasks/..` resolving to the service root).
 *
 * A refinement rather than `.regex()`: the regex needs a lookahead, Zod would copy it into the
 * advertised JSON Schema as `pattern`, and model APIs that validate tool schemas with a regex
 * subset (OpenAI's strict mode, for one) then reject the whole tool list, so the host fails on
 * every turn while calmcp is enabled. A refinement emits nothing into the schema.
 */
function pathId() {
  return z
    .string()
    .min(1)
    .refine((id) => id !== '.' && id !== '..', 'must be an id other than "." or ".."');
}

// Shared OData system query options, reused by `calm_list` (OData resources) and `calm_analytics`.
// `orderby` is deliberately NOT in here: the Analytics service ignores it silently (verified on a
// tenant), so advertising it there would promise sorting that never happens. It is added to
// `calmListShape` alone.
const odataOptions = {
  filter: z.string().optional().describe('OData $filter, e.g. "status eq \'CIPDFCTOPEN\'"'),
  select: z.string().optional().describe('OData $select — comma-separated field list'),
  top: z.number().int().positive().optional().describe('Maximum number of records (page size)'),
  skip: z.number().int().nonnegative().optional().describe('Records to skip (page offset)'),
};

// Counting options, shared by `calm_list` and `calm_analytics`. These change what comes back, so
// each description says so: a model that cannot tell records from a tally will misread the result.
const countingOptions = {
  count_only: z
    .boolean()
    .optional()
    .describe(
      'Return ONLY the total number of matching records, no records at all. Use this for every ' +
        '"how many ...?" question — the answer is a few hundred bytes instead of hundreds of KB. ' +
        'Works for every resource and provider',
    ),
  group_by: z
    .string()
    .optional()
    .describe(
      'Comma-separated field name(s) to break the count down by, e.g. "status" or ' +
        '"projectName,status". Returns {total, groups:[{value,count}]} instead of records. Also ' +
        'the quickest way to discover which values a field actually takes',
    ),
  group_limit: z
    .number()
    .int()
    .positive()
    .optional()
    .describe('Maximum groups returned by group_by (default 50); the rest fold into otherCount'),
  with_count: z
    .boolean()
    .optional()
    .describe(
      'Return the total as "@count" ALONGSIDE the records (OData resources and analytics only). ' +
        'For a total without the records, use count_only instead',
    ),
};

/** Input shape for `calm_list`. */
export const calmListShape = {
  resource: z
    .enum(toEnumValues(LIST_RESOURCE_NAMES))
    .describe('Which collection to list (see calm_resources for the catalog and required params)'),
  ...odataOptions,
  ...countingOptions,
  filter: z
    .string()
    .optional()
    .describe(
      'OData $filter, e.g. "status eq \'CIPDFCTOPEN\'". OData resources only: REST resources have ' +
        'no server-side filter and reject it. calm_resources lists the parameters each resource reads',
    ),
  orderby: z
    .string()
    .optional()
    .describe(
      'OData $orderby, e.g. "priority desc". OData resources, and REST resources whose ' +
        'calm_resources entry lists orderby; any other resource rejects it',
    ),
  expand: z.string().optional().describe('OData $expand — comma-separated navigation properties'),
  project_id: pathId().optional().describe('Project id (required for tasks/deliverables/etc.)'),
  project_name: z
    .string()
    .min(1)
    .optional()
    .describe(
      'Project name instead of project_id, e.g. "S4 Transformation" (case and spacing ' +
        'ignored, otherwise exact). Works wherever project_id does; an ambiguous or unknown ' +
        'name is an error naming the candidates',
    ),
  program_id: pathId().optional().describe('Program id (required for program_teams)'),
  task_id: pathId().optional().describe('Task id (required for task sub-resources)'),
  team_id: pathId().optional().describe('Team id (required for team_roles/program_team_roles)'),
  task_type: z
    .enum(toEnumValues(TASK_TYPE_CODES))
    .optional()
    .describe('Task type filter (resource:tasks). CALMDEF = Defect'),
  status: z
    .string()
    .optional()
    .describe('Status code filter (e.g. CIPDFCTOPEN; or deployment plan status)'),
  sub_status: z.string().optional().describe('Sub-status code filter (resource:tasks)'),
  assignee_id: z.string().optional().describe('Assignee id filter (resource:tasks)'),
  tags: z.array(z.string()).optional().describe('Tag filters (resource:tasks)'),
  last_changed_date: z
    .string()
    .optional()
    .describe(
      'Last-changed date filter (resource:tasks). Prefix with an operator: gt:, eq: or lt:, ' +
        'e.g. "gt:2026-08-01"',
    ),
  last_changed_timestamp: z
    .string()
    .optional()
    .describe(
      'Last-changed timestamp filter (resource:tasks). Prefix with gt:, eq: or lt: and use ISO ' +
        '8601, e.g. "gt:2026-08-01T00:00:00Z". Use this for incremental "what changed since" queries',
    ),
  ids: z
    .array(z.string())
    .optional()
    .describe('Fetch specific tasks by id (resource:tasks); sent as a comma-separated list'),
  solution_process_id: z
    .string()
    .optional()
    .describe('Solution process id filter (resource:task_solution_process_assignments)'),
  timebox_id: z
    .string()
    .optional()
    .describe(
      'Timebox (sprint/phase) id filter (resource:tasks). Applied by calmcp after fetching, ' +
        'paging through the project automatically',
    ),
  timebox_name: z
    .string()
    .optional()
    .describe(
      'Timebox name filter, e.g. "Sprint 5" (resource:tasks). Resolved against the project\'s ' +
        'timeboxes; errors listing the known names when it does not match',
    ),
  fields: z
    .string()
    .optional()
    .describe(
      'Comma-separated field projection applied by calmcp to the returned records (any resource). ' +
        'Use it to keep responses small, e.g. "displayId,title,status,assigneeName,timeboxId". ' +
        'Unlike $select this works for REST resources too. Unknown names are rejected',
    ),
  rest_filters: z
    .record(z.string(), z.string())
    .optional()
    .describe(
      'Query parameters of the REST resources that take them (landscape_objects, ' +
        'landscape_access_control_lists, bsm_events); not OData, see filter for that',
    ),
};

/** Input shape for `calm_get`. */
export const calmGetShape = {
  resource: z
    .enum(toEnumValues(GET_RESOURCE_NAMES))
    .describe('Which single entity to fetch (see calm_resources)'),
  id: pathId().describe('Entity id (uuid, REST id, or feature display id like "6-123")'),
  expand: z
    .string()
    .optional()
    .describe('OData $expand for OData entities; REST entities reject it'),
  fields: z
    .string()
    .optional()
    .describe(
      'Comma-separated fields to keep, e.g. "displayId,title,status". Use it for large ' +
        'entities such as tasks; an unknown name is rejected with the available ones',
    ),
};

/** Input shape for `calm_analytics`. */
export const calmAnalyticsShape = {
  provider: z
    .enum(toEnumValues(ANALYTICS_PROVIDERS))
    .describe(
      'Analytics provider (e.g. Defects, Tasks, Tests). Every provider spans the whole tenant, ' +
        'so this is the only way to count without naming a project. It aggregates but does not ' +
        'sort: the service ignores $orderby, so never present its output as sorted',
    ),
  ...odataOptions,
  ...countingOptions,
  period: z
    .string()
    .optional()
    .describe(
      'Analytics time window, sent inside $filter. Format <L|C><n><H|D|W|M|Y>, e.g. "L1D" (last ' +
        'day) or "C1M" (current month). Counting defaults to "C1D" so each record is counted once',
    ),
  resolution: z
    .string()
    .optional()
    .describe(
      'Analytics bucket size, sent inside $filter: D, W, M or Y. A record appears once per ' +
        'bucket, so a wide window with a small bucket multiplies the count. Counting defaults to "D"',
    ),
};

/** Input shape for `calm_resources`. */
export const calmResourcesShape = {
  topic: z
    .string()
    .optional()
    .describe('Optional: a resource/provider name, or "recipes" for worked examples'),
};

/** Input shape for `calm_create` (registered only when write access is enabled). */
export const calmCreateShape = {
  resource: z
    .enum(toEnumValues(CREATE_RESOURCE_NAMES))
    .describe(
      'What to create: an entity ("task" incl. user story and defect, "xlib_*" a library ' +
        'entry) or a link between existing objects (*_link, task_relation, task_reference, ' +
        'feature_url_reference). calm_resources({ topic: "<resource>" }) lists the fields',
    ),
  data: z
    .record(z.string(), z.unknown())
    .describe(
      'The new entity. A document needs title and projectId (uuid), optionally content (HTML). ' +
        'A feature needs title and projectId, optionally description (HTML). ' +
        'A task needs title, projectId and type (CALMDEF defect, CALMUS user story, ...). ' +
        'A task_comment needs taskId and text. ' +
        'A link names the two objects by uuid (features, documents, process nodes and manual ' +
        'test cases also by display id, e.g. 6-123; tasks by uuid only). ' +
        'A library entry needs title. Related links and assignments (toURLReferences, ' +
        'toLibraryAssignments, ...) can be included and are created in the same call. Unknown ' +
        'fields are rejected, never dropped',
    ),
};

/** Input shape for `calm_update` (registered only when update access is enabled). */
export const calmUpdateShape = {
  resource: z
    .enum(toEnumValues(UPDATE_RESOURCE_NAMES))
    .describe(
      'What to change: "feature" or "task" (their fields), or "task_tags" (the tags of a task). ' +
        'calm_resources({ topic: "<resource>" }) lists the fields',
    ),
  id: z.string().min(1).describe('uuid of the object; a feature also by display id (e.g. "6-123")'),
  changes: z
    .record(z.string(), z.unknown())
    .describe(
      'Only the fields to change, with their new values, e.g. { "statusCode": "IN_TESTING" }. ' +
        'Fields not named stay as they are. Unknown fields are rejected, never dropped. ' +
        'task_tags: { "add": ["Release: Wave 2"], "remove": ["Old"] }; other tags stay',
    ),
  expected_modified_at: z
    .string()
    .min(1)
    .optional()
    .describe(
      'Required for feature (modifiedAt) and task (lastChangedTimestamp, or createdTimestamp ' +
        'while that is null), exactly as calm_get returned it. ' +
        'The update is refused if the object changed since, so an edit made in the meantime is ' +
        'never overwritten. Not for task_tags',
    ),
  remove_images: z
    .array(z.string().min(1))
    .optional()
    .describe(
      'feature and task only. Only after the user confirmed removing exactly these images: the image keys (e.g. ' +
        '"imageId:4e4b…") a new description may drop. A refused call lists them. Any other ' +
        'dropped image is still refused',
    ),
};
