import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { test } from "node:test";

// Each start of the app is a process of its own, so nothing is left in memory.
const START = fileURLToPath(new URL("./fixtures/subling-start.ts", import.meta.url));
type End = { items: [string, string][]; given: string[]; token: string | null };
function start(items: End["items"], how: object): End {
  const flags = process.execArgv.filter((flag) => !flag.startsWith("--test"));
  const said = execFileSync(process.execPath, [...flags, START, JSON.stringify({ items, ...how })], {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "ignore"],
    timeout: 50_000,
  });
  return JSON.parse(said.trim().split("\n").at(-1)!) as End;
}
const OFFER = { token: "one", login: "ann" };

for (const [name, answer] of [
  ["a first try without internet", "offline"],
  ["the app closed during the first try", "never"],
] as const)
  test(`${name} is tried again after a restart, though sync offers it no more`, () => {
    const first = start([], { login: "ann", offer: OFFER, answer });
    assert.deepEqual([first.given, first.token], [["one"], null]);
    const again = start(first.items, { answer: "offline" });
    assert.deepEqual([again.given, again.token], [["one"], null]);
    const third = start(again.items, { answer: "yes" });
    assert.deepEqual([third.given, third.token], [["one"], "one"]);
    assert.ok(!third.items.some(([, text]) => text.includes('"waiting":{"sam"')));
  });

test("a clear no is not tried again after a restart", () => {
  const first = start([], { login: "ann", offer: OFFER, answer: "no" });
  assert.deepEqual(first.given, ["one"]);
  assert.deepEqual(start(first.items, { answer: "yes" }).given, []);
});

test("nor is one of someone who has signed out", () => {
  const first = start([], { login: "ann", offer: OFFER, answer: "offline" });
  const out = start(first.items, { signOut: true, answer: "offline" });
  assert.deepEqual(start(out.items, { login: "ben", answer: "yes" }).given, []);
});
