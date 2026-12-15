// Building the `$filter` expression for the Cloud ALM Analytics service.
//
// Analytics has no query parameters of its own for the time window: `period` and `resolution` are
// control properties that travel *inside* `$filter`, alongside the real dimensions. That is easy to
// get wrong and impossible to guess, so it is expressed once here and shared by `calmAnalytics.ts`
// and `counting.ts`.
//
// Why counting pins them. An analytics row is a data point, not an entity: each task appears once
// per time bucket, so the row count at `period eq 'L4W' and resolution eq 'W'` is roughly four
// times the number of tasks. The service defaults to a single daily bucket, which makes an
// unpinned count right by accident rather than by construction. Pinning the window and echoing it
// back turns a wrong assumption into something visible in the response instead of a plausible
// number with no provenance.

import { odataString } from '../calm/odata.js';

/** Time window used for counting: the current day, i.e. one bucket. */
export const COUNT_PERIOD = 'C1D';

/**
 * Bucket size used for counting.
 *
 * The endpoint prose also lists `R` (raw) and `P` (period), but the per-provider schemas declare
 * `enum: [D, W, M, Y]` with `default: D`, so `D` is the value the service is documented to accept
 * everywhere. Combined with {@link COUNT_PERIOD} it yields exactly one bucket.
 */
export const COUNT_RESOLUTION = 'D';

/**
 * Providers without a `resolution` field. `ConfigurationItems` lists configuration snapshots, not
 * time buckets, and answers 400 ("property 'resolution' ... is not defined") when one is sent.
 */
export const PROVIDERS_WITHOUT_RESOLUTION: ReadonlySet<string> = new Set(['ConfigurationItems']);

/** Control properties recognised inside an analytics `$filter`. */
export interface AnalyticsControls {
  period?: string;
  resolution?: string;
}

/**
 * Merge analytics control properties into a `$filter` expression.
 *
 * A control the caller already mentioned in their own `filter` is left alone, so an explicit
 * expression always wins over a default.
 *
 * @param filter - The caller's `$filter`, if any.
 * @param controls - The control properties to ensure are present.
 * @returns The combined expression, or `undefined` when there is nothing to send.
 */
export function mergeAnalyticsFilter(
  filter: string | undefined,
  controls: AnalyticsControls,
): string | undefined {
  const clauses: string[] = [];
  const base = filter?.trim();

  for (const [name, value] of Object.entries(controls)) {
    if (!value) continue;
    if (base && mentionsControl(base, name)) continue;
    clauses.push(`${name} eq ${odataString(value)}`);
  }

  if (clauses.length === 0) return base || undefined;
  // Parenthesise the caller's expression: `a or b and period eq 'C1D'` would otherwise bind the
  // control to `b` only.
  return base ? `(${base}) and ${clauses.join(' and ')}` : clauses.join(' and ');
}

/**
 * Whether a `$filter` expression already constrains a control property.
 *
 * Matched on a word boundary so `resolution` does not match a dimension merely containing it.
 *
 * @param filter - The expression to inspect.
 * @param name - The control property name.
 * @returns True when the property is already present.
 */
function mentionsControl(filter: string, name: string): boolean {
  return new RegExp(`\\b${name}\\b\\s+eq\\b`, 'i').test(filter);
}

/**
 * The first of `fields` a `$filter` names outside its string literals, if any.
 *
 * Matched on a whole word: `type` does not match `typeID`, and `'metricName'` inside a quoted
 * value does not count. The case is ignored, as the service ignores it in `$filter` (verified on a
 * tenant: `TYPEID eq 'CALMUS'` filters like `typeID`, and `Type` is dropped like `type`), so a
 * differently cased name must not slip past.
 *
 * @param filter - The caller's `$filter`.
 * @param fields - Field names to look for.
 * @returns The first field found, or undefined.
 */
export function filterField(filter: string | undefined, fields: string[]): string | undefined {
  if (!filter) return undefined;
  const code = filter.replace(/'(?:[^']|'')*'/g, "''");
  return fields.find((field) => new RegExp(`(?<![\\w.])${field}(?![\\w.])`, 'i').test(code));
}

/** Analytics properties that set the time window or the output format, not a dimension. */
const CONTROL_PROPERTIES = ['period', 'resolution', 'timeZone', 'firstWeekDay', 'timestampFormat'];

/**
 * The value a `$filter` gives a control property (`period eq 'L4W'` gives `L4W`), if any.
 *
 * @param filter - The caller's `$filter`.
 * @param name - The control property name.
 * @returns The value, or undefined when the filter does not set it.
 */
export function controlValue(filter: string | undefined, name: string): string | undefined {
  if (!filter) return undefined;
  return new RegExp(`\\b${name}\\s+eq\\s+'((?:[^']|'')*)'`, 'i')
    .exec(filter)?.[1]
    ?.replace(/''/g, "'");
}

/**
 * Whether a `$filter` constrains a dimension, rather than only setting control properties. A filter
 * of controls alone selects no subset, so comparing it with the unfiltered window proves nothing.
 *
 * @param filter - The caller's `$filter`.
 * @returns True when something besides control properties remains.
 */
export function filtersDimensions(filter: string | undefined): boolean {
  if (!filter) return false;
  const rest = filter
    .replace(new RegExp(`\\b(${CONTROL_PROPERTIES.join('|')})\\s+eq\\s+'(?:[^']|'')*'`, 'gi'), '')
    .replace(/\b(and)\b|[()\s]/gi, '');
  return rest !== '';
}
