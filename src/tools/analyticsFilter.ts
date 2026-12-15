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

// --- What the service makes of a filter ----------------------------------------------------------
//
// Checked on a tenant (2026-12-13, Tasks, Defects, Features, Requirements, Metrics, StatusEvents):
// the Analytics service does not evaluate `$filter` as OData. It reads the `field eq value` pairs
// out of it, takes the values of one field as alternatives, and requires every field to match:
//
//   status ne 'A'                      answers status eq 'A' (so do gt, ge, lt and le)
//   not (status eq 'A')                answers status eq 'A'
//   status eq 'A' or typeID eq 'B'     answers status eq 'A' and typeID eq 'B'
//   status eq 'A' and status eq 'B'    answers status eq 'A' or status eq 'B'
//   status in ('A','B'), contains(status,'A'), status eq null     are dropped: every row
//
// Each of these is an answer to another question, with nothing in it to tell. So calmcp reads the
// filter itself and refuses whatever the service would not answer as written.

/** A token of a `$filter` expression. */
type Token =
  | { kind: 'word'; text: string }
  | { kind: 'value' }
  | { kind: 'open' | 'close' | 'comma' };

/** A parsed filter: one `field eq value` clause, or clauses joined by `and`/`or`. */
type Expression = { kind: 'clause'; field: string } | { kind: 'and' | 'or'; terms: Expression[] };

/** Thrown inside the parser with the refusal to return. */
class FilterRefusal extends Error {}

const SHAPE =
  "Write it as field eq 'value' clauses, joined by `and` between different fields and by `or` " +
  "between values of one field, e.g. \"(status eq 'A' or status eq 'B') and typeID eq 'C'\".";

/**
 * Why the Analytics service would not answer a `$filter` as written, if it would not.
 *
 * @param filter - The caller's `$filter`.
 * @returns The refusal text, or undefined when the service evaluates the filter as OData would.
 */
export function analyticsFilterProblem(filter: string | undefined): string | undefined {
  if (!filter?.trim()) return undefined;
  try {
    const tokens = tokenize(filter);
    const state = { tokens, at: 0 };
    const expression = parseOr(state);
    if (state.at < tokens.length) throw new FilterRefusal(`calmcp could not read it. ${SHAPE}`);
    checkShape(expression);
    return undefined;
  } catch (error) {
    if (error instanceof FilterRefusal) {
      return `Cloud ALM analytics would not answer this $filter as written: ${error.message}`;
    }
    throw error;
  }
}

/** Split a filter into tokens; string, number, date and GUID literals all become `value`. */
function tokenize(filter: string): Token[] {
  const tokens: Token[] = [];
  const pattern =
    /\s+|'(?:[^']|'')*'|[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}|-?\d[\w.:+-]*|[A-Za-z_]\w*|[(),]/giy;
  let at = 0;
  while (at < filter.length) {
    pattern.lastIndex = at;
    const text = pattern.exec(filter)?.[0];
    if (text === undefined) {
      throw new FilterRefusal(
        `calmcp could not read it at "${filter.slice(at, at + 20)}". ${SHAPE}`,
      );
    }
    at += text.length;
    if (/^\s/.test(text)) continue;
    if (text === '(') tokens.push({ kind: 'open' });
    else if (text === ')') tokens.push({ kind: 'close' });
    else if (text === ',') tokens.push({ kind: 'comma' });
    else if (/^[A-Za-z_]\w*$/.test(text)) tokens.push({ kind: 'word', text });
    else tokens.push({ kind: 'value' });
  }
  return tokens;
}

interface ParseState {
  tokens: Token[];
  at: number;
}

/** The next token when it is the given keyword (case-insensitive), consuming it. */
function takeWord(state: ParseState, word: string): boolean {
  const token = state.tokens[state.at];
  if (token?.kind !== 'word' || token.text.toLowerCase() !== word) return false;
  state.at += 1;
  return true;
}

function parseOr(state: ParseState): Expression {
  const terms = [parseAnd(state)];
  while (takeWord(state, 'or')) terms.push(parseAnd(state));
  return terms.length === 1 ? (terms[0] as Expression) : { kind: 'or', terms };
}

