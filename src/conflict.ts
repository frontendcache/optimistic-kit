import type { ConflictInput, ConflictStrategy } from "./types.js";

/**
 * The server's response is authoritative: discard the optimistic prediction.
 * The safe default when you can't reason about which write is newer.
 */
export const serverWins: ConflictStrategy<unknown> = {
  resolve: (input) => input.server,
};

/**
 * The optimistic prediction is kept even when the server disagrees. Useful
 * when the local edit is a draft the server hasn't caught up to yet, and you
 * plan to re-push it. Use with care — it can mask lost updates.
 */
export const clientWins: ConflictStrategy<unknown> = {
  resolve: (input) => input.optimistic,
};

/**
 * Resolve conflicts by comparing a monotonic version (or timestamp) field:
 * whichever side carries the higher version wins. Ties go to the server, since
 * an equal version means the server has already observed this write.
 *
 * @param getVersion Extracts the comparable version/timestamp from a value.
 */
export function lastWriteWins<T>(getVersion: (value: T) => number): ConflictStrategy<T> {
  return {
    resolve: ({ optimistic, server }) =>
      getVersion(optimistic) > getVersion(server) ? optimistic : server,
  };
}

/**
 * Delegate resolution to a custom merge function — e.g. take the server's
 * canonical fields but preserve a locally-edited field that's still in flight.
 *
 * @param mergeFn Receives base/optimistic/server and returns the merged value.
 */
export function merge<T>(mergeFn: (input: ConflictInput<T>) => T): ConflictStrategy<T> {
  return { resolve: mergeFn };
}

/** Narrow the widely-typed built-ins to a concrete state type. */
export function asStrategy<T>(strategy: ConflictStrategy<unknown>): ConflictStrategy<T> {
  return strategy as ConflictStrategy<T>;
}
