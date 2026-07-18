/**
 * React Query adapter. Wires the core engine into a `useMutation` lifecycle
 * (`onMutate` / `onError` / `onSuccess` / `onSettled`) and returns the option
 * object to spread into `useMutation`.
 *
 * React Query is NOT a runtime dependency. We hand-write the minimal structural
 * types we actually touch, so importing this module never drags
 * `@tanstack/react-query` into your bundle. It is structurally compatible with
 * a real `QueryClient`.
 */
import { asStrategy, serverWins } from "./conflict.js";
import { OptimisticManager } from "./transaction.js";
import type { ConflictStrategy } from "./types.js";

/** The slice of `QueryClient` this adapter uses. A real client satisfies it. */
export interface QueryClientLike {
  getQueryData<TData = unknown>(queryKey: readonly unknown[]): TData | undefined;
  setQueryData<TData = unknown>(
    queryKey: readonly unknown[],
    updater: TData | undefined,
  ): TData | undefined;
  cancelQueries(filters: { queryKey: readonly unknown[] }): Promise<void>;
  invalidateQueries(filters: { queryKey: readonly unknown[] }): Promise<void>;
}

/** Context threaded from `onMutate` to `onError` / `onSuccess` / `onSettled`. */
export interface OptimisticContext<TData> {
  /** Confirmed data captured before the optimistic patch (for rollback). */
  readonly previous: TData | undefined;
  /** The optimistic value written to the cache. */
  readonly optimistic: TData;
  /** Layer id, when a shared {@link OptimisticManager} backs this mutation. */
  readonly layerId?: string;
}

export interface OptimisticMutationConfig<TData, TVariables, TResult> {
  /** The query client whose cache is patched. */
  queryClient: QueryClientLike;
  /** Query key to snapshot, patch, and invalidate. */
  queryKey: readonly unknown[];
  /** Produce the optimistic cache value from the previous value + variables. */
  updater: (previous: TData | undefined, variables: TVariables) => TData;
  /**
   * Optional shared manager for correct layered rollback when several
   * mutations over this key are in flight at once. Its base should track the
   * confirmed cache value. When omitted, a per-mutation snapshot is used.
   */
  manager?: OptimisticManager<TData>;
  /** Map the mutation result to the cache slice for reconciliation. */
  reconcile?: (result: TResult, variables: TVariables) => TData;
  /** Conflict strategy applied when `reconcile` yields a diverging value. */
  conflict?: ConflictStrategy<TData>;
  /** Invalidate the query key in `onSettled` (default `true`). */
  invalidate?: boolean;
}

/** The lifecycle handlers to spread into `useMutation({ ... })`. */
export interface OptimisticMutationHandlers<TData, TVariables, TResult> {
  onMutate: (variables: TVariables) => Promise<OptimisticContext<TData>>;
  onError: (
    error: unknown,
    variables: TVariables,
    context: OptimisticContext<TData> | undefined,
  ) => void;
  onSuccess: (
    result: TResult,
    variables: TVariables,
    context: OptimisticContext<TData> | undefined,
  ) => void;
  onSettled: () => void;
}

/**
 * Build the `useMutation` lifecycle handlers for an optimistic update with
 * automatic rollback.
 *
 * @example
 * ```ts
 * const mutation = useMutation({
 *   mutationFn: (patch: Partial<Todo>) => api.patchTodo(id, patch),
 *   ...optimisticMutation<Todo, Partial<Todo>, Todo>({
 *     queryClient,
 *     queryKey: ["todo", id],
 *     updater: (prev, patch) => ({ ...prev!, ...patch }),
 *     reconcile: (server) => server,
 *     conflict: lastWriteWins((t) => t.version),
 *   }),
 * });
 * ```
 */
export function optimisticMutation<TData, TVariables = void, TResult = unknown>(
  config: OptimisticMutationConfig<TData, TVariables, TResult>,
): OptimisticMutationHandlers<TData, TVariables, TResult> {
  const { queryClient, queryKey, updater, manager, reconcile, conflict } = config;
  const invalidate = config.invalidate ?? true;

  return {
    async onMutate(variables) {
      await queryClient.cancelQueries({ queryKey });
      const previous = queryClient.getQueryData<TData>(queryKey);

      if (manager) {
        if (previous !== undefined) manager.setBase(previous);
        const handle = manager.begin((state) => updater(state, variables));
        const optimistic = manager.getState();
        queryClient.setQueryData<TData>(queryKey, optimistic);
        return { previous, optimistic, layerId: handle.id };
      }

      const optimistic = updater(previous, variables);
      queryClient.setQueryData<TData>(queryKey, optimistic);
      return { previous, optimistic };
    },

    onError(_error, _variables, context) {
      if (!context) return;
      if (manager && context.layerId) {
        manager.rollback(context.layerId);
        queryClient.setQueryData<TData>(queryKey, manager.getState());
        return;
      }
      queryClient.setQueryData<TData>(queryKey, context.previous);
    },

    onSuccess(result, variables, context) {
      if (reconcile === undefined) return;
      const server = reconcile(result, variables);
      const strategy: ConflictStrategy<TData> = conflict ?? asStrategy<TData>(serverWins);

      if (manager && context?.layerId) {
        manager.commit(context.layerId, server, { conflict: strategy });
        queryClient.setQueryData<TData>(queryKey, manager.getState());
        return;
      }

      const optimistic = context?.optimistic ?? server;
      const base = context?.previous ?? optimistic;
      queryClient.setQueryData<TData>(
        queryKey,
        strategy.resolve({ base, optimistic, server }),
      );
    },

    onSettled() {
      if (invalidate) void queryClient.invalidateQueries({ queryKey });
    },
  };
}
