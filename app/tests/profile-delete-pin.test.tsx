// BUG 536: once a grown-up has a PIN, deleting anybody's profile asks for a grown-up's.
import assert from "node:assert/strict";
import test from "node:test";
import { button, click, fill, now, pinField, start as open } from "./helpers/profile-editor.tsx";

const { hashProfilePassword } = await import("../src/lib/profile-password.ts");
const [ALEX, KIM] = await Promise.all(["2468", "1357"].map(hashProfilePassword));

/** Alex (the main profile), Kim and Lee are grown-ups, Robin is a child. */
const start = (pins: { alex?: string; kim?: string; parent?: string } = {}) =>
  open(
    [
      { id: "alex", name: "Alex", passwordHash: pins.alex ?? null },
      { id: "kim", name: "Kim", passwordHash: pins.kim ?? null },
      { id: "lee", name: "Lee" },
      {
        id: "robin",
        name: "Robin",
        kid: { age: 7, curfewMinutes: null, parentPinHash: pins.parent ?? null },
      },
    ],
    "alex",
  );
const there = (id: string) => now.profiles.some((one) => one.id === id);
const says = (text: string) => document.body.textContent!.includes(text);
const GOES = "This also deletes their history, lists and sign-ins.";

for (const [id, name] of [
  ["lee", "Lee"],
  ["robin", "Robin"],
]) {
  test(`${name} goes only with the PIN another grown-up has`, async () => {
    const close = await start({ kim: KIM });
    try {
      await click(`Edit ${name}`);
      await click("Delete profile");
      if (button("Confirm")) await click("Confirm");
      assert.ok(there(id));
      assert.ok(says(`Delete ${name}?`));
      assert.ok(says(`${GOES} Enter Kim's PIN to go on.`));
      await fill(pinField(), "1111");
      assert.ok(there(id));
      await fill(pinField(), "1357");
      assert.ok(!there(id));
    } finally {
      await close();
    }
  });
}

test("a grown-up who opened their own profile with its PIN is asked too, and may change their mind", async () => {
  const close = await start({ alex: ALEX, kim: KIM });
  try {
    await click("Edit Lee");
    await fill(pinField(), "2468");
    if (!button("Delete profile")) await click("Edit Lee");
    await click("Delete profile");
    if (button("Confirm")) await click("Confirm");
    assert.ok(there("lee"));
    assert.ok(says(`${GOES} Enter a grown-up's PIN to go on.`), "either one's will do");
    await click("Back");
    assert.ok(button("Save changes"));
    await click("Delete profile");
    await fill(pinField(), "2468");
    assert.ok(!there("lee"));
  } finally {
    await close();
  }
});

test("while no grown-up has a PIN nothing changes", async () => {
  const close = await start({ parent: KIM });
  try {
    await click("Edit Lee");
    await click("Delete profile");
    assert.ok(says("Delete this profile?"));
    await click("Confirm");
    assert.ok(!there("lee"));
    await click("Edit Robin");
    await click("Delete profile");
    await click("Confirm");
    assert.ok(says("Ask a grown-up to enter the parent PIN."));
    await fill(pinField(), "1357");
    assert.ok(!there("robin"));
  } finally {
    await close();
  }
});

test("a grown-up adds a child with a PIN without being asked for another one's", async () => {
  const close = await start({ kim: KIM });
  try {
    await click("Add profile");
    await click("Kids profile");
    await fill(
      document.querySelector<HTMLInputElement>('[data-profile-picker] input:not([type="file"])'),
      "Mika",
    );
    await fill(document.querySelector<HTMLInputElement>('[aria-label="Parent PIN"]'), "8642");
    await click("Create profile");
    assert.ok(now.profiles.find((one) => one.name === "Mika")?.kid?.parentPinHash);
  } finally {
    await close();
  }
});
