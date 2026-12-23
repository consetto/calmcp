// Update registry: the resources `calm_update` can change, each with the strict schema of the fields
// a caller may change, transcribed from the `*-update` request bodies of the OpenAPI specs.
//
// Deliberately narrow (see docs/UPDATES.md). Only objects whose API updates with PATCH, and only
// plain fields: no project moves, no type changes, no link or assignment lists, whose update
// semantics (add or replace) the specs do not state. The one list calmcp does change is a task's
// tags, whose semantics are known (the whole list is replaced) and wrapped in add and remove. Documents are absent because the Documents API
// cannot change a document's title or body at all.

import { z } from 'zod';
import type { ServiceName } from '../config.js';
import { featureEditableFields, taskCreateFields } from './create.js';

/** A `calm_update` resource: one OData entity or REST resource plus the fields a caller may change. */
export interface UpdateResource {
  kind: 'patch';
  service: ServiceName;
  /** OData resources: the entity set, read and patched by key; display ids are resolved. */
  entitySet?: string;
  /** REST resources: the path of one object, read with GET and changed with PATCH; uuid only. */
  restPath?: (id: string) => string;
  /** Strict schema of the changes; every field optional, unknown ones rejected. */
  schema: z.ZodObject<z.ZodRawShape>;
  /**
   * HTML fields whose images are guarded: a change that would drop an `<img>` is refused unless
   * the caller says the removal is intended.
   */
  richTextFields: string[];
  /** The field that changes on every save, compared against what the caller read. */
  modifiedField: string;
  /**
   * Compared instead while `modifiedField` is null: a task that was never changed has no
   * `lastChangedTimestamp` (tenant, 2026-12-21).
   */
  modifiedFallback?: string;
  /** Fields Cloud ALM may change on its own along with others; reported when they did. */
  coupledFields?: string[];
  /** A check against the object as read, e.g. a status that fits its type; a message refuses. */
  check?: (
    current: Record<string, unknown>,
    changes: Record<string, unknown>,
  ) => string | undefined;
  description: string;
}

/**
 * A `calm_update` resource that adds and removes the tags of an object. Cloud ALM only takes the
 * whole tag list (`POST /tasks/updateTags`: a tag missing from the payload is unassigned), so
 * calmcp reads the current tags and sends the merged list; see `taskTags.ts`.
 */
export interface TagUpdateResource {
  kind: 'tags';
  service: ServiceName;
  /** Strict schema of the changes: `add` and `remove`. */
  schema: z.ZodObject<z.ZodRawShape>;
  description: string;
}

/** Longest tag Cloud ALM stores; a longer one is dropped without an error (tenant, 2026-11-11). */
export const MAX_TAG_LENGTH = 256;

/**
 * One tag, e.g. `Release: Wave 2`. Angle brackets and control characters are refused: a tag is a
 * label, Cloud ALM stores it as sent, and calmcp writes no markup it has not checked.
 */
const tag = z
  .string()
  .trim()
  .min(1)
  .max(MAX_TAG_LENGTH)
  // biome-ignore lint/suspicious/noControlCharactersInRegex: control characters are what is refused.
  .refine((value) => !/[<>\u0000-\u001f\u007f]/.test(value), {
    message: 'a tag may not contain < or > or control characters',
  });

/** Tags to add to and remove from a task. */
const taskTagsSchema = z
  .object({
    add: z
      .array(tag)
      .min(1)
      .max(50)
      .optional()
      .describe(
        'Tags to add, e.g. ["Release: Wave 2"]. A tag that does not exist yet is created. Use the ' +
          'exact spelling of an existing tag: Cloud ALM drops one that differs only in capitalisation',
      ),
    remove: z
      .array(tag)
      .min(1)
      .max(50)
      .optional()
      .describe('Tags to take off the task. Every other tag stays'),
  })
  .strict();

