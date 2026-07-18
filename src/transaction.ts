import { asStrategy, serverWins } from "./conflict.js";
import { applyOptimistic, nextLayerId } from "./layers.js";
import type {
  CommitOptions,
  ConflictStrategy,
  Layer,
  LayerHandle,
  Updater,
} from "./types.js";

/** Notified with the freshly-computed visible state whenever it changes. */
export type Subscriber<T> = (state: T) => void;

/**
 * A stateful engine that models optimistic updates as a confirmed base plus an
 * ordered stack of in-flight layers.
 *
 * The invariant it protects: **rolling back or committing one layer never
 * disturbs another.** Each layer's patch is expressed relative to the confirmed
 * base, so the visible state is always `applyOptimistic(base, layers)` — a pure
 * function of the current stack. Drop a layer and the state without it is
 * reconstructed exactly; no manual "undo" bookkeeping, no lost concurrent edit.
 */
export class OptimisticManager<T> {
  #base: T;
  #layers: Layer<T>[] = [];
  readonly #subscribers = new Set<Subscriber<T>>();

  constructor(base: T) {
    this.#base = base;
  }

  /** The confirmed, server-acknowledged state (no in-flight layers applied). */
  get base(): T {
    return this.#base;
  }

  /** The in-flight layers, oldest first. Read-only snapshot. */
  get layers(): readonly Layer<T>[] {
    return this.#layers.slice();
  }

  /** How many optimistic mutations are currently in flight. */
  get pending(): number {
    return this.#layers.length;
  }

  /** The currently visible state: confirmed base folded through every layer. */
  getState(): T {
    return applyOptimistic(this.#base, this.#layers);
  }

  /**
   * Replace the confirmed base — e.g. after a background refetch delivered
   * fresh server state. In-flight layers are preserved and re-applied on top,
   * so an unrelated background update won't erase an optimistic edit that
   * hasn't settled yet.
   */
  setBase(next: T): void {
    this.#base = next;
    this.#emit();
  }

  /** Subscribe to visible-state changes. Returns an unsubscribe function. */
  subscribe(fn: Subscriber<T>): () => void {
    this.#subscribers.add(fn);
    return () => {
      this.#subscribers.delete(fn);
    };
  }

  /**
   * Push a new optimistic layer and return a handle to settle exactly it.
   * The visible state immediately reflects the patch.
   */
  begin(
    apply: Updater<T>,
    options: { id?: string; meta?: unknown } = {},
  ): LayerHandle<T> {
    const id = options.id ?? nextLayerId();
    if (this.#layers.some((l) => l.id === id)) {
      throw new Error(`optimistic-kit: layer id "${id}" is already in flight`);
    }
    this.#layers.push({ id, apply, meta: options.meta });
    this.#emit();

    return {
      id,
      rollback: () => this.rollback(id),
      commit: (server?: T, commitOptions?: CommitOptions<T>) =>
        this.commit(id, server, commitOptions),
    };
  }

  /**
   * Remove a layer by id without touching the confirmed base or any other
   * layer. This is the automatic-rollback primitive: on mutation error, drop
   * the failed layer and every surviving optimistic edit stays visible.
   */
  rollback(id: string): boolean {
    const index = this.#layers.findIndex((l) => l.id === id);
    if (index === -1) return false;
    this.#layers.splice(index, 1);
    this.#emit();
    return true;
  }

  /**
   * Fold a layer into the confirmed base and remove it from the stack.
   *
   * With no `server` value, the layer's optimistic prediction is trusted and
   * promoted to confirmed. With a `server` value the conflict strategy
   * (default {@link serverWins}) arbitrates between the prediction and the
   * server's response. Other in-flight layers are untouched and continue to
   * apply on top of the new base.
   *
   * @returns the new confirmed base.
   */
  commit(id: string, server?: T, options: CommitOptions<T> = {}): T {
    const index = this.#layers.findIndex((l) => l.id === id);
    if (index === -1) {
      throw new Error(`optimistic-kit: cannot commit unknown layer "${id}"`);
    }
    const layer = this.#layers[index]!;
    const optimistic = layer.apply(this.#base);

    let confirmed: T;
    if (server === undefined) {
      confirmed = optimistic;
    } else {
      const strategy: ConflictStrategy<T> =
        options.conflict ?? asStrategy<T>(serverWins);
      confirmed = strategy.resolve({ base: this.#base, optimistic, server });
    }

    this.#base = confirmed;
    this.#layers.splice(index, 1);
    this.#emit();
    return confirmed;
  }

  #emit(): void {
    if (this.#subscribers.size === 0) return;
    const state = this.getState();
    for (const fn of this.#subscribers) fn(state);
  }
}

/** Options for {@link createOptimisticTransaction}. */
export interface TransactionSpec<T> {
  /** Read the current confirmed state from your store/cache. */
  snapshot: () => T;
  /** Produce the optimistic state from the snapshot. */
  apply: Updater<T>;
  /** Write a state back to your store/cache (used for apply, rollback, commit). */
  write: (state: T) => void;
  /**
   * Custom rollback. Defaults to `write(snapshot)`, restoring the exact
   * captured snapshot.
   */
  rollback?: (snapshot: T) => void;
  /** Strategy used at commit time when a server value is supplied. */
  conflict?: ConflictStrategy<T>;
}

/** A single optimistic mutation lifecycle bound to an external store. */
export interface OptimisticTransaction<T> {
  /** The confirmed state captured before the optimistic patch. */
  readonly snapshot: T;
  /** The optimistic state that was written. */
  readonly optimistic: T;
  /** Restore the snapshot exactly. Idempotent-safe to call once. */
  rollback(): void;
  /**
   * Reconcile with the server response and write the confirmed state.
   * Without a `server` value the optimistic state is kept. Returns what was
   * written.
   */
  commit(server?: T, options?: CommitOptions<T>): T;
}

/**
 * A convenience wrapper for the common single-mutation case: capture a
 * snapshot, write an optimistic patch immediately, and expose `rollback()` /
 * `commit()` to settle it. Restoring the captured snapshot on error guarantees
 * the cache returns to its exact pre-mutation state — the correctness property
 * that a naive "re-fetch on error" cannot promise.
 *
 * For concurrent mutations over the same entity, reach for
 * {@link OptimisticManager} instead, which layers edits so one rollback can't
 * discard another's change.
 */
export function createOptimisticTransaction<T>(
  spec: TransactionSpec<T>,
): OptimisticTransaction<T> {
  const snapshot = spec.snapshot();
  const optimistic = spec.apply(snapshot);
  spec.write(optimistic);

  return {
    snapshot,
    optimistic,
    rollback() {
      if (spec.rollback) spec.rollback(snapshot);
      else spec.write(snapshot);
    },
    commit(server?: T, options: CommitOptions<T> = {}): T {
      let confirmed: T;
      if (server === undefined) {
        confirmed = optimistic;
      } else {
        const strategy = options.conflict ?? spec.conflict ?? asStrategy<T>(serverWins);
        confirmed = strategy.resolve({ base: snapshot, optimistic, server });
      }
      spec.write(confirmed);
      return confirmed;
    },
  };
}
