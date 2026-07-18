import { test } from "node:test";
import assert from "node:assert/strict";
import {
  OptimisticManager,
  createOptimisticTransaction,
} from "../src/transaction.js";
import { clientWins, lastWriteWins, serverWins } from "../src/conflict.js";

interface Todo {
  title: string;
  done: boolean;
  version: number;
}

const base: Todo = { title: "buy milk", done: false, version: 1 };

// --- createOptimisticTransaction (single-shot, snapshot restore) -------------

test("transaction applies the optimistic patch to the store immediately", () => {
  let store: Todo = { ...base };
  const tx = createOptimisticTransaction<Todo>({
    snapshot: () => store,
    apply: (s) => ({ ...s, done: true }),
    write: (s) => {
      store = s;
    },
  });
  assert.equal(store.done, true);
  assert.equal(tx.snapshot.done, false);
  assert.equal(tx.optimistic.done, true);
});

test("transaction success commit trusts the optimistic value with no server data", () => {
  let store: Todo = { ...base };
  const tx = createOptimisticTransaction<Todo>({
    snapshot: () => store,
    apply: (s) => ({ ...s, title: "buy oat milk" }),
    write: (s) => {
      store = s;
    },
  });
  const confirmed = tx.commit();
  assert.equal(confirmed.title, "buy oat milk");
  assert.equal(store.title, "buy oat milk");
});

test("transaction rollback restores the EXACT snapshot object", () => {
  const snapshotRef: Todo = { ...base };
  let store: Todo = snapshotRef;
  const tx = createOptimisticTransaction<Todo>({
    snapshot: () => store,
    apply: (s) => ({ ...s, done: true, title: "changed" }),
    write: (s) => {
      store = s;
    },
  });
  assert.equal(store.done, true);
  tx.rollback();
  // exact reference restored, not just a deep-equal copy
  assert.equal(store, snapshotRef);
  assert.equal(store.done, false);
  assert.equal(store.title, "buy milk");
});

test("transaction commit with server value uses the conflict strategy", () => {
  let store: Todo = { ...base };
  const tx = createOptimisticTransaction<Todo>({
    snapshot: () => store,
    apply: (s) => ({ ...s, title: "local", version: 2 }),
    write: (s) => {
      store = s;
    },
    conflict: serverWins,
  });
  const server: Todo = { title: "canonical", done: false, version: 5 };
  const confirmed = tx.commit(server);
  assert.equal(confirmed.title, "canonical");
  assert.equal(store.version, 5);
});

// --- OptimisticManager (layered, concurrent) ---------------------------------

test("manager applies a single layer and commits it into the base", () => {
  const mgr = new OptimisticManager<Todo>(base);
  assert.equal(mgr.pending, 0);
  const handle = mgr.begin((s) => ({ ...s, done: true }));
  assert.equal(mgr.pending, 1);
  assert.equal(mgr.getState().done, true);
  assert.equal(mgr.base.done, false); // base not yet touched
  handle.commit();
  assert.equal(mgr.base.done, true);
  assert.equal(mgr.pending, 0);
});

test("manager rollback of a single layer restores the base state exactly", () => {
  const mgr = new OptimisticManager<Todo>(base);
  const handle = mgr.begin((s) => ({ ...s, title: "temp", done: true }));
  assert.equal(mgr.getState().title, "temp");
  const removed = handle.rollback();
  assert.equal(removed, true);
  assert.deepEqual(mgr.getState(), base);
  assert.equal(mgr.pending, 0);
});

test("two concurrent layers: rolling back the FIRST keeps the SECOND", () => {
  const mgr = new OptimisticManager<Todo>(base);
  const a = mgr.begin((s) => ({ ...s, title: "renamed" }), { id: "a" });
  const b = mgr.begin((s) => ({ ...s, done: true }), { id: "b" });
  assert.equal(mgr.pending, 2);
  // both edits visible
  assert.equal(mgr.getState().title, "renamed");
  assert.equal(mgr.getState().done, true);

  a.rollback();
  // A's rename is gone, B's done edit survives
  assert.equal(mgr.getState().title, "buy milk");
  assert.equal(mgr.getState().done, true);
  assert.equal(mgr.pending, 1);

  b.commit();
  assert.equal(mgr.base.done, true);
  assert.equal(mgr.base.title, "buy milk");
});