/** Fields of a feature that `calm_update` may change. */
const featureUpdateSchema = z
  .object({
    title: featureEditableFields.title.optional(),
    description: featureEditableFields.description.optional(),
    statusCode: featureEditableFields.statusCode.optional(),
    priorityCode: featureEditableFields.priorityCode.optional(),
    // Assignments can be removed: null clears them. Not yet verified against a tenant that the
    // Features API accepts null for each of them.
    scopeId: clearable(featureEditableFields.scopeId),
    responsibleId: clearable(featureEditableFields.responsibleId),
    releaseId: clearable(featureEditableFields.releaseId),
    workstreamId: clearable(featureEditableFields.workstreamId),
  })
  .strict();

/**
 * Status codes per task type, from `TaskStatus` and `TaskSubStatus` of the Tasks spec. Cloud ALM
 * refuses a code of another type with 400 (tenant, 2026-12-21); calmcp says which codes fit first.
 * These are also the types `task` changes at all: quality gates (`CALMQGATE`) and checklist items
 * (`CALMCHKLI`) have statuses and rules of their own that were not tested.
 */
const TASK_STATUS_BY_TYPE: Record<string, readonly string[]> = {
  CALMTMPL: ['CIPTKOPEN', 'CIPTKINP', 'CIPTKREV', 'CIPTKBLK', 'CIPTKCLOSE', 'CIPTKNO'],
  CALMTASK: ['CIPTKOPEN', 'CIPTKINP', 'CIPTKREV', 'CIPTKBLK', 'CIPTKCLOSE', 'CIPTKNO'],
  CALMST: ['CIPTKOPEN', 'CIPTKINP', 'CIPTKREV', 'CIPTKBLK', 'CIPTKCLOSE', 'CIPTKNO'],
  CALMUS: ['CIPUSOPEN', 'CIPUSINP', 'CIPUSREV', 'CIPUSBLK', 'CIPUSCLOSE', 'CIPUSNO'],
  CALMREQU: ['CIPREQUOPEN', 'CIPREQUINP', 'CIPREQUCLOSE', 'CIPREQUBLK', 'CIPREQUNO'],
  CALMDEF: ['CIPDFCTOPEN', 'CIPDFCTINP', 'CIPDFCTBLK', 'CIPDFCTDONE'],
  CALMRISK: ['CIPRIOPEN', 'CIPRIINP', 'CIPRIDONE'],
};
const TASK_SUB_STATUS_BY_TYPE: Record<string, readonly string[]> = {
  CALMREQU: [
    'CREATED',
    'TO_BE_APPROVED',
    'IN_PLANNING',
    'IN_REALIZATION',
    'APPROVED_FOR_DEPLOYMENT',
    'SUCCESSFULLY_TESTED',
    'CONFIRMED',
    'BLOCKED',
    'NOT_PLANNED',
  ],
  CALMDEF: ['DFC_NEW', 'DFC_INP', 'DFC_RETEST_REQ', 'DFC_POSTPONE', 'DFC_CLOSED'],
};
const ALL_TASK_STATUSES = [...new Set(Object.values(TASK_STATUS_BY_TYPE).flat())] as [
  string,
  ...string[],
];
const ALL_TASK_SUB_STATUSES = [...new Set(Object.values(TASK_SUB_STATUS_BY_TYPE).flat())] as [
  string,
  ...string[],
];

/**
 * Fields of a task that `calm_update` may change. Tested on a tenant (2026-12-21): a PATCH changes
 * only the fields it carries; `null` clears `assigneeId` and `dueDate`. Not offered as clearable:
 * `timeboxId` (null is answered 200 and ignored) and `description` (null is stored as the text
 * "null").
 */
