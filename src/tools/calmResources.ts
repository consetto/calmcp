// `calm_resources` — discovery tool. Returns the catalog of resources/providers, the static code
// lists (task types/statuses/priorities), worked recipes, and (when write or update access is on)
// the payload fields of every `calm_create` resource and the changeable fields of `calm_update`,
// so an AI client can build correct calls without guessing. Purely static; no API calls.

import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import type { z } from 'zod';
import {
  ANALYTICS_PROVIDER_FIELDS,
  ANALYTICS_PROVIDER_REQUIREMENTS,
  ANALYTICS_PROVIDERS,
  RECIPES,
  SPEC_ONLY_NOTE,
  TASK_PRIORITIES,
  TASK_STATUSES,
  TASK_SUB_STATUSES,
  TASK_TYPES,
} from './constants.js';
import { CREATE_RESOURCES, type CreateResource } from './create.js';
import { MAX_PAGES_COUNT, PAGE_SIZE } from './paging.js';
import {
  GET_RESOURCES,
  LIST_RESOURCE_NAMES,
  LIST_RESOURCES,
  type ListResource,
  odataParams,
  readParams,
} from './registry.js';
import { jsonResult } from './result.js';
import type { calmResourcesShape } from './schemas.js';
import { type TagUpdateResource, UPDATE_RESOURCES, type UpdateResource } from './update.js';
import { describeObject } from './zodDoc.js';

/** Arguments accepted by the `calm_resources` tool. */
export type CalmResourcesArgs = z.infer<z.ZodObject<typeof calmResourcesShape>>;

/** Deployment facts the catalog depends on. */
export interface CalmResourcesOptions {
  /** Whether `calm_create` is registered (`CALM_WRITE_ENABLED`). */
  writeEnabled: boolean;
  /** Whether `calm_update` is registered (`CALM_UPDATE_ENABLED`). */
  updateEnabled?: boolean;
}

/** What the catalog says about creating when the operator left calmcp read-only. */
const WRITE_DISABLED_NOTE =
  'Write access is off: this deployment is read-only and offers no calm_create tool. An operator ' +
  'can enable create-only access for documents, features, tasks, task comments, library entries ' +
  'and links between existing objects with CALM_WRITE_ENABLED=true.';

/** Describe one `calm_create` resource with the fields its payload accepts. */
function describeCreateResource(name: string, def: CreateResource) {
  return {
    resource: name,
    tool: 'calm_create',
    service: def.service,
    entitySet: def.entitySet,
    description: def.description,
    fields: describeObject(def.schema),
    example: `calm_create({ resource: '${name}', data: { ${requiredFields(def)} } })`,
  };
}

/** The required fields of a create payload with placeholder values, for the catalog's example. */
function requiredFields(def: CreateResource): string {
  return describeObject(def.schema)
    .filter((field) => field.required)
    .map((field) => {
      const value =
        field.values?.[0] ??
        (field.name.endsWith('Id') ? '<uuid>' : field.name === 'url' ? 'https://...' : '...');
      return `${field.name}: ${typeof value === 'number' ? value : `'${value}'`}`;
    })
    .join(', ');
}

/** Describe one `calm_update` resource with the fields a caller may change. */
function describeUpdateResource(name: string, def: UpdateResource | TagUpdateResource) {
  if (def.kind === 'tags') {
    return {
      resource: name,
      tool: 'calm_update',
      service: def.service,
      description: def.description,
      fields: describeObject(def.schema),
      guards: [
        'Name only the tags to add and to remove; calmcp reads the current tags and keeps the rest.',
        'id is the uuid of the task (calm_list resource:"tasks" returns it as id), not a display id.',
        "No expected_modified_at: a task's lastChangedTimestamp does not move when tags change.",
        'Tags compare without regard to case. Use the exact spelling of an existing tag: Cloud ALM ' +
          'drops a tag that differs only in capitalisation from an existing one. The result names ' +
          'any tag that was not stored.',
        'calm_list({ resource: "tasks", project_id, group_by: "tags" }) lists the tags in use.',
      ],
      example:
        `calm_update({ resource: '${name}', id: '<task uuid>', ` +
        "changes: { add: ['Release: Wave 2'], remove: ['Release: Wave 1'] } })",
    };
  }
  return {
    resource: name,
    tool: 'calm_update',
    service: def.service,
    ...(def.entitySet ? { entitySet: def.entitySet } : {}),
    description: def.description,
    fields: describeObject(def.schema),
    guards: [
      `Pass ${def.modifiedField} exactly as calm_get returned it as expected_modified_at` +
        (def.modifiedFallback
          ? ` (${def.modifiedFallback} while ${def.modifiedField} is null, on an object never changed)`
          : '') +
        '; the update is refused if the object changed since.',
      ...(def.restPath ? ['id is the uuid (calm_list returns it as id), not a display id.'] : []),
      `A change to ${def.richTextFields.join(', ')} that drops an <img> tag is refused unless ` +
        'remove_images names that image (the refusal lists the keys).',
      `${def.richTextFields.join(', ')} may contain only formatted-text HTML: no scripts, ` +
        "event handlers, foreign URLs, or images from outside Cloud ALM's image service.",
      'Fields already holding the requested value are not sent.',
    ],
    example:
      `calm_update({ resource: '${name}', id: '<uuid>', expected_modified_at: '<${def.modifiedField}>', ` +
      (name === 'task'
        ? "changes: { status: 'CIPTKINP', assigneeId: '<user id>' } })"
        : "changes: { statusCode: 'IN_TESTING' } })"),
  };
}