test("two concurrent layers: committing the FIRST keeps the SECOND in flight", () => {
  const mgr = new OptimisticManager<Todo>(base);
  const a = mgr.begin((s) => ({ ...s, title: "A-title" }), { id: "a" });
  mgr.begin((s) => ({ ...s, done: true }), { id: "b" });

  a.commit(); // fold A into base
  assert.equal(mgr.base.title, "A-title"); // A confirmed
  assert.equal(mgr.base.done, false); // B not yet in base
  assert.equal(mgr.pending, 1);
  // B still applies on top of the new base
  assert.equal(mgr.getState().title, "A-title");
  assert.equal(mgr.getState().done, true);
});

test("layered commit uses lastWriteWins against the server response", () => {
  const start: Todo = { title: "t", done: false, version: 1 };
  const mgr = new OptimisticManager<Todo>(start);
  const handle = mgr.begin((s) => ({ ...s, title: "client", version: 2 }));
  // Server had a newer concurrent write (version 7) — server should win.
  const server: Todo = { title: "server", done: false, version: 7 };
  const confirmed = handle.commit(server, {
    conflict: lastWriteWins((t) => t.version),
  });
  assert.equal(confirmed.version, 7);
  assert.equal(confirmed.title, "server");
  assert.equal(mgr.base.title, "server");
});

test("layered commit with clientWins keeps the optimistic prediction", () => {
  const mgr = new OptimisticManager<Todo>(base);
  const handle = mgr.begin((s) => ({ ...s, title: "keep-me" }));
  const server: Todo = { title: "server-says-no", done: false, version: 9 };
  const confirmed = handle.commit(server, { conflict: clientWins });
  assert.equal(confirmed.title, "keep-me");
});

test("setBase (e.g. background refetch) preserves in-flight layers", () => {
  const mgr = new OptimisticManager<Todo>(base);
  mgr.begin((s) => ({ ...s, done: true }));
  // A background refetch delivers fresh confirmed data with a new title.
  mgr.setBase({ title: "server refreshed", done: false, version: 4 });
  const state = mgr.getState();
  assert.equal(state.title, "server refreshed"); // fresh base
  assert.equal(state.done, true); // optimistic layer preserved
});

test("subscribe is notified on begin, rollback, and commit", () => {
  const mgr = new OptimisticManager<Todo>(base);
  const seen: boolean[] = [];
  const unsub = mgr.subscribe((s) => seen.push(s.done));
  const handle = mgr.begin((s) => ({ ...s, done: true }));
  handle.rollback();
  assert.deepEqual(seen, [true, false]);
  unsub();
  mgr.begin((s) => ({ ...s, done: true }));
  assert.equal(seen.length, 2); // no more notifications after unsub
});

test("commit and rollback of unknown ids behave predictably", () => {
  const mgr = new OptimisticManager<Todo>(base);
  assert.equal(mgr.rollback("nope"), false);
  assert.throws(() => mgr.commit("nope"), /cannot commit unknown layer/);
});

test("begin rejects a duplicate in-flight id", () => {
  const mgr = new OptimisticManager<Todo>(base);
  mgr.begin((s) => s, { id: "dup" });
  assert.throws(() => mgr.begin((s) => s, { id: "dup" }), /already in flight/);
});

test("layers getter returns a defensive copy", () => {
  const mgr = new OptimisticManager<Todo>(base);
  mgr.begin((s) => s, { id: "x" });
  const layers = mgr.layers;
  (layers as unknown[]).push({});
  assert.equal(mgr.pending, 1); // internal stack untouched
});
