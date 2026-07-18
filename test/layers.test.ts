import { test } from "node:test";
import assert from "node:assert/strict";
import { applyOptimistic, createLayer, nextLayerId } from "../src/layers.js";
import type { Layer } from "../src/types.js";

interface Todo {
  title: string;
  done: boolean;
  version: number;
}

test("applyOptimistic returns the base unchanged when there are no layers", () => {
  const base: Todo = { title: "a", done: false, version: 1 };
  const result = applyOptimistic(base, []);
  assert.equal(result, base);
});

test("applyOptimistic folds layers in order", () => {
  const base: Todo = { title: "a", done: false, version: 1 };
  const layers: Layer<Todo>[] = [
    createLayer((s) => ({ ...s, title: "b" })),
    createLayer((s) => ({ ...s, done: true })),
    createLayer((s) => ({ ...s, title: "c" })),
  ];
  const result = applyOptimistic(base, layers);
  assert.equal(result.title, "c");
  assert.equal(result.done, true);
  // last-in wins for the same field
  assert.notEqual(result.title, "b");
});

test("applyOptimistic does not mutate the base or the layer array", () => {
  const base: Todo = { title: "a", done: false, version: 1 };
  const layers = [createLayer<Todo>((s) => ({ ...s, title: "z" }))];
  applyOptimistic(base, layers);
  assert.equal(base.title, "a");
  assert.equal(layers.length, 1);
});

test("createLayer assigns a unique id and preserves meta", () => {
  const l1 = createLayer<Todo>((s) => s, { meta: { name: "rename" } });
  const l2 = createLayer<Todo>((s) => s);
  assert.notEqual(l1.id, l2.id);
  assert.deepEqual(l1.meta, { name: "rename" });
});

test("nextLayerId produces distinct ids with the given prefix", () => {
  const a = nextLayerId("mut");
  const b = nextLayerId("mut");
  assert.notEqual(a, b);
  assert.ok(a.startsWith("mut-"));
});