/** The `createResources` section of the catalog. */
function createSection(options: CalmResourcesOptions) {
  if (!options.writeEnabled) {
    return { enabled: false, note: WRITE_DISABLED_NOTE };
  }
  return {
    enabled: true,
    note:
      'calm_create only creates. It never updates or deletes, so check with calm_list first ' +
      'whether an equivalent entry already exists.',
    // Names only: the payload fields of every resource together overflow the response budget.
    // calm_resources({ topic: '<resource>' }) returns one resource's fields.
    resources: Object.entries(CREATE_RESOURCES).map(([name, def]) => briefResource(name, def)),
  };
}

/** A write resource in the full catalog: what it is and where its fields are listed. */
function briefResource(name: string, def: { description: string }) {
  return {
    resource: name,
    description: def.description,
    fields: `calm_resources({ topic: '${name}' })`,
  };
}

/**
 * One-line steer that applies to every question, placed where a client looking for *anything*
 * will read it. Counting by listing is the single most expensive mistake a caller can make here.
 */
const COUNTING_HINT =
  'For any "how many ...?" question pass count_only:true, and for "... broken down by X" pass ' +
  'group_by:"X" — to calm_analytics for a tenant-wide snapshot, or to calm_list for a live, ' +
  'project-scoped count. Both return a few hundred bytes. Listing records to count them returns ' +
  'hundreds of KB and gets truncated. group_by also enumerates the values a field actually takes.';

/** Describe one `calm_list` resource for the catalog. */
function describeListResource(name: string, def: ListResource) {
  // Everything else is rejected by calm_list, so this is the complete list a caller can narrow by.
  const parameters = def.kind === 'rest' ? readParams(def) : odataParams();
  return {
    resource: name,
    transport: def.kind,
    service: def.service,
    required: def.kind === 'rest' ? def.required : [],
    parameters,
    // The only keys rest_filters may carry here; any other is rejected.
    ...(def.kind === 'rest' && def.restFilters ? { restFilters: def.restFilters } : {}),
    supportsFilter: parameters.includes('filter'),
    supportsOrderby: parameters.includes('orderby'),
    // Both forms are exact; only the cost differs, so the caller can judge when to narrow first.
    countMethod:
      def.kind === 'odata'
        ? 'server-side $count, one request'
        : `calmcp pages through the collection (up to ${MAX_PAGES_COUNT * PAGE_SIZE} records)`,
    description: def.description,
  };
}

/** Describe one analytics provider, including its field catalogue when one is transcribed. */
function describeProvider(name: string) {
  const fields = ANALYTICS_PROVIDER_FIELDS[name];
  return {
    provider: name,
    tool: 'calm_analytics',
    // Verified on a tenant: the service accepts $orderby, ignores it, and returns 200 even for a
    // field that does not exist. Sorting must happen in the caller.
    supportsOrderby: false,
    scope: 'tenant-wide; no project_id needed',
    ...(ANALYTICS_PROVIDER_REQUIREMENTS[name]
      ? { requires: ANALYTICS_PROVIDER_REQUIREMENTS[name] }
      : {}),
    freshness: 'daily snapshot, so counts may differ from a live calm_list read',
    countExample: `calm_analytics({ provider: '${name}', count_only: true })`,
    breakdownExample: `calm_analytics({ provider: '${name}', group_by: '${breakdownField(name)}' })`,
    ...(fields
      ? {
          ...fields,
          ...(fields.specOnly ? { notes: [SPEC_ONLY_NOTE, ...(fields.notes ?? [])] } : {}),
        }
      : {
          fieldsUnknown:
            'The spec lists no fields for this provider. Use group_by:"<field>" to discover the ' +
            'values a field takes, and check the response keys for the field names.',
        }),
  };
}

