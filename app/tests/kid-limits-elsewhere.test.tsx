import assert from "node:assert/strict";
import test from "node:test";
import { act, mount, now, twoPeople, wait } from "./helpers/two-people.tsx";

const { emptyRoster, readRoster, syncRoster } = await import("../src/lib/cloud/roster.ts");
const { applyRoster, readLocalRoster } = await import("../src/lib/profile-sync/roster-store.ts");
const { letKidChange } = await import("../src/lib/kid-changed.ts");
const { KEPT_PIN_KEY, keptPins } = await import("../src/lib/kept-pin.ts");
const { grownUpCheck } = await import("../src/lib/grown-up-pin.ts");
type Items = Parameters<typeof syncRoster>[2];

const sam = () => now.profiles.find((one) => one.name.startsWith("Sam"))!;
const entry = (file: Items, who = "Sam") =>
  Object.entries(file).find(([, item]) =>
    (item.v as { name?: string } | null)?.name?.startsWith(who),
  )!;

/** Pier's own profiles against one file, as the rounds of the sync do it. */
function rounds() {
  let book = emptyRoster();
  let at = 1_000;
  let ids = 0;
  let file: Items = {};
  return {
    async sync() {
      const round = syncRoster(book, readLocalRoster(), file, {
        now: (at += 1_000),
        activeId: now.activeId,
        newId: () => `n${++ids}`,
      });
      await act(async () => void (round.apply && applyRoster(round.apply)));
      book = readRoster(JSON.stringify(book));
      file = { ...file, ...round.news };
      return Object.keys(round.news).length;
    },
    /** Another device writes this into the child's place. */
    elsewhere(patch: object | null, who = "Sam") {
      const [key, item] = entry(file, who);
      const v = patch && { ...(item.v as object), ...patch };
      file = { ...file, [key]: { at: (at += 1_000), v } };
    },
    /** Signed out here; the account keeps its file. */
    forget: () => void (book = emptyRoster()),
    said: () => entry(file)[1].v as { name: string; kid: { age: number } | null },
  };
}

const PIN = { age: 7, curfewMinutes: 60, parentPinHash: "a parent PIN" };
for (const whose of ["the child has a parent PIN", "only a grown-up has a PIN"] as const)
  test(`${whose}: looser limits wait, survive a restart, and are let in or replaced here`, async () => {
    twoPeople("Pier");
    let close = await mount(null);
    try {
      const own = whose === "the child has a parent PIN";
      const kid = { ...PIN, parentPinHash: own ? PIN.parentPinHash : null };
      await act(async () => {
        now.updateProfile("sam", { kid });
        if (!own) now.updateProfile("alex", { passwordHash: "a PIN" });
      });
      const home = rounds();
      await home.sync();
      home.elsewhere({ kid: null });
      await home.sync();
      assert.deepEqual(sam().kid, { ...kid, changed: { kid: null } });
      assert.equal(await home.sync(), 0, "what is kept here is no news");

      await act(async () => now.updateProfile("sam", { name: "Sam B", kid }));
      await close();
      close = await mount(null);
      await wait();
      assert.ok(sam().kid?.changed, "another name decides nothing");
      await home.sync();
      assert.equal(home.said().name, "Sam B");
      assert.equal(home.said().kid, null);

      home.elsewhere({ kid: { age: 12 } });
      await home.sync();
      assert.equal(sam().kid?.age, 7);
      await act(async () => now.updateProfile("sam", { kid: letKidChange(sam().kid!) }));
      assert.deepEqual(sam().kid, { ...kid, age: 12 });
      assert.equal(await home.sync(), 0, "it came from there");

      home.elsewhere({ kid: { age: 15 } });
      await home.sync();
      await act(async () => now.updateProfile("sam", { kid: { ...kid, age: 9 } }));
      await home.sync();
      assert.equal(home.said().kid?.age, 9, "other limits chosen here go everywhere");
      home.elsewhere({ kid: { ...home.said().kid, age: 3 } });
      await home.sync();
      assert.equal(sam().kid?.age, 3);
      assert.equal(sam().kid?.changed, undefined);

      home.elsewhere({ kid: null });
      await home.sync();
      await act(async () => now.updateProfile("sam", { kid: letKidChange(sam().kid!) }));
      assert.equal(sam().kid, null);
      assert.equal(await home.sync(), 0);
    } finally {
      await close();
    }
  });

