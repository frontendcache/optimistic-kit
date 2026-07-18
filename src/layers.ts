import type { Layer, Updater } from "./types.js";

let counter = 0;

/**
 * Generate a process-unique layer id. Not cryptographic — just needs to be
 * distinct within a running manager so handles can target the right layer.
 */
export function nextLayerId(prefix = "layer"): string {
  counter += 1;
  return `${prefix}-${counter}`;
}

/**
 * The pure reducer at the heart of the library: fold the confirmed `base`
 * through every layer, in order, to produce the currently visible state.
 *
 * This function has no side effects and does not mutate `base` or `layers`,
 * which is what makes rollback trivial — dropping a layer and re-running
 * `applyOptimistic` reconstructs exactly the state without it.
 */
export function applyOptimistic<T>(base: T, layers: readonly Layer<T>[]): T {
  let state = base;
  for (const layer of layers) {
    state = layer.apply(state);
  }
  return state;
}

/** Construct a {@link Layer} from an updater, assigning an id if none is given. */
export function createLayer<T>(
  apply: Updater<T>,
  options: { id?: string; meta?: unknown } = {},
): Layer<T> {
  return {
    id: options.id ?? nextLayerId(),
    apply,
    meta: options.meta,
  };
}
