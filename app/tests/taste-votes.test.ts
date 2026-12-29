import assert from "node:assert/strict";
import test from "node:test";
import type { Meta } from "../src/lib/cinemeta.ts";

const kept = new Map<string, string>();
Object.assign(globalThis, {
  localStorage: {
    getItem: (k: string) => kept.get(k) ?? null,
    setItem: (k: string, v: string) => void kept.set(k, v),
    removeItem: (k: string) => void kept.delete(k),
  },
});

const { voteTaste } = await import("../src/lib/first-run/taste-votes.ts");
const { getVote } = await import("../src/lib/feed/preferences.ts");
const film = (id: string) => ({ id, type: "movie", name: id }) as Meta;

test("a title taken out again in the taste step is no longer loved (BUG 393)", () => {
  let voted = voteTaste([film("tt1"), film("tt2")], []);
  assert.equal(getVote("tt1"), "up");
  voted = voteTaste([film("tt2"), film("tt3")], voted);
  assert.equal(getVote("tt1") ?? null, null);
  assert.equal(getVote("tt2"), "up");
  assert.equal(getVote("tt3"), "up");
  voteTaste([], voted);
  assert.equal(getVote("tt3") ?? null, null);
});
