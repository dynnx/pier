// BUG 547, 516: what the profile editor and the list say about a child's limits from another device.
import assert from "node:assert/strict";
import test from "node:test";
import {
  act,
  again,
  button,
  click,
  fill,
  now,
  pinField,
  start,
} from "./helpers/profile-editor.tsx";

const { applyRoster, readLocalRoster } = await import("../src/lib/profile-sync/roster-store.ts");
const { hashProfilePassword } = await import("../src/lib/profile-password.ts");
const { holdLimits } = await import("../src/lib/kid-changed.ts");
const [PARENT, ALEX] = await Promise.all(["8642", "2468"].map(hashProfilePassword));

const CHANGED = "Changed on another device. Enter the parent PIN to use it here.";
const TIP = "Set a parent PIN on this device to keep the limits on.";
const GROWN_UP = "Changed on another device. Enter a grown-up's PIN to use it here.";
const says = (text: string) => document.body.textContent!.includes(text);
const robin = () => now.profiles.find((one) => one.id === "robin")!;
const kid = { age: 7, curfewMinutes: 60, parentPinHash: PARENT };
const roster = (replaceWith: ReturnType<typeof readLocalRoster>) =>
  act(async () => void applyRoster({ replaceWith, dropLocalIds: [], syncIdByLocalId: {} }));

for (const [open, there] of [
  ["alex", null],
  ["alex", { age: 12 }],
  ["robin", { age: 12 }],
] as const)
  test(`${open} is open: ${there ? "an older age" : '"no longer a child"'} counts here after the parent PIN`, async () => {
    const people = [
      { id: "alex", name: "Alex" },
      { id: "robin", name: "Robin", kid },
    ];
    let close = await start(people, open, { profilePromptInterval: "never" });
    try {
      await act(async () => now.openPicker({ kind: "edit", profileId: "robin" }));
      assert.ok(!says(CHANGED));
      const held = holdLimits(kid, there);
      await roster(
        readLocalRoster().map((one) => (one.id === "robin" ? { ...one, kid: held } : one)),
      );
      await close();
      close = await again();
      await act(async () => now.openPicker({ kind: "edit", profileId: "robin" }));
      await click(CHANGED);
      assert.ok(says("Ask a grown-up to enter the parent PIN."));
      await fill(pinField(), "1111");
      assert.deepEqual(robin().kid, held);
      await fill(pinField(), "8642");
      assert.deepEqual(robin().kid, there && { ...kid, ...there });
      assert.ok(!says(CHANGED));
      if (button("Save changes")) await click("Save changes");
      assert.deepEqual(robin().kid, there && { ...kid, ...there }, "saving puts nothing back");
    } finally {
      await close();
    }
  });

for (const pin of [null, ALEX])
  test(`a child arrives where ${pin ? "a grown-up has a PIN: nothing is said" : "nobody has a PIN: said once"}`, async () => {
    let close = await start([{ id: "alex", name: "Alex", passwordHash: pin }], "alex", {
      profilePromptInterval: "never",
    });
    try {
      assert.ok(!says(TIP));
      const [alex] = readLocalRoster();
      const child = { ...kid, parentPinHash: null };
      await roster([
        alex,
        { ...alex, id: "robin", name: "Robin", isPrimary: false, passwordHash: null, kid: child },
      ]);
      await close();
      close = await again();
      assert.equal(says(TIP), !pin);
      await close();
      close = await again();
      assert.ok(!says(TIP));
    } finally {
      await close();
    }
  });

test("without a parent PIN a grown-up's PIN is what the line asks for, and what counts", async () => {
  const own = { ...kid, parentPinHash: null };
  const held = holdLimits(own, null);
  const close = await start(
    [
      { id: "alex", name: "Alex", passwordHash: ALEX },
      { id: "robin", name: "Robin", kid: held },
    ],
    "alex",
    { profilePromptInterval: "never" },
  );
  try {
    await act(async () => void now.selectProfile("alex", { unlocked: true }));
    await act(async () => now.openPicker({ kind: "edit", profileId: "robin" }));
    assert.ok(!says(CHANGED));
    await click(GROWN_UP);
    assert.deepEqual(robin().kid, held, "asked also while a grown-up is here");
    await fill(pinField(), "2468");
    assert.equal(robin().kid, null);
  } finally {
    await close();
  }
});

test("with every PIN gone the line asks for none, and one press lets it in (BUG 576)", async () => {
  const held = holdLimits({ ...kid, parentPinHash: null }, { age: 12 });
  const close = await start(
    [
      { id: "alex", name: "Alex" },
      { id: "robin", name: "Robin", kid: held },
    ],
    "alex",
    { profilePromptInterval: "never" },
  );
  try {
    await act(async () => now.openPicker({ kind: "edit", profileId: "robin" }));
    assert.ok(!says(CHANGED) && !says(GROWN_UP));
    await click("Changed on another device. Use it here.");
    assert.equal(robin().kid?.age, 12);
  } finally {
    await close();
  }
});

for (const pin of [null, ALEX])
  test(`a child's profile is made here where ${pin ? "a grown-up has a PIN: nothing is said" : "nobody has a PIN: said once, and not to the child"}`, async () => {
    let close = await start([{ id: "alex", name: "Alex", passwordHash: pin }], "alex", {
      profilePromptInterval: "never",
    });
    try {
      await act(async () => void now.selectProfile("alex", { unlocked: true }));
      await act(async () => now.openPicker({ kind: "create" }));
      await fill(document.querySelector("[data-profile-picker] input[maxlength]"), "Robin");
      await click("Kids profile");
      await click("Create profile");
      const made = now.profiles.find((one) => one.name === "Robin")!;
      assert.ok(made.kid && !made.kid.parentPinHash, "the PIN can be skipped");
      await act(async () => void now.selectProfile(made.id, { unlocked: true }));
      await act(async () => now.openPicker());
      assert.ok(!says(TIP), "the child is here");
      await act(async () => void now.selectProfile("alex", { unlocked: true }));
      await close();
      close = await again();
      assert.equal(says(TIP), !pin);
      await close();
      close = await again();
      assert.ok(!says(TIP));
    } finally {
      await close();
    }
  });
