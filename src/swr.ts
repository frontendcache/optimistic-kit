/**
 * SWR adapter. Builds the `mutate(key, data, options)` call for an optimistic
 * update, layering the core engine's conflict-resolution on top of SWR's
 * built-in `optimisticData` / `rollbackOnError` and (optionally) an
 * {@link OptimisticManager} for correct layered rollback under concurrency.
 *
 * SWR is NOT a runtime dependency. The `SwrMutate` type below is the minimal
 * structural shape of a bound `mutate` from `useSWRConfig()`; a real one
 * satisfies it.
 */
import { asStrategy, serverWins } from "./conflict.js";
import type { OptimisticManager } from "./transaction.js";
import type { ConflictStrategy } from "./types.js";

/** Options SWR's `mutate` accepts (the subset this adapter sets). */
export interface SwrMutateOptions<TData> {
  optimisticData?: TData | ((current: TData | undefined) => TData);
  rollbackOnError?: boolean;
  populateCache?: boolean | ((result: TData, current: TData | undefined) => TData);
  revalidate?: boolean;
}

/** Structural shape of a bound SWR `mutate`. */
export type SwrMutate = <TData>(
  key: unknown,
  data?: TData | Promise<TData> | ((current: TData | undefined) => Promise<TData> | TData),
  options?: SwrMutateOptions<TData>,
) => Promise<TData | undefined>;

export interface OptimisticSwrConfig<TData> {
  /** SWR cache key to update. */
  key: unknown;
  /** Current confirmed value (used as the conflict base). */
  current: TData;
  /** The optimistic value to display immediately. */
  optimisticData: TData;
  /** The async mutation; its resolved value is reconciled into the cache. */
  mutationFn: () => Promise<TData>;
  /** Conflict strategy applied to `mutationFn`'s result (default serverWins). */
  conflict?: ConflictStrategy<TData>;
  /**
   * Optional shared manager for layered rollback when concurrent mutations
   * touch this key. Its base should track the confirmed value.
   */
  manager?: OptimisticManager<TData>;
  /** Revalidate after settling (default `false` — we already have server data). */
  revalidate?: boolean;
}

/**
 * Run an optimistic SWR mutation with conflict-aware reconciliation and
 * automatic rollback on error.
 *
 * @example
 * ```ts
 * const { mutate } = useSWRConfig();
 * await optimisticMutate(mutate, {
 *   key: ["todo", id],
 *   current: todo,
 *   optimisticData: { ...todo, title },
 *   mutationFn: () => api.patchTodo(id, { title }),
 *   conflict: lastWriteWins((t) => t.version),
 * });
 * ```
 */
export function optimisticMutate<TData>(
  mutate: SwrMutate,
  config: OptimisticSwrConfig<TData>,
): Promise<TData | undefined> {
  const strategy: ConflictStrategy<TData> = config.conflict ?? asStrategy<TData>(serverWins);
  const manager = config.manager;
  const handle = manager?.begin(() => config.optimisticData);

  const resolveConfirmed = (server: TData): TData => {
    if (manager && handle) {
      return manager.commit(handle.id, server, { conflict: strategy });
    }
    return strategy.resolve({
      base: config.current,
      optimistic: config.optimisticData,
      server,
    });
  };

  return mutate(
    config.key,
    async () => {
      try {
        const server = await config.mutationFn();
        return resolveConfirmed(server);
      } catch (error) {
        // Drop this layer so a concurrent optimistic edit survives; SWR's
        // rollbackOnError restores the displayed value for the single case.
        if (manager && handle) manager.rollback(handle.id);
        throw error;
      }
    },
    {
      optimisticData: manager ? manager.getState() : config.optimisticData,
      rollbackOnError: true,
      populateCache: true,
      revalidate: config.revalidate ?? false,
    },
  );
}
