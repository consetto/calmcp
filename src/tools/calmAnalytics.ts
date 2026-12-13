// `calm_analytics` — query an Analytics provider (entity set) with OData options. The service
// supports $filter and aggregates server-side, which makes this the tool for tenant-wide totals
// and breakdowns. It does NOT sort: $orderby is accepted and ignored (verified on a tenant), so it
// is not advertised on this tool and its output must never be presented as sorted.
//
// It is also the only tenant-wide counting path: `calm_list resource:'tasks'` requires a
// project_id, while every analytics provider spans the tenant. Pass `count_only` for a total or
// `group_by` for a breakdown; both return a few hundred bytes instead of every matching row.
//
// Analytics reports a daily snapshot, so its numbers will not match a live read of the same
// collection. Counting results say so, and `analyticsFilter.ts` explains why the time window is
// pinned rather than left to the service defaults.

import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import type { z } from 'zod';
import type { CalmClients } from '../calm/index.js';
import {
  analyticsFilterProblem,
  COUNT_PERIOD,
  COUNT_RESOLUTION,
  controlValue,
  filterField,
  filtersDimensions,
  mergeAnalyticsFilter,
  PROVIDERS_WITHOUT_RESOLUTION,
} from './analyticsFilter.js';
import { ANALYTICS_PROVIDER_FIELDS } from './constants.js';
import { countAnalytics } from './counting.js';
import { withNextPage } from './paging.js';
import { errorResult, errorResultFrom, jsonResult } from './result.js';
import type { calmAnalyticsShape } from './schemas.js';
import { locateRecords, parseFields, unknownFieldsMessage } from './shape.js';

/** Caveat attached to every analytics count, so a snapshot is never quoted as a live number. */
const SNAPSHOT_NOTE =
  'Analytics is a daily snapshot, so it may differ from a live read of the same records.';

/**
 * Caveat for a count over the default window of a provider without a record identity. Those are
 * mostly time series (events, metrics, jobs): "today" then means a handful of data points or
 * none, while the caller asked how many there are. Seen on a tenant: 0 status events counted, 7 in
 * the last four weeks.
 */
const TODAY_NOTE =
  "No period was given, so this covers the current day only (period 'C1D'). For events, metrics " +
  "and other time series pass period, e.g. 'L7D' or 'L4W', to count a longer window.";

/** Caveat for a breakdown of a snapshot provider by time bucket. */
const BUCKETS_NOTE =
  'Each group is the count in one time bucket. total adds the buckets up, so it is not a number ' +
  'of records.';

/** Time dimensions: grouped by one of them, a count over several buckets stays one per bucket. */
const TIME_DIMENSIONS = ['timestamp', 'date', 'week', 'dayOfWeek', 'hour', 'minute'];

/** Arguments accepted by the `calm_analytics` tool. */
export type CalmAnalyticsArgs = z.infer<z.ZodObject<typeof calmAnalyticsShape>>;

/**
 * Handle a `calm_analytics` call.
 *
 * @param clients - The Cloud ALM client container.
 * @param args - Validated tool arguments (provider is constrained by the schema).
 * @returns The analytics dataset, or a count/breakdown, as a JSON tool result.
 */
