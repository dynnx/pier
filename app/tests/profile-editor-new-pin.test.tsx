// BUG 708: after a restore a second grown-up's PIN is still to be set, and nothing asks for the old one.
import assert from "node:assert/strict";
import test from "node:test";
import {
  act,
  asksFor,
  button,
  click,
  fill,
  now,
  pinField,
  start,
} from "./helpers/profile-editor.tsx";

const { hashProfilePassword } = await import("../src/lib/profile-password.ts");
const { PIN_NEEDED, pinIsNeeded } = await import("../src/lib/pin-needed.ts");
const text = () => document.body.textContent!;
const kim = () => now.profiles.find((one) => one.id === "kim")!;
const patHash = await hashProfilePassword("1111");
const people = (pat: string | null, lockedTabs: object | null = null) => [
  { id: "alex", name: "Alex" },
  { id: "pat", name: "Pat", passwordHash: pat },
  { id: "kim", name: "Kim", passwordHash: PIN_NEEDED, lockedTabs },
  { id: "sam", name: "Sam", kid: { age: 7, curfewMinutes: null, parentPinHash: null } },
];
const security = () => {
  const row = [...document.querySelectorAll("button")].find((one) =>
    one.textContent?.startsWith("Security"),
  );
  assert.ok(row, text());
  return row;
};
/** As the pencil in the settings does. The list of profiles asks for the new PIN before the page. */
const edit = () => act(async () => now.openPicker({ kind: "edit", profileId: "kim" }));
const openSecurity = () => act(async () => security().click());

test("the page says that a new PIN is needed, and sets it", async () => {
  const close = await start(people(null), "alex");
  try {
    await edit();
    assert.match(security().textContent!, /Needs a new PIN/);
    await openSecurity();
    assert.ok(text().includes("Needs a new PIN") && !text().includes("4-digit PIN is set."));
    assert.ok(!button("Change") && !button("Remove"));
    await click("Set a PIN");
    await fill(pinField(), "2468");
    await fill(pinField(), "2468");
    await act(() => new Promise((done) => setTimeout(done, 300)));
    assert.equal(kim().passwordHash, await hashProfilePassword("2468"));
    assert.ok(button("Change") && button("Remove") && !text().includes("Needs a new PIN"));
  } finally {
    await close();
  }
});

test("another grown-up's PIN comes first, also for the tabs", async () => {
  for (const way of ["Set a PIN", "Sidebar access"]) {
    const close = await start(people(patHash, { live: true }), "alex");
    try {
      await edit();
      await openSecurity();
      const there = [...document.querySelectorAll("button")].find((one) =>
        one.textContent?.startsWith(way),
      )!;
      await act(async () => there.click());
      assert.ok(asksFor("Pat"), `${way}: ${text()}`);
      assert.ok(pinIsNeeded(kim()));
    } finally {
      await close();
    }
  }
});

test("a child gets to no such page", async () => {
  for (const pat of [null, patHash]) {
    const close = await start(people(pat), "sam");
    try {
      await edit();
      assert.ok(!text().includes("Needs a new PIN") && !button("Set a PIN"), text());
      assert.ok(pinIsNeeded(kim()));
    } finally {
      await close();
    }
  }
});

test("a child gets to no page with a first PIN for a grown-up (BUG 714)", async () => {
  const close = await start(people(null), "sam");
  try {
    await act(async () => now.openPicker({ kind: "edit", profileId: "alex" }));
    assert.ok(!button("Set PIN") && !text().includes("Security"), text());
  } finally {
    await close();
  }
});
