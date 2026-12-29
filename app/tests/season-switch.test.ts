import assert from "node:assert/strict";
import test from "node:test";
import { CALM_MS, listState, markedSeason, rowsToHold } from "../src/lib/season-switch.ts";

const keys = ["1", "2", "3"];
test("the clicked season is marked at once, and exactly one is", () => {
  assert.equal(markedSeason(keys, "1", null), "1");
  assert.equal(markedSeason(keys, "1", { key: "3", from: "1" }), "3");
});
test("once the page has moved the page decides", () => {
  assert.equal(markedSeason(keys, "3", { key: "3", from: "1" }), "3");
  assert.equal(markedSeason(keys, "2", { key: "3", from: "1" }), "2");
  assert.equal(markedSeason(keys, "1", { key: "9", from: "1" }), "1");
});
test("no placeholder when it is fast, a way out when it fails", () => {
  assert.equal(listState({ loading: true, count: 0, waitedMs: CALM_MS - 1 }), "waiting");
  assert.equal(listState({ loading: true, count: 5, waitedMs: CALM_MS }), "placeholder");
  assert.equal(listState({ loading: false, count: 5, waitedMs: 999 }), "ready");
  assert.equal(listState({ loading: false, count: 0, waitedMs: 999 }), "failed");
});
test("the placeholders are as many as the season has", () => {
  assert.equal(rowsToHold(12), 12);
  assert.equal(rowsToHold(undefined), 8);
  assert.equal(rowsToHold(900), 24);
});