const taskUpdateSchema = z
  .object({
    title: taskCreateFields.title.optional(),
    description: taskCreateFields.description.describe(
      "HTML rich-text description. Keep every <img> tag referencing Cloud ALM's image service",
    ),
    status: z
      .enum(ALL_TASK_STATUSES)
      .optional()
      .describe(
        'Status; the codes depend on the task type: CIPTK* project, roadmap and sub-tasks, ' +
          'CIPUS* user stories, CIPREQU* requirements, CIPDFCT* defects, CIPRI* risks',
      ),
    subStatus: z
      .enum(ALL_TASK_SUB_STATUSES)
      .optional()
      .describe(
        'Requirements and defects only: the detailed status (CREATED, ..., DFC_NEW, ...). Cloud ' +
          "ALM moves it along with status, and a requirement's must fit its approval state",
      ),
    priorityId: taskCreateFields.priorityId,
    assigneeId: clearable(taskCreateFields.assigneeId.unwrap()).describe(
      'User id of the assignee, a member of the project team. null removes the assignee',
    ),
    timeboxId: taskCreateFields.timeboxId.describe(
      'UUID of the timebox (sprint) to move the task to; calm_list project_timeboxes. Cannot be removed',
    ),
    startDate: taskCreateFields.startDate,
    dueDate: clearable(taskCreateFields.dueDate.unwrap()).describe(
      'Planned completion date, YYYY-MM-DD. null removes it',
    ),
  })
  .strict();

/**
 * Refuse a task type calmcp does not change, and a status or sub-status that does not fit the
 * task's type, naming the ones that do.
 */
function checkTask(
  current: Record<string, unknown>,
  changes: Record<string, unknown>,
): string | undefined {
  const type = String(current.type);
  if (!Object.hasOwn(TASK_STATUS_BY_TYPE, type)) {
    return (
      `calm_update does not change a task of type ${type}, only: ` +
      `${Object.keys(TASK_STATUS_BY_TYPE).join(', ')}. Change it in the Cloud ALM UI.`
    );
  }
  for (const [field, table] of [
    ['status', TASK_STATUS_BY_TYPE],
    ['subStatus', TASK_SUB_STATUS_BY_TYPE],
  ] as const) {
    if (changes[field] === undefined) continue;
    const allowed = table[type];
    if (!allowed) return `A task of type ${type} takes no ${field} through calm_update.`;
    if (!allowed.includes(String(changes[field]))) {
      return `${field} ${String(changes[field])} does not fit a task of type ${type}; use one of: ${allowed.join(', ')}.`;
    }
  }
  return undefined;
}

/** An optional field that `null` clears, with the description saying so. */
function clearable<T extends z.ZodType>(field: T) {
  return field
    .nullable()
    .optional()
    .describe(`${field.description ?? ''}. null removes it`);
}

/** Resources changeable via `calm_update`, keyed by the public `resource` value. */
export const UPDATE_RESOURCES: Record<string, UpdateResource | TagUpdateResource> = {
  feature: {
    kind: 'patch',
    service: 'features',
    entitySet: 'Features',
    schema: featureUpdateSchema,
    richTextFields: ['description'],
    modifiedField: 'modifiedAt',
    description:
      'Change fields of an existing feature: title, HTML description, status, priority, scope, ' +
      'responsible, release, workstream',
  },
  task: {
    kind: 'patch',
    service: 'tasks',
    restPath: (id) => `/tasks/${encodeURIComponent(id)}`,
    schema: taskUpdateSchema,
    richTextFields: ['description'],
    modifiedField: 'lastChangedTimestamp',
    modifiedFallback: 'createdTimestamp',
    check: checkTask,
    // Setting a defect done moves its sub-status to DFC_CLOSED; a requirement's status moves its
    // sub-status (tenant, 2026-12-21).
    coupledFields: ['status', 'subStatus'],
    description:
      'Change fields of an existing task (by uuid; project task, roadmap task, user story, ' +
      'sub-task, requirement, defect, risk): title (not of a roadmap task), HTML description, ' +
      'status, sub-status, priority, assignee, sprint, start and due date',
  },
  task_tags: {
    kind: 'tags',
    service: 'tasks',
    schema: taskTagsSchema,
    description:
      'Add tags to and remove tags from an existing task of any type (project task, user story, ' +
      'defect, requirement, sub-task, risk). The other tags of the task stay as they are',
  },
};

/** Public `resource` values accepted by `calm_update`. */
export const UPDATE_RESOURCE_NAMES = Object.keys(UPDATE_RESOURCES);
