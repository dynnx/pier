import assert from "node:assert/strict";
import test from "node:test";
import { hookHarness } from "./helpers/hook-harness.ts";

const hook = () =>
  hookHarness("src/views/home/hooks/use-account-items.ts", "useAccountItems", {});

test("another account never sees the titles of the one before (BUG 488)", () => {
  const h = hook();
  h.render("ada")[1](["Ada's film"]);
  assert.deepEqual(h.render("ada")[0], ["Ada's film"]);
  // Already in the first picture, before the new account has answered.
  assert.deepEqual(h.render("ben")[0], []);
  const [items, set] = h.render("ben");
  assert.deepEqual(items, []);
  set(["Ben's film"]);
  assert.deepEqual(h.render("ben")[0], ["Ben's film"]);
  assert.deepEqual(h.render(null)[0], []);
});

test("the empty list stays the same one, so nothing is drawn again for it", () => {
  const h = hook();
  assert.equal(h.render(null)[0], h.render("ada")[0]);
});
