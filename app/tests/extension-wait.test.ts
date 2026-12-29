import assert from "node:assert/strict";
import test from "node:test";
import { inSandbox } from "./addon-formats-harness.ts";

const source = `harbor.register({
  id: "waits", name: "Waits",
  async search(ms) {
    const began = Date.now();
    const said = await harbor.sleep(ms);
    return { waited: Date.now() - began, said: said === undefined };
  },
});`;

test("harbor.sleep waits as long as an extension asks, as on the iPhone and Apple TV", async () => {
  const s = inSandbox(source, () => ({ body: "" }));
  const { waited, said } = await s.call("search", 60);
  assert.ok(waited >= 55, `waited ${waited} ms`);
  assert.equal(said, true);
});

test("a wait that is no number, or below zero, ends at once", async () => {
  const s = inSandbox(source, () => ({ body: "" }));
  for (const ms of [undefined, "soon", -5, Number.NaN, Number.POSITIVE_INFINITY])
    assert.ok((await s.call("search", ms)).waited < 2_000, String(ms));
});
