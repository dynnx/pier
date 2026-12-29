import assert from "node:assert/strict";
import test from "node:test";
import {
  asksFor,
  button,
  click,
  fill,
  now,
  parentPin,
  pinField,
  start as open,
} from "./helpers/profile-editor.tsx";

const { hashProfilePassword } = await import("../src/lib/profile-password.ts");

const [ALEX, KIM, PARENT] = await Promise.all(["2468", "1357", "8642"].map(hashProfilePassword));

/** Alex and Kim are grown-ups, Robin is a child. Alex's profile was the last one open. */
const start = (alexPin: string | null, more: { parentPin?: string; kimPin?: string } = {}) =>
  open(
    [
      { id: "alex", name: "Alex", passwordHash: alexPin },
      { id: "kim", name: "Kim", passwordHash: more.kimPin ?? null },
      {
        id: "robin",
        name: "Robin",
        kid: { age: 7, curfewMinutes: null, parentPinHash: more.parentPin ?? null },
      },
    ],
    "alex",
  );
const robin = () => now.profiles.find((one) => one.id === "robin");

test("a child can't give a kid's profile a PIN while the grown-up's is locked", async () => {
  const close = await start(ALEX);
  try {
    await click("Edit Robin");
    if (parentPin()) {
      await fill(parentPin(), "1111");
      await click("Save changes");
    }
    assert.equal(robin()?.kid?.parentPinHash, null);
    assert.ok(asksFor("Alex"));
    await fill(pinField(), "1111");
    assert.equal(parentPin(), null, "a wrong PIN opens nothing");
    await fill(pinField(), "2468");
    assert.ok(parentPin(), "Alex can");
    await fill(parentPin(), "8642");
    await click("Save changes");
    assert.equal(robin()?.kid?.parentPinHash, PARENT);
  } finally {
    await close();
  }
});

test("nor change the PIN, switch the kid off or delete the profile", async () => {
  const close = await start(ALEX, { parentPin: PARENT });
  try {
    await click("Edit Robin");
    if (parentPin()) {
      await click("Kids profile");
      await click("Save changes");
    }
    assert.equal(robin()?.kid?.parentPinHash, PARENT);
    assert.equal(button("Delete profile"), undefined);
  } finally {
    await close();
  }
});

test("nor make a new profile without limits", async () => {
  const close = await start(ALEX);
  try {
    await click("Add profile");
    assert.ok(asksFor("Alex"));
    assert.equal(button("Create profile"), undefined);
    await fill(pinField(), "2468");
    assert.ok(button("Create profile"));
  } finally {
    await close();
  }
});

test("a grown-up's own PIN opens the editor of that profile", async () => {
  const close = await start(null, { kimPin: KIM });
  try {
    await click("Edit Kim");
    assert.ok(asksFor("Kim"));
    await fill(pinField(), "1357");
    assert.ok(button("Save changes"));
  } finally {
    await close();
  }
});

test("a grown-up whose profile is open adds a kid's profile and edits one at once", async () => {
  const close = await start(null);
  try {
    await click("Edit Robin");
    await fill(parentPin(), "8642");
    await click("Save changes");
    assert.equal(robin()?.kid?.parentPinHash, PARENT);
    await click("Add profile");
    await click("Kids profile");
    await fill(
      document.querySelector<HTMLInputElement>('[data-profile-picker] input:not([type="file"])'),
      "Mika",
    );
    await fill(parentPin(), "8642");
    await click("Create profile");
    const mika = now.profiles.find((one) => one.name === "Mika");
    assert.equal(mika?.kid?.parentPinHash, PARENT);
  } finally {
    await close();
  }
});