/**
 * The field a breakdown example groups by for a provider. Not always `status`: Defects calls it
 * `defectStatus`, Metrics has none, and an example naming a missing field sends the caller into an
 * error. Without a status field, the first catalogued dimension stands in.
 */
function breakdownField(provider: string): string {
  const fields = ANALYTICS_PROVIDER_FIELDS[provider];
  if (!fields) return 'status';
  const known = [...fields.filterable, ...fields.dimensions];
  return (
    known.find((field) => /status$/i.test(field) && field !== 'statusText') ??
    fields.dimensions[0] ??
    'status'
  );
}

/** Build the full discovery catalog. */
function fullCatalog(options: CalmResourcesOptions) {
  return {
    listResources: LIST_RESOURCE_NAMES.map((name) =>
      describeListResource(name, LIST_RESOURCES[name] as ListResource),
    ),
    getResources: Object.entries(GET_RESOURCES).map(([name, def]) => ({
      resource: name,
      transport: def.kind,
      service: def.service,
      description: def.description,
    })),
    createResources: createSection(options),
    ...(options.updateEnabled
      ? {
          updateResources: Object.entries(UPDATE_RESOURCES).map(([name, def]) =>
            briefResource(name, def),
          ),
        }
      : {}),
    analyticsProviders: ANALYTICS_PROVIDERS,
    // Spec-only entries stay under their own topic: this answer goes to every client, and a field
    // list nobody has checked is not worth its tokens here.
    // For the same reason the refused filters are listed by name only; what to use instead is
    // in the refusal itself and under the provider's topic.
    analyticsProviderFields: Object.fromEntries(
      Object.entries(ANALYTICS_PROVIDER_FIELDS)
        .filter(([, fields]) => !fields.specOnly)
        .map(([name, { ignoredFilters, unmatchedFilters, ...fields }]) => [
          name,
          {
            ...fields,
            ...(ignoredFilters || unmatchedFilters
              ? { refusedFilters: Object.keys({ ...ignoredFilters, ...unmatchedFilters }) }
              : {}),
          },
        ]),
    ),
    analyticsProviderRequirements: ANALYTICS_PROVIDER_REQUIREMENTS,
    countingHint: COUNTING_HINT,
    codeLists: {
      taskTypes: TASK_TYPES,
      taskStatuses: TASK_STATUSES,
      taskSubStatuses: TASK_SUB_STATUSES,
      taskPriorities: TASK_PRIORITIES,
    },
    recipes: RECIPES,
    hint:
      'Call calm_list/calm_get with a "resource"; calm_analytics with a "provider". Pass ' +
      'topic="recipes" here for worked examples, or a provider name for its dimensions and ' +
      'measures.',
  };
}

/**
 * Handle a `calm_resources` call.
 *
 * @param args - Validated tool arguments (optional `topic` to narrow the response).
 * @param options - Deployment facts; defaults to the read-only deployment.
 * @returns The catalog (or a focused subset) as a JSON tool result.
 */
export function handleCalmResources(
  args: CalmResourcesArgs,
  options: CalmResourcesOptions = { writeEnabled: false },
): CallToolResult {
  const topic = args.topic?.trim();

  if (topic === 'recipes') {
    return jsonResult({ recipes: RECIPES, countingHint: COUNTING_HINT });
  }

  if (topic) {
    // Narrow to a single resource or analytics provider when a known name is given.
    // Own-property lookups only: a free-text topic such as "constructor" must not reach the
    // object prototype.
    if (Object.hasOwn(LIST_RESOURCES, topic)) {
      return jsonResult(describeListResource(topic, LIST_RESOURCES[topic] as ListResource));
    }
    // `document` and the xlib names are both a calm_get and a calm_create resource: describe the
    // read side as before and add the create payload when the tool is actually offered.
    const get = Object.hasOwn(GET_RESOURCES, topic) ? GET_RESOURCES[topic] : undefined;
    const create =
      options.writeEnabled && Object.hasOwn(CREATE_RESOURCES, topic)
        ? CREATE_RESOURCES[topic]
        : undefined;
    const update =
      options.updateEnabled && Object.hasOwn(UPDATE_RESOURCES, topic)
        ? UPDATE_RESOURCES[topic]
        : undefined;
    if (get || create || update) {
      return jsonResult({
        resource: topic,
        ...(get ? { ...get, build: undefined } : {}),
        ...(create ? { create: describeCreateResource(topic, create) } : {}),
        ...(update ? { update: describeUpdateResource(topic, update) } : {}),
      });
    }
    if (ANALYTICS_PROVIDERS.includes(topic)) {
      return jsonResult(describeProvider(topic));
    }
    // Unknown topic — fall through to the full catalog so the caller can see valid names.
  }

  return jsonResult(fullCatalog(options));
}