function parseAnd(state: ParseState): Expression {
  const terms = [parseTerm(state)];
  while (takeWord(state, 'and')) terms.push(parseTerm(state));
  return terms.length === 1 ? (terms[0] as Expression) : { kind: 'and', terms };
}

function parseTerm(state: ParseState): Expression {
  const token = state.tokens[state.at];
  if (token?.kind === 'open') {
    state.at += 1;
    const inner = parseOr(state);
    if (state.tokens[state.at]?.kind !== 'close') {
      throw new FilterRefusal(`a parenthesis is not closed. ${SHAPE}`);
    }
    state.at += 1;
    return inner;
  }
  if (token?.kind !== 'word') throw new FilterRefusal(`calmcp could not read it. ${SHAPE}`);
  if (token.text.toLowerCase() === 'not') {
    throw new FilterRefusal(
      '`not` is ignored, so the answer would be the rows that DO match. Use group_by on the ' +
        'field instead and add up the other groups.',
    );
  }
  const field = token.text;
  const next = state.tokens[state.at + 1];
  if (next?.kind === 'open') {
    throw new FilterRefusal(
      `a function such as ${field}() is dropped, so every row would come back. Only ` +
        "field eq 'value' is applied; use group_by on the field to see its values.",
    );
  }
  const operator = next?.kind === 'word' ? next.text.toLowerCase() : '';
  if (['ne', 'gt', 'ge', 'lt', 'le'].includes(operator)) {
    throw new FilterRefusal(
      `\`${field} ${operator}\` is evaluated like \`${field} eq\`, so the answer would be the ` +
        `rows that equal the value. Use group_by:'${field}' instead and add up the groups you ` +
        'want.',
    );
  }
  if (operator === 'in' || operator === 'has') {
    throw new FilterRefusal(
      `\`${operator}\` is dropped, so every row would come back. Write the alternatives as ` +
        `${field} eq 'A' or ${field} eq 'B'.`,
    );
  }
  if (operator !== 'eq') throw new FilterRefusal(`calmcp could not read it. ${SHAPE}`);
  const value = state.tokens[state.at + 2];
  if (value?.kind === 'word' && value.text.toLowerCase() === 'null') {
    throw new FilterRefusal(
      `\`${field} eq null\` is dropped, so every row would come back. Use group_by:'${field}' ` +
        'instead and read the "(none)" group.',
    );
  }
  if (value?.kind !== 'value' && value?.kind !== 'word') {
    throw new FilterRefusal(`calmcp could not read it. ${SHAPE}`);
  }
  state.at += 3;
  return { kind: 'clause', field };
}

/** The field every clause of an expression names, when it is one and the same. */
function singleField(expression: Expression): string | undefined {
  if (expression.kind === 'clause') return expression.field.toLowerCase();
  const fields = new Set(expression.terms.map(singleField));
  const [only] = fields;
  return fields.size === 1 ? only : undefined;
}

/**
 * Refuse a boolean structure the service flattens into something else: it treats the values of
 * one field as alternatives and requires every field, whatever `and`/`or` say.
 */
function checkShape(expression: Expression): void {
  const terms = expression.kind === 'and' ? flatten(expression, 'and') : [expression];
  const seen = new Set<string>();
  for (const term of terms) {
    const field = singleField(term);
    if (term.kind === 'or' && (field === undefined || containsAnd(term))) {
      throw new FilterRefusal(
        '`or` between different fields is evaluated as `and`, so the answer would be the rows ' +
          'matching all of them. Run one call per alternative, or use group_by on the fields ' +
          `and add up the groups. ${SHAPE}`,
      );
    }
    if (field === undefined) continue;
    if (seen.has(field)) {
      throw new FilterRefusal(
        `two \`and\` clauses on ${field} are evaluated as alternatives, so the answer would be ` +
          'the rows matching either value.',
      );
    }
    seen.add(field);
  }
}

/** The terms of nested expressions of one kind, as one list. */
function flatten(expression: Expression, kind: 'and' | 'or'): Expression[] {
  if (expression.kind !== kind) return [expression];
  return expression.terms.flatMap((term) => flatten(term, kind));
}

function containsAnd(expression: Expression): boolean {
  if (expression.kind === 'clause') return false;
  return expression.kind === 'and' || expression.terms.some(containsAnd);
}
