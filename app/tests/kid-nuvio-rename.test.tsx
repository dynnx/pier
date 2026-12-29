import assert from "node:assert/strict";
import test from "node:test";
import { again, button, click, fill, now, parentPin, pinField } from "./helpers/profile-editor.tsx";
import { twoPeople, wait } from "./helpers/two-people.tsx";

const { hashProfilePassword } = await import("../src/lib/profile-password.ts");
const { nuvioKidKey } = await import("../src/lib/kid-lock.ts");
const { loadNuvioState, saveNuvioState } = await import("../src/lib/nuvio/nuvio-client.ts");
const LIMITS = {
  age: 5,
  curfewMinutes: 30,
  parentPinHash: await hashProfilePassword("8642"),
};
const kept = () => JSON.parse(localStorage.getItem(nuvioKidKey(2)) ?? "null");

async function start() {
  twoPeople("Nuvio");
  const state = loadNuvioState();
  // Pier never tells Nuvio that a profile is a child's.
  state.profiles[1].is_kids = false;
  saveNuvioState(state);
  localStorage.setItem(nuvioKidKey(2), JSON.stringify(LIMITS));
  return again();
}

test("saving a child's Nuvio profile without a change keeps its age, limit and parent PIN", async () => {
  const close = await start();
  try {
    await click("Edit Sam");
    await click("Save changes");
    await wait(50);
    assert.equal(button("Save changes"), undefined, "it was saved");
    assert.deepEqual(kept(), LIMITS);
    assert.deepEqual(now.profiles.find((one) => one.name === "Sam")?.kid, LIMITS);
  } finally {
    await close();
  }
});

test("a grown-up can still make it an ordinary profile", async () => {
  const close = await start();
  try {
    await click("Edit Sam");
    assert.ok(parentPin(), "the child's settings are in view");
    await click("Kids profile");
    await click("Save changes");
    assert.deepEqual(kept(), LIMITS, "not without the parent PIN");
    await fill(pinField(), "8642");
    await wait(400);
    assert.equal(kept(), null);
  } finally {
    await close();
  }
});
