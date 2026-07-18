import { test } from "node:test";
import assert from "node:assert/strict";
import {
  clientWins,
  lastWriteWins,
  merge,
  serverWins,
} from "../src/conflict.js";
import { asStrategy } from "../src/conflict.js";

interface Doc {
  title: string;
  body: string;
  version: number;
}

const base: Doc = { title: "base", body: "b0", version: 1 };
const optimistic: Doc = { title: "optimistic", body: "b1", version: 2 };
const server: Doc = { title: "server", body: "b2", version: 3 };

test("serverWins keeps the server value", () => {
  const strat = asStrategy<Doc>(serverWins);
  const out = strat.resolve({ base, optimistic, server });
  assert.equal(out, server);
  assert.equal(out.title, "server");
});

test("clientWins keeps the optimistic value", () => {
  const strat = asStrategy<Doc>(clientWins);
  const out = strat.resolve({ base, optimistic, server });
  assert.equal(out, optimistic);
  assert.equal(out.title, "optimistic");
});

test("lastWriteWins picks the higher version — server newer", () => {
  const strat = lastWriteWins<Doc>((d) => d.version);
  const out = strat.resolve({ base, optimistic, server });
  assert.equal(out.version, 3);
  assert.equal(out.title, "server");
});

test("lastWriteWins picks the higher version — client newer", () => {
  const strat = lastWriteWins<Doc>((d) => d.version);
  const clientNewer: Doc = { title: "optimistic", body: "b1", version: 9 };
  const out = strat.resolve({ base, optimistic: clientNewer, server });
  assert.equal(out.version, 9);
  assert.equal(out.title, "optimistic");
});

test("lastWriteWins breaks ties in favor of the server", () => {
  const strat = lastWriteWins<Doc>((d) => d.version);
  const tie: Doc = { title: "optimistic", body: "b1", version: 3 };
  const out = strat.resolve({ base, optimistic: tie, server });
  assert.equal(out.title, "server");
});

test("merge runs a custom field-level merge", () => {
  const strat = merge<Doc>(({ optimistic: o, server: s }) => ({
    // Take the server's canonical body/version but keep the local title edit.
    title: o.title,
    body: s.body,
    version: s.version,
  }));
  const out = strat.resolve({ base, optimistic, server });
  assert.equal(out.title, "optimistic");
  assert.equal(out.body, "b2");
  assert.equal(out.version, 3);
});
