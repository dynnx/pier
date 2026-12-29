import assert from "node:assert/strict";
import test from "node:test";
import {
  act,
  asksFor,
  again,
  button,
  click,
  fill,
  now,
  parentPin,
  pinField,
  start as open,
} from "./helpers/profile-editor.tsx";

const { hashProfilePassword } = await import("../src/lib/profile-password.ts");
const { pinWait } = await import("../src/lib/pin-tries.ts");

const [ALEX, KIM, PARENT, NEW] = await Promise.all(
  ["2468", "1357", "8642", "9753"].map(hashProfilePassword),
);

type Pins = { alex?: string; kim?: string; lee?: string; parent?: string; kid?: object };

/** Alex (the main profile) and Kim are grown-ups, Robin is a child. */
const start = (activeId: string, pins: Pins = {}) =>
  open(
    [
      { id: "alex", name: "Alex", passwordHash: pins.alex ?? null },
      { id: "kim", name: "Kim", passwordHash: pins.kim ?? null },
      ...(pins.lee ? [{ id: "lee", name: "Lee", passwordHash: pins.lee }] : []),
      {
        id: "robin",
        name: "Robin",
        kid: { age: 7, curfewMinutes: 60, parentPinHash: pins.parent ?? null, ...pins.kid },
      },
    ],
    activeId,
  );
const one = (id: string) => now.profiles.find((who) => who.id === id);
const robin = () => one("robin");
const says = (text: string) => document.body.textContent!.includes(text);
const asksGrownUp = () => says("Only a grown-up can do this. Enter ");
/** As if enough time went by after wrong PINs. */
const clearPinTries = () => localStorage.removeItem("harbor.pin.tries.v1");
const ADVICE = "Give your own profile a PIN too";

test("while no grown-up has a PIN, a grown-up's profile sets a kid's, and is told to take one", async () => {
  const close = await start("alex");
  try {
    await click("Edit Robin");
    assert.equal(says(ADVICE), false);
    await fill(parentPin(), "8642");
    assert.ok(says(ADVICE));
    await click("Save changes");
    assert.equal(robin()?.kid?.parentPinHash, PARENT);
  } finally {
    await close();
  }
});

test("a profile without a PIN proves nothing once another grown-up has one", async () => {
  const close = await start("alex", { kim: KIM });
  try {
    await click("Edit Robin");
    await fill(parentPin(), "8642");
    assert.equal(says(ADVICE), false, "a grown-up here has a PIN");
    await click("Save changes");
    assert.ok(asksFor("Kim"));
    assert.ok(asksGrownUp());
    assert.equal(robin()?.kid?.parentPinHash, null);
    await fill(pinField(), "1111");
    assert.equal(robin()?.kid?.parentPinHash, null);
    assert.ok(asksGrownUp());
    await fill(pinField(), "1357");
    assert.equal(robin()?.kid?.parentPinHash, PARENT);
  } finally {
    await close();
  }
});

test("a kid's own PIN is not enough to change it, end the limits or delete the profile", async () => {
  const close = await start("alex", { kim: KIM, parent: PARENT });
  try {
    await click("Edit Robin");
    await fill(parentPin(), "9753");
    await click("Save changes");
    await fill(pinField(), "8642");
    assert.equal(robin()?.kid?.parentPinHash, PARENT);
    await click("Back");
    await click("Cancel");
    await click("Edit Robin");
    await click("Kids profile");
    await click("Save changes");
    await fill(pinField(), "8642");
    assert.ok(robin()?.kid);
    await click("Back");
    await click("Delete profile");
    assert.ok(says("Enter Kim's PIN to go on."));
    await fill(pinField(), "8642");
    assert.ok(robin());
    clearPinTries();
    await fill(pinField(), "1357");
    assert.equal(robin(), undefined);
  } finally {
    await close();
  }
});

test("an open, unlocked grown-up's profile resets a forgotten kid's PIN without any other", async () => {
  const close = await start("alex", { alex: ALEX, kim: KIM, parent: PARENT });
  try {
    await click("Edit Robin");
    await fill(pinField(), "2468");
    await fill(parentPin(), "9753");
    await click("Save changes");
    assert.equal(robin()?.kid?.parentPinHash, NEW);
  } finally {
    await close();
  }
});

