/**
 * optimistic-kit — optimistic updates with automatic rollback on error and a
 * pluggable conflict-resolution strategy, framework-agnostic at its core.
 *
 * Framework adapters live in separate entrypoints so nothing pulls React
 * Query or SWR into your bundle:
 *   - `optimistic-kit/react-query`
 *   - `optimistic-kit/swr`
 */
export type {
  CommitOptions,
  ConflictInput,
  ConflictStrategy,
  Layer,
  LayerHandle,
  Updater,
} from "./types.js";

export { applyOptimistic, createLayer, nextLayerId } from "./layers.js";

export {
  asStrategy,
  clientWins,
  lastWriteWins,
  merge,
  serverWins,
} from "./conflict.js";

export {
  OptimisticManager,
  createOptimisticTransaction,
} from "./transaction.js";
export type {
  OptimisticTransaction,
  Subscriber,
  TransactionSpec,
} from "./transaction.js";
