// The analytics catalogue: which providers exist and, for the common ones, which fields they filter
// on, return and measure, plus the traps worth stating before a caller hits them.

/**
 * Analytics providers — the entity sets exposed by the Analytics OData service. Each is queried
 * via `calm_analytics provider:<name>`. Each supports `$filter` and aggregates server-side, making
 * this the right tool for tenant-wide totals and breakdowns. It does not sort: the service accepts
 * `$orderby` and ignores it.
 */
export const ANALYTICS_PROVIDERS: string[] = [
  'Requirements',
  'Projects',
  'Tasks',
  'Defects',
  'Tests',
  'Features',
  'ConfigurationItems',
  'Metrics',
  'Requests',
  'Exceptions',
  'StatusEvents',
  'QualityGates',
  'Jobs',
  'ServiceLevels',
  'ScenarioExecutions',
  'MonitoringEvents',
  'Messages',
];

/**
 * The dimensions and measures of one analytics provider.
 *
 * Transcribed from the endpoint descriptions in `YAML/CALM_ANALYTICS_ODATA.yaml`. The split
 * matters: the spec marks filterable dimensions with `(*)`, and the service **silently ignores**
 * a `$filter` on anything else rather than rejecting it, so filtering on a non-filterable field
 * returns unfiltered rows that look like a valid answer.
 */
export interface ProviderFields {
  /**
   * The field identifying one entity. An analytics row is not an entity: the service emits one row
   * per combination of a record's dimension values, so a single task with several tags and
   * workstreams produces many rows (192, in one observed case). Counting rows therefore massively
   * overstates the entity count, and only a distinct count over this field is meaningful.
   */
  identity?: string;
  /**
   * The measure holding the entity count. Selecting it together with dimensions makes the service
   * aggregate server-side and return one pre-counted row per group.
   */
  countMeasure?: string;
  /** Dimensions usable in `$filter`. */
  filterable: string[];
  /** Dimensions returned but not usable in `$filter`. */
  dimensions: string[];
  /** Measures, pre-aggregated per bucket by the service. */
  measures: string[];
  /**
   * Fields a real tenant was seen to drop from `$filter` without an error, each with what to use
   * instead. `calm_analytics` refuses a filter naming one before sending anything: the service
   * would answer with every row, which reads as a filtered result. List only fields verified on a
   * tenant; for the rest, the count path compares against an unfiltered baseline.
   */
  ignoredFilters?: Record<string, string>;
  /**
   * True when the entry is transcribed from the spec and no filter was checked on a tenant (for
   * want of data there). Such entries are left out of the full `calm_resources` catalogue, which
   * every client reads, and carry {@link SPEC_ONLY_NOTE} under their own topic.
   */
  specOnly?: true;
  /** Provider-specific traps worth stating before a caller hits them. */
  notes?: string[];
}

/** What a caller should know about a field list taken from the spec alone. */
export const SPEC_ONLY_NOTE =
  'Transcribed from the API spec; no filter of this provider has been checked on a tenant. The ' +
  'spec has been wrong before (it marks fields filterable that the service drops, and the other ' +
  'way round). When a filtered count equals the unfiltered one, calmcp flags it ' +
  '(filterVerified:false); group_by on the field is the reliable check.';

/** Control properties every provider accepts in `$filter`. */
const CONTROLS = ['period', 'resolution', 'timeZone', 'firstWeekDay', 'timestampFormat'];

/**
 * Time dimensions of the monitoring providers, spelled as responses carry them: the spec writes
 * `dayOfweek`, `Hour` and `Minute`, but rows hold `dayOfWeek`, `hour` and `minute`.
 */
const TIME_DIMENSIONS = ['timestamp', 'date', 'week', 'dayOfWeek', 'hour', 'minute'];

/**
 * What a provider's personal-data field needs, per SAP's API guide. The scope belongs to the Cloud
 * ALM API service instance behind calmcp, so the model can only report it, not fix it.
 */
function personalDataNote(field: string, scope: string): string {
  return (
    `\`${field}\` is personal data: it needs the scope ${scope} on the Cloud ALM API service ` +
    `instance behind calmcp. If \`${field}\` comes back empty or unreadable, that scope is missing.`
  );
}

/** What rows of private and protected projects need, per SAP's API guide. */
const RESTRICTED_PROJECTS_NOTE =
  'Rows of private and protected projects need the scopes calm-api.projects.private.read and ' +
  'calm-api.projects.protected.read. A total lower than the Cloud ALM UI shows can mean they are ' +
  'missing.';

/**
 * Field catalogues for the analytics providers, from `YAML/CALM_ANALYTICS_ODATA.yaml`.
 *
 * A provider absent from this map (ConfigurationItems) has no field list in the spec, and
 * `calm_resources` says so rather than inventing field names; `group_by` is the reliable way to
 * discover what it actually returns. Entries marked `specOnly` were not checked on a tenant.
 */
