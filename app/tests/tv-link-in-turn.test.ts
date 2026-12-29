import assert from "node:assert/strict";
import { test } from "node:test";
import { inTurn } from "../src/lib/tv-link/in-turn.ts";

test("a synced change that fails does not hold up the ones behind it", async (t) => {
  t.mock.method(console, "warn", () => {});
  const done: string[] = [];
  let busy = 0;
  let idle = 0;
  const add = inTurn(
    async (name: string) => {
      busy += 1;
      assert.equal(busy, 1, "one at a time");
      await new Promise((next) => setImmediate(next));
      busy -= 1;
      if (name === "bad") throw new Error("no");
      done.push(name);
    },
    () => (idle += 1),
  );
  add("bad");
  add("a");
  add("b");
  await new Promise((next) => setTimeout(next, 30));
  assert.deepEqual(done, ["a", "b"]);
  assert.equal(idle, 1);
  add("c");
  await new Promise((next) => setTimeout(next, 30));
  assert.deepEqual(done, ["a", "b", "c"]);
});
