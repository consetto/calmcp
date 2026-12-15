// Worked multi-step recipes surfaced by `calm_resources`, so clients know how to chain queries.

/** A worked, multi-step example showing an AI client how to answer a common question. */
export interface Recipe {
  question: string;
  steps: string[];
}

/** Ready-made recipes surfaced by `calm_resources` so clients know how to chain queries. */
export const RECIPES: Recipe[] = [
  {
    question: 'How many user stories are there in the tenant?',
    steps: [
      "Start here: calm_analytics({ provider: 'Tasks', group_by: 'typeID' })",
      'It uses no filter, so nothing can be silently dropped, and one call returns every task ' +
        'type with its count. Read the CALMUS row: that is the answer.',
      'The counts are entity counts. Do not compute them yourself from analytics rows: the ' +
        "service emits one row per combination of a record's dimension values, so a single task " +
        'with several tags and workstreams can produce a hundred rows or more.',
      'Analytics providers span the whole tenant, so no project_id is needed. calm_list ' +
        "resource:'tasks' cannot answer this at all, because it requires one.",
      "For a filtered count instead: calm_analytics({ provider: 'Tasks', filter: \"typeID eq " +
        "'CALMUS'\", count_only: true }). Filter by typeID, never by type: the service drops a " +
        'filter it does not honour without erroring and then counts ALL tasks, which looks like a ' +
        'plausible answer. calmcp flags that when it can detect it, but the group_by above avoids ' +
        'the trap entirely.',
      'Never list the records and count them: a few hundred tasks are hundreds of KB and your ' +
        'client will truncate the response.',
      'The number is a daily snapshot. For a live count of one project use calm_list({ resource:' +
        " 'tasks', project_id: '<uuid>', task_type: 'CALMUS', count_only: true }), and expect the " +
        'two to differ.',
    ],
  },
  {
    question: 'How many open defects are there per project?',
    steps: [
      "calm_analytics({ provider: 'Defects', group_by: 'projectName,defectStatus' })",
      'Returns { total, groups: [{ values, count }, ...] }: a few hundred bytes rather than a ' +
        'few hundred KB. Add up the groups whose defectStatus is not DFC_CLOSED.',
      'defectStatus holds the defect sub-status (DFC_NEW, DFC_INP, DFC_RETEST_REQ, ' +
        'DFC_POSTPONE, DFC_CLOSED), not the CIPDFCT... status of calm_list: a filter on ' +
        "'CIPDFCTOPEN' matches nothing here. For one sub-status: filter: \"defectStatus eq " +
        "'DFC_NEW'\", group_by: 'projectName'.",
      'Sanity-check any filtered analytics number against the same call without the filter. If ' +
        'the two totals match, the service ignored the filter rather than applying it.',
      "Swap projectName for 'priority', 'team' or 'assignee' to break the same set down " +
        'another way.',
      'On the Defects provider the status dimension is `defectStatus`, not `status`. Call ' +
        "calm_resources({ topic: 'Defects' }) for the full field list.",
    ],
  },
  {
    question: 'What was the daily maximum of a monitoring metric per system last week?',
    steps: [
      "Find the metric id: calm_analytics({ provider: 'Metrics', group_by: 'metricName,metricId', " +
        "period: 'L7D' })",
      "Then: calm_analytics({ provider: 'Metrics', filter: \"metricId eq '<id>'\", period: " +
        "'L7D', resolution: 'D', select: 'date,serviceName,valueMax' })",
      'Filter by metricId, never by metricName: the service drops a metricName filter and ' +
        'returns every metric, so calmcp refuses it.',
      'Selecting only some dimensions plus a measure makes the service aggregate: one row per ' +
        'system and day instead of one per metric label. valueSum and valueAvg work the same way.',
      'Leave out metricLabel unless you need it: it is long and quickly fills the response.',
    ],
  },
  {
    question: 'How many user stories are open in project X, by sprint?',
    steps: [
      "calm_list({ resource: 'tasks', project_name: 'X', task_type: 'CALMUS', status: " +
        "'CIPUSOPEN', group_by: 'timeboxId' })",
      'project_name is resolved to the project id first; an ambiguous or unknown name is an ' +
        'error naming the candidates. Pass project_id instead when you already have it.',
      'The Tasks REST API has no count of any kind, so calmcp pages through and returns only the ' +
        'tally. This is a live read, unlike the analytics snapshot.',
      'Drop group_by and pass count_only: true for the plain total.',
      "Resolve timebox ids to names with calm_list({ resource: 'project_timeboxes', project_id: " +
        "'<uuid>' }), which is a short list.",
    ],
  },
  {
    question: 'Show me all open defects ordered by priority',
    steps: [
      "calm_list({ resource: 'tasks', project_id: '<uuid>', task_type: 'CALMDEF', status: " +
        "'CIPDFCTOPEN', fields: 'displayId,title,priorityId,assigneeName,dueDate' })",
      'Then sort the returned records by priorityId yourself. Nothing in Cloud ALM sorts these for ' +
        'you: the Tasks REST endpoint has no sort parameter, and calm_analytics does not sort ' +
        '(the service ignores $orderby, so calmcp does not offer it). Never present analytics ' +
        'output as sorted.',
      'Priority codes rank 10 Very High, 20 High, 30 Medium, 40 Low, so ascending code order is ' +
        'descending urgency.',
      "For how many rather than which: calm_analytics({ provider: 'Defects', group_by: " +
        "'priority,defectStatus' }) counts defects per priority and sub-status tenant-wide; " +
        'leave out the DFC_CLOSED groups.',
    ],
  },
  {
    question: 'Which user stories are open in Sprint 5?',
    steps: [
      "calm_list({ resource: 'tasks', project_id: '<uuid>', task_type: 'CALMUS', status: 'CIPUSOPEN', timebox_name: 'Sprint 5', fields: 'displayId,title,status,assigneeName,dueDate' })",
      'Always pass `fields` for tasks: a task has 67 attributes, so an unprojected list is hundreds of KB and overflows smaller agent hosts.',
      'Use timebox_id instead of timebox_name when you already resolved the sprint via project_timeboxes.',
    ],
  },
  {
    question: 'Show me the assigned Features for defect Y',
    steps: [
      "1) calm_list({ resource: 'task_feature_assignments', task_id: 'Y' }) -> collect each featureId",
      "2) calm_get({ resource: 'feature', id: '<featureId>' }) for each feature you need details on",
    ],
  },
  {
    question: 'Which tasks implement requirement X, and which requirement does task Y belong to?',
    steps: [
      "Tasks of a requirement: calm_list({ resource: 'task_relations', task_id: '<requirement " +
        "uuid>' }) and keep the entries of type '0' (child); relationTaskId is the task.",
      "Requirement of a task: calm_list({ resource: 'task_relations', task_id: '<task uuid>' }) " +
        "and take the entry of type '10' (parent). A task has at most one. For a sub-task the " +
        'parent is its task, not a requirement.',
      "Counts without ids, tenant-wide: calm_analytics({ provider: 'Tasks', filter: " +
        "\"requirementId eq '3-52'\", group_by: 'typeID' }) takes the requirement's display id.",
    ],
  },
  {
    question: 'Create a project task for requirement X with the same assignee and tags',
    steps: [
      'Needs write access (calm_create) and, for the tags, update access (calm_update).',
      "1) calm_get({ resource: 'task', id: '<requirement uuid>', fields: " +
        "'id,projectId,title,assigneeId,tags' })",
      "2) calm_create({ resource: 'task', data: { type: 'CALMTASK', projectId, title, assigneeId, " +
        "parentId: '<requirement uuid>' } }). parentId assigns the new task to the requirement " +
        'in the same call. Confirm title and project with the user first. The answer says ' +
        'requirement: { linked: true } once calmcp has seen the link. Cloud ALM keeps it as a ' +
        'relation (type 10 in task_relations of the new task); parentId of the task stays null.',
      "3) calm_update({ resource: 'task_tags', id: '<new task id>', changes: { add: [<the " +
        "requirement's tags>] } }). Tags cannot be set while creating.",
      "For a task that already exists use calm_create({ resource: 'task_requirement_link', " +
        'data: { taskId, requirementId } }) instead of step 2.',
    ],
  },
  {
    question:
      'Which transports belong to feature 6-123, and which feature carries transport K900123?',
    steps: [
      "Feature to transports: calm_list({ resource: 'features', filter: \"displayId eq '6-123'\", " +
        "select: 'displayId,title', expand: 'toTransports,toTransportReferences' })",
      "Transport to feature: calm_list({ resource: 'feature_transports', filter: \"id eq " +
        "'K900123'\", expand: 'parent' }); repeat on feature_transport_references, which holds " +
        'transports referenced by hand rather than assigned by the transport integration.',
      'A transport carries only its id and the feature uuid (parent_uuid). Its status and import ' +
        'history are not part of the Features API, so do not infer from it whether a transport ' +
        'reached production.',
    ],
  },
];
