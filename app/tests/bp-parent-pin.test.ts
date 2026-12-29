// @ts-expect-error Node test types are intentionally outside the browser-only tsconfig.
import assert from "node:assert/strict";
// @ts-expect-error Node test types are intentionally outside the browser-only tsconfig.
import { readFileSync } from "node:fs";
// @ts-expect-error Node test types are intentionally outside the browser-only tsconfig.
import test from "node:test";
import { bpWhoParentHash } from "../src/views/big-picture/bp-who-is-watching-logic.ts";

const read = (name: string) =>
  readFileSync(new URL(`../src/views/big-picture/${name}`, import.meta.url), "utf8");

test("leaving a child's profile on the TV needs the parent PIN, when there is one", () => {
  const child = { id: "child", kid: { parentPinHash: "parent" } };
  assert.equal(bpWhoParentHash(child, "grown-up"), "parent");
  assert.equal(bpWhoParentHash(child, "child"), null);
  assert.equal(bpWhoParentHash({ id: "child", kid: { parentPinHash: null } }, "grown-up"), null);
  assert.equal(bpWhoParentHash({ id: "grown-up", kid: null }, "child"), null);
  assert.equal(bpWhoParentHash(null, "child"), null);
});

test("the faces ask for it before anything is opened", () => {
  const src = read("bp-who-is-watching.tsx");
  const choose = src.slice(src.indexOf("const choose = "), src.indexOf("const unlocked = "));
  assert.ok(choose.indexOf("bpWhoParentHash(") > 0);
  assert.ok(choose.indexOf("bpWhoParentHash(") < choose.indexOf("open(profile)"));
});

test("Time's up asks a grown-up for the parent PIN, not for the child's", () => {
  assert.match(read("bp-curfew-lock.tsx"), /verify=\{pin\.verify\}/);
  assert.doesNotMatch(read("bp-curfew-lock.tsx"), /BpWhoPin/);
  assert.match(read("bp-who-is-watching-pin.tsx"), /parent\s+\? t\("Parent PIN"\)/);
});
