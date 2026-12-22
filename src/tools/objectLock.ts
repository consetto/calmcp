// One write at a time per Cloud ALM object, within this process.
//
// Every update reads the object, checks it and then writes. Two calls on the same object that
// interleave would both pass the check, and the later write would undo the earlier one while both
// report success. Queued, the second call reads what the first one wrote. Other calmcp instances
// and edits in the Cloud ALM UI are not covered; Cloud ALM offers no lock or ETag for those.

import type { ServiceName } from '../config.js';

/** The last call waiting or running per object. */
const queues = new Map<string, Promise<unknown>>();

/**
 * Run `run` once every earlier call on the same object has finished, whatever its outcome.
 *
 * @param service - The Cloud ALM service that owns the object.
 * @param id - The object's uuid; upper and lower case name the same object.
 * @param run - Reads, checks and writes the object.
 * @returns What `run` returns.
 */
export async function withObjectLock<T>(
  service: ServiceName,
  id: string,
  run: () => Promise<T>,
): Promise<T> {
  const key = `${service}/${id.toLowerCase()}`;
  const previous = queues.get(key) ?? Promise.resolve();
  const current = previous.catch(() => undefined).then(run);
  queues.set(key, current);
  try {
    return await current;
  } finally {
    if (queues.get(key) === current) queues.delete(key);
  }
}