export const ANALYTICS_PROVIDER_FIELDS: Record<string, ProviderFields> = {
  Tasks: {
    identity: 'taskGUID',
    countMeasure: 'counter',
    filterable: [
      'project',
      'scope',
      'requirementId',
      'requirementGUID',
      'parentTask',
      'parentTaskId',
      'status',
      'phase',
      'role',
      // Not marked filterable by the spec, but honoured by the service; see `notes`. The spec
      // marks `type` filterable, but the service drops it: see `ignoredFilters`.
      'typeID',
      'priority',
      'processor',
      'overDue',
      'team',
      'period',
      'resolution',
      'timeZone',
      'firstWeekDay',
      'timestampFormat',
    ],
    dimensions: [
      'projectName',
      'scopeName',
      'requirement',
      'name',
      'type',
      'statusText',
      'taskGUID',
      'taskId',
      'dueDate',
      'timeboxName',
      'release',
      'process',
      'workstream',
      'tag',
      'timestamp',
      'date',
      'week',
      'dayOfWeek',
    ],
    measures: ['counter', 'storyPoint', 'storyPointAvg', 'effort', 'effortAvg'],
    ignoredFilters: {
      type: "Filter by typeID instead, e.g. typeID eq 'CALMUS' (CALMUS, CALMDEF, CALMREQU).",
    },
    notes: [
      'Filter by `typeID` (CALMUS, CALMDEF, CALMREQU), NOT by `type`. The OpenAPI spec marks ' +
        '`type` filterable and `typeID` not, but on a real tenant it is `typeID` that is ' +
        'honoured. A filter the service does not honour is dropped silently and every row comes ' +
        'back, so filtering on the wrong one yields the total task count looking like an answer.',
      "Confirm before trusting any filtered count: group_by:'typeID' uses no filter and so " +
        'cannot be dropped. It returns the real per-type counts and the values in use.',
      "Rows are not records. The service returns one row per combination of a record's " +
        'dimension values (one observed task produced 192), so counting rows, or reading ' +
        '$count without a $select, overstates the number badly. calmcp counts distinct ' +
        '`taskGUID` and reads the `counter` measure instead.',
      '`status` is honoured. `timeboxName` is not: group_by it instead, or use calm_list with ' +
        'timebox_name for a live per-sprint read.',
      personalDataNote('processor', 'calm-api.tasks.personal.read'),
      RESTRICTED_PROJECTS_NOTE,
    ],
  },
  Defects: {
    identity: 'GUID',
    countMeasure: 'counter',
    filterable: [
      'project',
      'scope',
      'name',
      'defectStatus',
      'team',
      'role',
      'priority',
      'testCaseId',
      'testPlan',
      'period',
      'resolution',
      'timeZone',
      'firstWeekDay',
    ],
    dimensions: [
      'projectName',
      'scopeName',
      'GUID',
      'defectId',
      'statusText',
      'dueDate',
      'creationDate',
      'updateDate',
      'completionDate',
      'workstream',
      'testCaseName',
      'assignee',
      'timestamp',
      'date',
      'week',
    ],
    measures: ['counter'],
    notes: [
      'The status dimension is `defectStatus` here, not `status` (values CIPDFCTOPEN, ' +
        'CIPDFCTINP, CIPDFCTBLK, CIPDFCTDONE).',
      personalDataNote('assignee', 'calm-api.defects.personal.read'),
    ],
  },
  Features: {
    identity: 'featureId',
    countMeasure: 'counter',
    filterable: [
      'projectId',
      'scopeId',
      'requirementId',
      'featureId',
      'status',
      'priority',
      'responsible',
      'release',
      'period',
      'resolution',
      'timeZone',
      'firstWeekDay',
    ],
    dimensions: [
      'projectName',
      'scopeName',
      'requirementName',
      'featureName',
      'statusText',
      'workstream',
      'timestamp',
      'date',
      'week',
    ],
    measures: ['counter'],
    notes: [personalDataNote('responsible', 'calm-api.features.personal.read')],
  },
  Requirements: {
    identity: 'GUID',
    countMeasure: 'counter',
    filterable: [
      'project',
      'scope',
      'status',
      'team',
      'assignee',
      'priority',
      'role',
      'approval',
      'period',
      'resolution',
      'timeZone',
      'firstWeekDay',
    ],
    dimensions: [
      'projectName',
      'scopeName',
      'name',
      'GUID',
      'requirementId',
      'statusText',
      'workstream',
      'process',
      'release',
      'tag',
      'plannedCompDate',
      'timestamp',
      'date',
      'week',
    ],
    measures: ['counter'],
    notes: [
      'Status values here are the requirement lifecycle codes (CREATED, IN_REALIZATION, ' +
        'APPROVED_FOR_DEPLOYMENT, CONFIRMED, TO_BE_APPROVED, BLOCKED, NOT_PLANNED).',
      personalDataNote('assignee', 'calm-api.requirements.personal.read'),
    ],
  },
  // Monitoring time series. No identity and no count measure: a row is one data point of one
  // metric, so counts stay labelled `unit: 'rows'`.
  Metrics: {
    filterable: [
      'serviceType',
      'serviceId',
      'metricId',
      'period',
      'resolution',
      'timeZone',
      'firstWeekDay',
      'timestampFormat',
    ],
    dimensions: [
      'metricName',
      'serviceName',
      'metricLabel',
      'timestamp',
      'date',
      'week',
      'dayOfWeek',
      'hour',
      'minute',
    ],
    measures: [
      'valueAvg',
      'valueMin',
      'valueMax',
      'valueSum',
      'limit',
      'usage',
      'okStatus',
      'warningStatus',
      'criticalStatus',
    ],
    ignoredFilters: {
      metricName:
        "Filter by metricId instead. group_by:'metricName,metricId' lists the id of each metric.",
      serviceName:
        "Filter by serviceId instead. group_by:'serviceName,serviceId' lists the id of each " +
        'service.',
    },
    notes: [
      'Filter by `metricId`, NOT by `metricName`: the service drops a metricName filter and ' +
        "returns every metric. Find the id with group_by:'metricName,metricId'.",
      'Always pass `select` and leave out `metricLabel` unless needed: it is long, and a few ' +
        'hundred full rows fill the response budget.',
      'Selecting some dimensions plus measures makes the service aggregate per time bucket: ' +
        "select:'date,serviceName,valueMax' with resolution 'D' returns one row per system and " +
        'day instead of one per label. Keep resolution D for a daily maximum; across wider ' +
        'buckets the aggregation of valueMax is not documented.',
    ],
  },
  // Checked on a tenant (2026-12-13): eventType, serviceID, serviceId and serviceName are applied
  // (an unknown value gives 0 rows); eventDescription is dropped.
  StatusEvents: {
    filterable: [
      'eventName',
      'eventSource',
      'eventStatus',
      'eventType',
      'serviceID',
      'serviceName',
      'serviceType',
      'type',
      ...CONTROLS,
    ],
    dimensions: [
      'eventDescription',
      'eventStartTime',
      'eventEndTime',
      'serviceDescription',
      ...TIME_DIMENSIONS,
    ],
    measures: ['counter', 'duration'],
    ignoredFilters: {
      eventDescription:
        "Filter by eventName, eventType or eventStatus instead; group_by:'eventType' shows the " +
        'values in use.',
    },
    notes: [
      "One row per event and time bucket. select:'eventType,counter' makes the service count " +
        'per type.',
    ],
  },
  Jobs: {
    specOnly: true,
    filterable: ['serviceId', 'serviceType', 'jobType', 'jobId', ...CONTROLS],
    dimensions: ['serviceName', 'serviceTypeLabel', 'jobTypeLabel', 'jobName', ...TIME_DIMENSIONS],
    measures: [
      'executions',
      'success',
      'warning',
      'aborted',
      'applicationWarning',
      'applicationError',
      'runTime',
      'averageRunTime',
    ],
    notes: [
      "Aborted jobs are a measure, not a status: select:'date,serviceName,jobName,aborted' " +
        'returns aborted runs per job and day. Filter a job by jobId; jobName is not filterable ' +
        'in the spec.',
    ],
  },
  Exceptions: {
    specOnly: true,
    filterable: ['serviceId', 'categoryId', 'useCase', ...CONTROLS],
    dimensions: ['serviceName', 'serviceType', 'categoryName', ...TIME_DIMENSIONS],
    measures: ['counter'],
  },
  Requests: {
    specOnly: true,
    filterable: ['serviceType', 'serviceId', 'requestType', 'request', ...CONTROLS],
    dimensions: [
      'serviceName',
      'microService',
      'os',
      'browser',
      'device',
      'user',
      ...TIME_DIMENSIONS,
    ],
    measures: [
      'requests',
      'users',
      'responseTimeAvg',
      'responseTimeSum',
      'responseTimeMin',
      'responseTimeMax',
      'okStatus',
      'warningStatus',
      'criticalStatus',
    ],
    notes: [
      '`user` is personal data: it needs the personal-data scope on the Cloud ALM API service ' +
        'instance behind calmcp, and comes back empty without it.',
    ],
  },
  MonitoringEvents: {
    specOnly: true,
    filterable: ['serviceType', 'serviceId', 'useCaseId', ...CONTROLS],
    dimensions: ['serviceName', 'useCase', 'eventName', ...TIME_DIMENSIONS],
    measures: [
      'events',
      'eventSituations',
      'totalDuration',
      'tickets',
      'alerts',
      'mails',
      'chatMessages',
      'operationFlows',
    ],
  },
  Messages: {
    specOnly: true,
    filterable: [
      'serviceType',
      'serviceId',
      'messageType',
      'statusGroup',
      'status',
      'direction',
      'selectionMode',
      ...numbered('prop', '_v'),
      ...CONTROLS,
    ],
    dimensions: ['serviceName', 'properties', ...numbered('prop', '_k'), ...TIME_DIMENSIONS],
    measures: ['Count'],
    notes: ['propNN_k holds the name of a message property, propNN_v its value (filterable).'],
  },
  ScenarioExecutions: {
    specOnly: true,
    filterable: ['businessServiceId', 'scenarioId', 'runnerId', ...CONTROLS],
    dimensions: ['businessServiceName', 'scenarioName', 'runnerName', ...TIME_DIMENSIONS],
    measures: [
      'executions',
      'availablePercent',
      'availableSum',
      'notAvailablePercent',
      'notAvailableSum',
      'availabilityNotRatedPercent',
      'availabilityNotRatedSum',
      'goodPerformancePercent',
      'goodPerformanceSum',
      'poorPerformancePercent',
      'poorPerformanceSum',
      'criticalPerformancePercent',
      'criticalPerformanceSum',
      'performanceNotRatedPercent',
      'performanceNotRatedSum',
      'responseTimeAvg',
      'responseTimeMin',
      'responseTimeMax',
    ],
  },
  ServiceLevels: {
    specOnly: true,
    filterable: ['businessServiceId', ...CONTROLS],
    dimensions: [
      'businessServiceName',
      'businessServiceDescription',
      'sloTimeZone',
      ...TIME_DIMENSIONS,
    ],
    measures: ['sla', 'slo'],
  },
  Projects: {
    specOnly: true,
    filterable: ['name', 'status', 'state', ...CONTROLS],
    dimensions: ['projectGUID', 'timebox', 'timestamp', 'date', 'week', 'dayOfWeek'],
    measures: [],
    notes: [RESTRICTED_PROJECTS_NOTE],
  },
  Tests: {
    specOnly: true,
    filterable: [
      'projectGUID',
      'scope',
      'type',
      'status',
      'testCaseId',
      'testPlan',
      'testPlanStatus',
      'testerId',
      'tag',
      'priority',
      ...CONTROLS,
    ],
    dimensions: [
      'project',
      'scopeName',
      'testCaseName',
      'process',
      'testPlanStartDate',
      'testPlanEndDate',
      'timestamp',
      'date',
      'week',
      'dayOfWeek',
    ],
    measures: [
      'total',
      'allActions',
      'passedActions',
      'failedActions',
      'notExecutedActions',
      'progress',
    ],
  },
  QualityGates: {
    specOnly: true,
    filterable: [
      'project',
      'scope',
      'qGateGUID',
      'qGateID',
      'status',
      'processor',
      'team',
      'priority',
      'phase',
      'overDue',
      'tag',
      'checkListGuid',
      'checkListUserType',
      'checkListProcessor',
      ...CONTROLS,
    ],
    dimensions: [
      'projectName',
      'scopeName',
      'name',
      'statusText',
      'timeboxName',
      'release',
      'plannedCompDate',
      'actualCompDate',
      'checkListTitle',
      'checkListStatusId',
      'checkListPlannedCompDate',
      'timestamp',
      'date',
      'week',
      'dayOfWeek',
    ],
    measures: ['counter', 'checkListCounter'],
  },
};

/** `prop01<suffix>` to `prop10<suffix>`, the numbered property fields of Messages. */
function numbered(prefix: string, suffix: string): string[] {
  return Array.from(
    { length: 10 },
    (_, i) => `${prefix}${String(i + 1).padStart(2, '0')}${suffix}`,
  );
}

/**
 * What a provider insists on before it answers, observed on a tenant. Stated up front because the
 * service's own refusals (428 "No filters provided") do not say which filter it wants.
 */
export const ANALYTICS_PROVIDER_REQUIREMENTS: Record<string, string> = {
  ServiceLevels:
    'Needs a filter on businessServiceId; without one Cloud ALM answers 428 "Business Service Id ' +
    'is required to fetch SLA".',
  MonitoringEvents:
    'Needs at least one dimension filter, such as serviceId or useCaseId; without one Cloud ALM ' +
    'answers 428 "No filters provided".',
  ConfigurationItems:
    'Has no resolution field: counting pins only period. Rows are configuration items of the ' +
    'Configuration and Security Analysis, which needs that application set up in Cloud ALM.',
};