test("a first PIN on a grown-up's profile needs the one another grown-up has", async () => {
  let close = await start("alex", { kim: KIM });
  const setPin = async () => {
    await click("Edit Alex");
    await act(async () =>
      [...document.querySelectorAll("button")]
        .find((row) => row.textContent!.startsWith("Security"))!
        .click(),
    );
    await click("Set PIN");
  };
  try {
    await setPin();
    assert.ok(asksFor("Kim"));
    await fill(pinField(), "2468");
    await fill(pinField(), "2468");
    assert.equal(one("alex")?.passwordHash, null);
    clearPinTries();
    await fill(pinField(), "1357");
    assert.equal(asksGrownUp(), false);
    await fill(pinField(), "2468");
    await fill(pinField(), "2468");
    assert.equal(one("alex")?.passwordHash, ALEX);
  } finally {
    await close();
  }
  close = await start("alex");
  try {
    await setPin();
    assert.equal(asksGrownUp(), false, "nobody has one, so it is free");
  } finally {
    await close();
  }
});

test("the PIN of any grown-up will do, and a wrong one counts for each", async () => {
  const close = await start("alex", { kim: KIM, lee: NEW, parent: PARENT });
  try {
    await click("Edit Robin");
    await click("Kids profile");
    await click("Save changes");
    assert.ok(says("Enter Kim or Lee's PIN."));
    for (let i = 0; i < 5; i += 1) await fill(pinField(), "0000");
    assert.ok(pinWait(KIM) > 0 && pinWait(NEW) > 0);
    assert.ok(robin()?.kid);
    await fill(pinField(), "1357");
    assert.ok(robin()?.kid, "even the right one waits");
  } finally {
    await close();
  }
});

test("from the kid's own profile nothing of it is changed", async () => {
  const close = await start("robin", { parent: PARENT });
  try {
    await act(async () => now.setPickerView({ kind: "edit", profileId: "robin" }));
    assert.ok(says("Only a grown-up can change this. Open the profile “Alex” and edit “Robin”"));
    assert.equal(parentPin(), null);
    assert.equal(says("Daily watch time"), false);
    assert.equal(button("Delete profile"), undefined);
    assert.equal(button("Kids profile"), undefined);
    await click("Save changes");
    const { age, curfewMinutes, parentPinHash } = robin()!.kid!;
    assert.deepEqual([age, curfewMinutes, parentPinHash], [7, 60, PARENT]);
  } finally {
    await close();
  }
});

test("the whole way: a waiting profile, a restart in the middle, and a grown-up who sets it", async () => {
  let close = await start("robin", { alex: ALEX, kid: { pinNeeded: true } });
  try {
    await act(async () => now.closePicker());
    assert.ok(says("Only a grown-up can set it: open the profile “Alex” and edit “Robin” there."));
    await close();
    close = await again();
    await act(async () => now.closePicker());
    await click("Choose a profile");
    assert.equal(now.pickerOpen, true);
    await act(async () => now.setPickerView({ kind: "unlock", profileId: "alex" }));
    await fill(pinField(), "2468");
    assert.equal(now.activeId, "alex");
    await act(async () => now.openPicker());
    await click("Edit Robin");
    await fill(parentPin(), "8642");
    await click("Save changes");
    assert.equal(robin()?.kid?.parentPinHash, PARENT);
    assert.ok(!robin()?.kid?.pinNeeded);
    await act(async () => void now.selectProfile("robin"));
    assert.equal(says("Only a grown-up can set it"), false);
  } finally {
    await close();
  }
});

for (const wait of ["pinWanted", "pinNeeded"] as const)
  test(`a grown-up's PIN typed before is asked again after a waiting profile was open (${wait})`, async () => {
    const close = await start("alex", { alex: ALEX, kid: { [wait]: true } });
    try {
      await act(async () => void now.selectProfile("alex", { unlocked: true }));
      await act(async () => void now.selectProfile("robin"));
      assert.equal(now.activeId, "robin");
      await act(async () => void now.selectProfile("alex"));
      assert.equal(now.activeId, "robin", "the child is not let through");
      await act(async () => now.openPicker());
      await act(async () => now.setPickerView({ kind: "unlock", profileId: "alex" }));
      await fill(pinField(), "2468");
      assert.equal(now.activeId, "alex", "the PIN opens the way");
    } finally {
      await close();
    }
  });