for (const [how, change] of [
  ["deletes that profile", null],
  ["makes that profile a child's", { age: 12 }],
] as const)
  for (const together of [false, true])
    test(`only a second grown-up has a PIN and another device ${how}${together ? " in the same round" : ""}: the limits wait for that PIN`, async () => {
      twoPeople("Pier");
      let close = await mount(null);
      try {
        const kid = { ...PIN, parentPinHash: null };
        await act(async () => {
          now.updateProfile("sam", { kid });
          const kim = now.createProfile({ name: "Kim", color: "#f9a8d4" });
          now.updateProfile(kim.id, { passwordHash: "Kim's PIN" });
        });
        const home = rounds();
        await home.sync();
        const kim = change ? { kid: change } : null;
        home.elsewhere(kim, "Kim");
        if (!together) {
          await home.sync();
          await home.sync();
          await close();
          close = await mount(null);
        }
        home.elsewhere({ kid: null });
        await home.sync();
        const there = now.profiles.find((one) => one.name === "Kim");
        assert.equal(change ? there?.kid?.age : there, change ? 12 : undefined);
        assert.deepEqual(sam().kid, { ...kid, changed: { kid: null } });
        assert.deepEqual(keptPins(), [{ name: "Kim", passwordHash: "Kim's PIN" }]);

        const asks = grownUpCheck(
          now.profiles,
          now.activeProfile,
          new Set(),
          undefined,
          keptPins(),
        );
        assert.deepEqual(asks.ask?.names, ["Kim"]);

        await act(async () => now.updateProfile("alex", { passwordHash: "a new PIN" }));
        assert.deepEqual(keptPins(), [], "a grown-up has a PIN again");
      } finally {
        await close();
      }
    });

test("the PIN of a grown-up who is gone counts with a full storage too, and is saved once there is room", async (t) => {
  twoPeople("Pier");
  const close = await mount(null);
  try {
    const kid = { ...PIN, parentPinHash: null };
    await act(async () => {
      now.updateProfile("sam", { kid });
      const kim = now.createProfile({ name: "Kim", color: "#f9a8d4" });
      now.updateProfile(kim.id, { passwordHash: "Kim's PIN" });
    });
    const home = rounds();
    await home.sync();
    const store = Object.getPrototypeOf(localStorage);
    const save = store.setItem;
    const full = t.mock.method(store, "setItem", function (this: Storage, ...of: string[]) {
      if (of[0] === KEPT_PIN_KEY) throw new Error("full");
      save.apply(this, of);
    });
    home.elsewhere(null, "Kim");
    await home.sync();
    home.elsewhere({ kid: null });
    await home.sync();
    assert.deepEqual(sam().kid, { ...kid, changed: { kid: null } });
    full.mock.restore();
    assert.equal(localStorage.getItem(KEPT_PIN_KEY), null);
    await act(async () => now.updateProfile("sam", { name: "Sam B" }));
    assert.ok(localStorage.getItem(KEPT_PIN_KEY)?.includes("Kim's PIN"));
    await act(async () => now.updateProfile("alex", { passwordHash: "a new PIN" }));
    assert.deepEqual(keptPins(), []);
  } finally {
    await close();
  }
});

test("a PIN that goes on this device is not kept", async () => {
  twoPeople("Pier");
  const close = await mount(null);
  try {
    await act(async () => now.updateProfile("alex", { passwordHash: "a PIN" }));
    await act(async () => now.updateProfile("alex", { passwordHash: null }));
    assert.deepEqual(keptPins(), []);
  } finally {
    await close();
  }
});

test("where nobody has a PIN everything arrives as before", async () => {
  twoPeople("Pier");
  const close = await mount(null);
  try {
    const home = rounds();
    await home.sync();
    home.elsewhere({ kid: { age: 12 } });
    await home.sync();
    assert.equal(sam().kid?.age, 12);
    home.elsewhere({ kid: null });
    await home.sync();
    assert.equal(sam().kid, null);
  } finally {
    await close();
  }
});

test("a change that waits is not taken along to another account", async () => {
  twoPeople("Pier");
  const close = await mount(null);
  try {
    await act(async () => now.updateProfile("sam", { kid: PIN }));
    const home = rounds();
    await home.sync();
    for (const known of [false, true]) {
      home.elsewhere({ kid: null });
      await home.sync();
      assert.ok(sam().kid?.changed);
      const other = rounds();
      if (known) {
        await act(async () => now.updateProfile("sam", { kid: { ...PIN, age: 9 } }));
        await other.sync();
        other.forget();
        await home.sync();
        home.elsewhere({ kid: null });
        await home.sync();
        assert.ok(sam().kid?.changed);
      }
      await other.sync();
      assert.equal(now.profiles.length, 2, "nobody is there twice");
      assert.equal(other.said().kid?.age, known ? 9 : 7);
      assert.deepEqual(sam().kid, { ...PIN, age: known ? 9 : 7 });
      assert.equal(await other.sync(), 0);
      await home.sync();
    }
  } finally {
    await close();
  }
});

for (const here of ["child", "grown-up"] as const)
  for (const waited of here === "child" ? [false, true] : [false])
    test(`a ${here} here and somebody of the same name who is none there stay two people${waited ? ", also when that change waits here" : ""} (BUG 603)`, async () => {
      twoPeople("Pier");
      const close = await mount(null);
      try {
        const child = here === "child";
        await act(async () => now.updateProfile("sam", { kid: child ? PIN : null }));
        const home = rounds();
        await home.sync();
        home.elsewhere({ kid: child ? null : { age: 7 } });
        if (waited) await home.sync();
        home.forget();
        await home.sync();
        await home.sync();
        const both = now.profiles.filter((one) => one.name === "Sam");
        assert.deepEqual(both.map((one) => !!one.kid).sort(), [false, true]);
        const own = both.find((one) => one.id === "sam")!;
        assert.equal(own.kid?.parentPinHash ?? null, child ? PIN.parentPinHash : null);
        assert.equal(await home.sync(), 0);
      } finally {
        await close();
      }
    });
