/**
 * Core, framework-agnostic types for optimistic-kit.
 *
 * The library models an optimistic update as a **confirmed base** plus an
 * ordered **stack of in-flight layers**. Each layer is a pure updater; the
 * visible state is the base folded through every layer in order. This is what
 * lets two concurrent optimistic mutations coexist without clobbering each
 * other's rollback.
 */

/** A pure state transition. Given the current value, return the next value. */
export type Updater<T> = (state: T) => T;

/**
 * A single in-flight optimistic change sitting on top of the confirmed base.
 * `apply` is expressed relative to the confirmed base, not the visible state,
 * so committing or rolling back one layer never disturbs another.
 */
export interface Layer<T> {
  /** Stable identifier, unique within a manager. */
  readonly id: string;
  /** The optimistic patch for this layer. */
  readonly apply: Updater<T>;
  /** Optional free-form metadata (mutation name, variables, timestamp, …). */
  readonly meta?: unknown;
}

/**
 * The three values a conflict strategy arbitrates between when a mutation
 * settles: the confirmed base before this layer, the value this layer
 * optimistically predicted, and the value the server actually returned.
 */
export interface ConflictInput<T> {
  /** Confirmed state before this layer's optimistic patch. */
  readonly base: T;
  /** What the layer optimistically predicted (`layer.apply(base)`). */
  readonly optimistic: T;
  /** What the server actually returned for this slice. */
  readonly server: T;
}

/**
 * A pluggable policy for reconciling the optimistic prediction with the
 * server's response when they diverge. Applied at commit time.
 */
export interface ConflictStrategy<T> {
  /** Resolve the confirmed value from the three candidate states. */
  resolve(input: ConflictInput<T>): T;
}

/** Options accepted when committing a layer to the confirmed base. */
export interface CommitOptions<T> {
  /**
   * Strategy used when a `server` value is supplied and diverges from the
   * optimistic prediction. Defaults to {@link serverWins}.
   */
  readonly conflict?: ConflictStrategy<T>;
}

/**
 * A handle returned from {@link OptimisticManager.begin}. Lets the caller
 * settle exactly the layer they started, regardless of what else is in flight.
 */
export interface LayerHandle<T> {
  /** The layer's id. */
  readonly id: string;
  /** Remove this layer, leaving every other in-flight layer intact. */
  rollback(): boolean;
  /**
   * Fold this layer into the confirmed base and remove it from the stack.
   * With no `server` value the optimistic prediction is trusted as-is;
   * otherwise the conflict strategy decides. Returns the new confirmed base.
   */
  commit(server?: T, options?: CommitOptions<T>): T;
}