export async function handleCalmAnalytics(
  clients: CalmClients,
  args: CalmAnalyticsArgs,
): Promise<CallToolResult> {
  const counting = args.count_only === true || args.group_by !== undefined;
  const countResolution = PROVIDERS_WITHOUT_RESOLUTION.has(args.provider)
    ? undefined
    : COUNT_RESOLUTION;

  // A count returns no rows, so a row window or a column list would be ignored without a word.
  const window = (['top', 'skip', 'select', 'with_count'] as const).filter(
    (name) => args[name] !== undefined,
  );
  if (counting && window.length > 0) {
    return errorResult(
      `${window.join(', ')} ${window.length > 1 ? 'apply' : 'applies'} to returned rows, but ` +
        'count_only/group_by return a total. Drop ' +
        `${window.length > 1 ? 'them' : 'it'}.`,
    );
  }

  // A filter the service is known to drop would come back as every row, looking filtered.
  const ignored = ANALYTICS_PROVIDER_FIELDS[args.provider]?.ignoredFilters ?? {};
  const dropped = filterField(args.filter, Object.keys(ignored));
  if (dropped) {
    return errorResult(
      `The ${args.provider} provider ignores a $filter on ${dropped}: Cloud ALM would return ` +
        `every row as if filtered. ${ignored[dropped]}`,
    );
  }
  // And one it applies to something other than the values its rows show comes back empty.
  const unmatched = ANALYTICS_PROVIDER_FIELDS[args.provider]?.unmatchedFilters ?? {};
  const missed = filterField(args.filter, Object.keys(unmatched));
  if (missed) {
    return errorResult(
      `The ${args.provider} provider does not match a $filter on ${missed} against the values ` +
        `its rows show: on a tenant, a value copied from a row matched nothing, so an empty ` +
        `answer would not mean there are none. ${unmatched[missed]}`,
    );
  }

  // And one it would answer as another question: `ne` as `eq`, `or` across fields as `and`.
  const problem = analyticsFilterProblem(args.filter);
  if (problem) return errorResult(problem);

  // A snapshot provider holds every record once per day. Counted over several days, each record
  // counts once per bucket: 441 "entities" for 63 tasks over L1W on a tenant. Only a breakdown by
  // a time dimension keeps the buckets apart.
  const period = args.period ?? controlValue(args.filter, 'period');
  const severalBuckets = period !== undefined && !/^[CL]1D$/i.test(period);
  const snapshot = ANALYTICS_PROVIDER_FIELDS[args.provider]?.identity !== undefined;
  const perBucket = parseFields(args.group_by ?? '').some((key) => TIME_DIMENSIONS.includes(key));
  if (counting && snapshot && severalBuckets && !perBucket) {
    return errorResult(
      `${args.provider} is a daily snapshot: over period '${period}' every record would be ` +
        'counted once per day or bucket, not once. Leave out period to count the latest ' +
        "snapshot, or put a time dimension into group_by (e.g. group_by:'date') for the count " +
        'per day.',
    );
  }

  try {
    // Counting pins the window so the row count equals the entity count; a plain query keeps the
    // service defaults unless the caller asked for a specific window.
    const filter = mergeAnalyticsFilter(args.filter, {
      period: args.period ?? (counting ? COUNT_PERIOD : undefined),
      resolution: args.resolution ?? (counting ? countResolution : undefined),
    });

    if (counting) {
      // The same window with the caller's dimension filter removed. Comparing against it is how a
      // filter the service dropped is caught; see `filterWarning` in `counting.ts`.
      // It must cover the caller's window: one the filter sets itself (`period eq 'L4W'`) included.
      const baseline = filtersDimensions(args.filter)
        ? mergeAnalyticsFilter(undefined, {
            period: args.period ?? controlValue(args.filter, 'period') ?? COUNT_PERIOD,
            resolution:
              args.resolution ?? controlValue(args.filter, 'resolution') ?? countResolution,
          })
        : undefined;

      const result = await countAnalytics(
        clients,
        args.provider,
        filter,
        ANALYTICS_PROVIDER_FIELDS[args.provider],
        {
          subject: { provider: args.provider },
          groupBy: args.group_by,
          groupLimit: args.group_limit,
          note:
            snapshot && severalBuckets
              ? `${SNAPSHOT_NOTE} ${BUCKETS_NOTE}`
              : !ANALYTICS_PROVIDER_FIELDS[args.provider]?.identity &&
                  !(args.period ?? controlValue(args.filter, 'period'))
                ? `${SNAPSHOT_NOTE} ${TODAY_NOTE}`
                : SNAPSHOT_NOTE,
          unfilteredBaseline: baseline,
        },
      );
      return jsonResult(result);
    }

    // Each provider is exposed as an entity set of the Analytics OData service.
    const data = await clients.listOData('analytics', args.provider, {
      filter,
      select: args.select,
      top: args.top,
      skip: args.skip,
      count: args.with_count,
    });
    // The service answers 200 when `$select` names a field it does not know: it drops the field
    // and aggregates over the rest, so the rows are not the ones asked for.
    const dropped = droppedSelectFields(data, args.select);
    if (dropped.length > 0) {
      const fields = ANALYTICS_PROVIDER_FIELDS[args.provider];
      const known = fields
        ? [...new Set([...fields.filterable, ...fields.dimensions, ...fields.measures])].sort()
        : selectedFields(data);
      return errorResult(
        `${unknownFieldsMessage('select', dropped, known)}. Cloud ALM dropped ` +
          `${dropped.length > 1 ? 'them' : 'it'} without an error and aggregated over the ` +
          'remaining fields, so calmcp withholds those rows. Field names are case-sensitive in ' +
          'select and group_by.',
      );
    }
    return jsonResult(withNextPage(data, data, args));
  } catch (error) {
    return errorResultFrom(error);
  }
}

/**
 * The fields a response says the service selected: the list in `@context`
 * (`$metadata#Tasks(name,status)`), or the keys of the rows when the context names none.
 *
 * @param body - The parsed analytics response.
 * @returns The field names, or an empty list when the response shows neither.
 */
function selectedFields(body: unknown): string[] {
  const context = (body as { '@context'?: unknown } | null)?.['@context'];
  const listed = typeof context === 'string' ? /\(([^()]*)\)\s*$/.exec(context)?.[1] : undefined;
  const rows = locateRecords(body)?.records ?? [];
  return [...new Set([...(listed ? parseFields(listed) : []), ...rows.flatMap(Object.keys)])];
}

/**
 * The `$select` fields the service dropped from a response.
 *
 * A known field without a value comes back as null, so a requested field that is in neither the
 * `@context` list nor any row is one the service did not know. An empty answer without a context
 * list shows nothing either way and passes.
 *
 * @param body - The parsed analytics response.
 * @param select - The caller's `select`.
 * @returns The requested fields missing from the response.
 */
export function droppedSelectFields(body: unknown, select: string | undefined): string[] {
  if (!select) return [];
  const selected = selectedFields(body);
  if (selected.length === 0) return [];
  return parseFields(select).filter((field) => field !== '*' && !selected.includes(field));
}
