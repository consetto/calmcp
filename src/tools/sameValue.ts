// Comparing what calmcp sent with what Cloud ALM stored or holds.

import { isGuid } from '../client/odata.js';

/**
 * Whether two ids name the same object. GUIDs are compared without regard to case: the schemas
 * accept upper case, and Cloud ALM answers in lower case.
 */
export function sameId(a: unknown, b: unknown): boolean {
  if (isGuid(a) && isGuid(b)) return a.toLowerCase() === b.toLowerCase();
  return a === b;
}

/** Equal as JSON values, with GUIDs compared as {@link sameId} does. */
export function sameValue(a: unknown, b: unknown): boolean {
  return JSON.stringify(normalize(a ?? null)) === JSON.stringify(normalize(b ?? null));
}

function normalize(value: unknown): unknown {
  if (isGuid(value)) return value.toLowerCase();
  if (Array.isArray(value)) return value.map(normalize);
  if (value !== null && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, normalize(v)]));
  }
  return value;
}
