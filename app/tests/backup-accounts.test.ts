import assert from "node:assert/strict";
import test from "node:test";
import "./_localstorage-stub.ts";
import type { LocalProfileLike } from "../src/lib/profile-sync/types.ts";
import type { NuvioAccountState } from "../src/lib/nuvio/nuvio-types.ts";
import type { SyncItems } from "../src/lib/tv-link/sync.ts";

const { applyBackup, backupSectionNote, buildBackup, buildPhoneBackup, parseBackup } =
  await import("../src/lib/backup.ts");
const { emptyRoster, syncRoster } = await import("../src/lib/cloud/roster.ts");
const { loadNuvioState, saveNuvioState } = await import("../src/lib/nuvio/nuvio-client.ts");
const { signInsIn } = await import("../src/lib/backup-sign-ins.ts");
const { PIN_NEEDED } = await import("../src/lib/pin-needed.ts");
const { stremioProfileId } = await import("../src/lib/active-profile-id.ts");

const A = "p_a1_b2";
const B = "p_c3_d4";
const E = "p_e5_f6";
type Person = { id: string; shareStremioWith?: string | null; isPrimary?: boolean };
const start = (activeId: string, ...profiles: Person[]) => {
  localStorage.clear();
  localStorage.setItem(
    "harbor.profiles.v1",
    JSON.stringify({
      activeId,
      profiles: profiles.map((one, i) => ({
        name: one.id,
        isPrimary: i === 0,
        shareStremioWith: null,
        ...one,
      })),
    }),
  );
};
const signIn = (id: string) => localStorage.setItem(`harbor.auth.${id}`, '{"authKey":"made up"}');
/** The app's own code writes it, so the name of the entry is the real one. */
const nuvioAccount = (user: string, profiles: object[]) =>
  saveNuvioState({
    session: { access_token: "made up", user: { id: user } },
    profiles,
    activeProfileIndex: 1,
    lastSyncedAt: null,
  } as unknown as NuvioAccountState);
const nuvioStateKey = (() => {
  localStorage.clear();
  nuvioAccount("sam", []);
  const key = localStorage.key(0)!;
  localStorage.clear();
  return key;
})();
const people = () =>
  (JSON.parse(localStorage.getItem("harbor.profiles.v1")!).profiles as Person[]).map((one) => [
    one.id,
    one.shareStremioWith ?? null,
  ]);
const restore = async (text: string) => {
  const file = parseBackup(text);
  assert.ok(file.ok);
  await applyBackup(file.backup);
};

/** The one for the phone, everything, only the profiles, and one from before there was a list. */
const FILES: Record<string, () => Promise<string>> = {
  phone: async () => JSON.stringify(await buildPhoneBackup()),
  full: async () => JSON.stringify(await buildBackup()),
  profiles: async () => JSON.stringify(await buildBackup(["profiles"])),
  old: async () => {
    const { data, ...file } = await buildBackup();
    // Until BUG 71 the PINs went along as the app keeps them.
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i)!;
      if (/^harbor\.(profiles\.v1$|nuvio\.(kid|pin_cache)\.)/.test(key))
        data[key] = localStorage.getItem(key)!;
    }
    return JSON.stringify({ ...file, data, sections: undefined });
  },
};

for (const [name, saved] of Object.entries(FILES)) {
  test(`${name}: a profile with its own Stremio account keeps it`, async () => {
    start(B, { id: A }, { id: B, shareStremioWith: A });
    signIn(A);
    const text = await saved();
    start(B, { id: A }, { id: B });
    signIn(A);
    signIn(B);
    await restore(text);
    assert.deepEqual(people(), [
      [A, null],
      [B, null],
    ]);
    assert.equal(stremioProfileId(), B);
  });

  test(`${name}: a profile that uses somebody's account still does`, async () => {
    start(B, { id: A }, { id: B });
    const text = await saved();
    start(B, { id: A }, { id: B, shareStremioWith: A });
    signIn(A);
    await restore(text);
    assert.equal(stremioProfileId(), A);
  });

  test(`${name}: profiles that the file doesn't know stay, with the account they use`, async () => {
    start(A, { id: A });
    const text = await saved();
    start(B, { id: E }, { id: B, shareStremioWith: E }, { id: "p_no_one" });
    signIn(E);
    await restore(text);
    assert.deepEqual(people(), [
      [A, null],
      [E, null],
      [B, E],
      ["p_no_one", null],
    ]);
  });

  test(`${name}: on a new device the profiles come back as they were`, async () => {
    start(B, { id: A }, { id: B, shareStremioWith: A });
    signIn(A);
    const text = await saved();
    start(E, { id: E });
    await restore(text);
    assert.deepEqual(people(), [
      [A, null],
      [B, A],
    ]);
  });
}

type Locked = Person & {
  passwordHash?: string | null;
  kid?: { age: number; curfewMinutes: number | null; parentPinHash: string | null } | null;
};
const child = (parentPinHash: string | null, age = 7) => ({
  age,
  curfewMinutes: null,
  parentPinHash,
});
const locks = () =>
  (JSON.parse(localStorage.getItem("harbor.profiles.v1")!).profiles as Locked[]).map((one) => [
    one.id,
    one.passwordHash ?? null,
    one.kid ? `${one.kid.age} ${one.kid.parentPinHash}` : null,
  ]);
const begin = (...profiles: Locked[]) => start(A, ...profiles);

for (const [name, saved] of Object.entries(FILES)) {
  test(`${name}: a file from before a PIN was set doesn't take the PIN off (BUG 95)`, async () => {
    // B was a child without a PIN, E no child yet, and A had no PIN of its own.
    begin({ id: A }, { id: B, kid: child(null, 9) }, { id: E, kid: null });
    const text = await saved();
    begin(
      { id: A, passwordHash: "made up a" },
      { id: B, kid: child("made up b") },
      { id: E, kid: child("made up e", 5) },
    );
    await restore(text);
    assert.deepEqual(locks(), [
      [A, "made up a", null],
      [B, null, "7 made up b"],
      [E, null, "5 made up e"],
    ]);
  });

  test(`${name}: only somebody who isn't here brings a PIN along (BUG 95, 147)`, async () => {
    begin(
      { id: A, passwordHash: "made up a" },
      { id: B, kid: child("made up b") },
      { id: E, passwordHash: "made up e" },
    );
    const text = await saved();
    // A newer file only says who had one, and that person sets a new one (BUG 71).
    const file =
      name === "old"
        ? [
            [A, "made up a", null],
            [B, null, "7 made up b"],
            [E, "made up e", null],
          ]
        : [
            [A, PIN_NEEDED, null],
            [B, null, "7 null"],
            [E, PIN_NEEDED, null],
          ];
    begin({ id: A, passwordHash: "other" }, { id: B, kid: child("other") });
    for (let i = 0; i < 2; i++) {
      await restore(text);
      assert.deepEqual(locks(), [[A, "other", null], [B, null, "7 other"], file[2]]);
    }
    // A child with this file would else be the one to set the first PIN.
    begin({ id: A }, { id: B, kid: child(null) });
    for (let i = 0; i < 2; i++) {
      await restore(text);
      assert.deepEqual(locks(), [[A, null, null], [B, null, "7 null"], file[2]]);
    }
    localStorage.clear();
    await restore(text);
    assert.deepEqual(locks(), file);
  });

  test(`${name}: with only children in the file, the grown-up here stays the first one (BUG 147)`, async () => {
    begin({ id: B }, { id: E, kid: child(null) });
    const text = await saved();
    for (const others of [[], [{ id: "p_new", kid: child("made up", 4) }]]) {
      // B is a child here, and A an empty profile without a PIN.
      begin({ id: B, kid: child(null, 3) }, ...others, { id: A });
      const before = JSON.parse(localStorage.getItem("harbor.profiles.v1")!);
      for (const one of before.profiles) one.isPrimary = one.id === A;
      localStorage.setItem("harbor.profiles.v1", JSON.stringify(before));
      for (let i = 0; i < 2; i++) {
        await restore(text);
        const now = JSON.parse(localStorage.getItem("harbor.profiles.v1")!).profiles as Locked[];
        assert.deepEqual(
          now.filter((one) => one.isPrimary).map((one) => one.id),
          [A],
        );
        assert.deepEqual(
          now.filter((one) => one.kid).map((one) => one.id),
          [B, E, ...others.map((one) => one.id)],
        );
      }
    }
  });
}

const kidsOf = () =>
  (JSON.parse(localStorage.getItem("harbor.profiles.v1")!).profiles as KidPerson[]).map((one) => [
    one.id,
    one.kid?.age ?? null,
    one.kid?.curfewMinutes ?? null,
    one.lockedTabs ? Object.keys(one.lockedTabs).join() : null,
  ]);
type KidPerson = Locked & { lockedTabs?: Record<string, boolean> | null };

for (const [name, saved] of Object.entries(FILES)) {
  test(`${name}: a profile that is here stays a child, or none, with its limits (BUG 108)`, async () => {
    begin(
      { id: A },
      { id: B, kid: null, lockedTabs: { liveTv: true } } as KidPerson,
      { id: E, kid: child(null, 12), lockedTabs: { anime: true } } as KidPerson,
      { id: "p_new", kid: child(null, 5), lockedTabs: { movies: true } } as KidPerson,
    );
    const text = await saved();
    begin(
      { id: A },
      {
        id: B,
        kid: { ...child(null, 3), curfewMinutes: 45 },
        lockedTabs: { addons: true },
      } as KidPerson,
      { id: E, kid: null, lockedTabs: null } as KidPerson,
    );
    await restore(text);
    assert.deepEqual(kidsOf(), [
      [A, null, null, null],
      [B, 3, 45, "addons"],
      [E, null, null, null],
      ["p_new", 5, null, "movies"],
    ]);
  });

  test(`${name}: the sync has no kids setting to send afterwards (BUG 108)`, async () => {
    const round = (book: ReturnType<typeof emptyRoster>, items: SyncItems) =>
      syncRoster(
        book,
        JSON.parse(localStorage.getItem("harbor.profiles.v1")!).profiles as LocalProfileLike[],
        items,
        { now: 1_800_000_000_000 + ++rounds, activeId: A, newId: () => `made-up-${++rounds}` },
      );
    let rounds = 0;
    begin({ id: A }, { id: B, kid: null }, { id: E, kid: child(null, 12) });
    const text = await saved();
    begin({ id: A }, { id: B, kid: child(null, 3) }, { id: E, kid: null });
    const book = emptyRoster();
    const { news } = round(book, {});
    await restore(text);
    assert.deepEqual(round(book, news).news, {});
  });
}

test("a child stays one when the file knows it as the only grown-up (BUG 108)", async () => {
  begin({ id: B });
  const text = await FILES.profiles();
  begin({ id: A }, { id: B, kid: child("made up b") });
  // A restore that was cut off is done again from the start.
  for (let i = 0; i < 2; i++) {
    await restore(text);
    assert.deepEqual(locks(), [
      [B, null, "7 made up b"],
      [A, null, null],
    ]);
  }
});

for (const [name, saved] of Object.entries(FILES)) {
  test(`${name}: a child here doesn't get the PIN of the grown-up in the file (BUG 150)`, async () => {
    begin({ id: A }, { id: B, passwordHash: "made up grown-up" });
    const text = await saved();
    begin({ id: A }, { id: B, kid: child("made up parent") });
    for (let i = 0; i < 2; i++) {
      await restore(text);
      assert.deepEqual(locks(), [
        [A, null, null],
        [B, null, "7 made up parent"],
      ]);
    }
  });

  test(`${name}: restored twice, a Nuvio child the file doesn't know stays (BUG 150)`, async () => {
    const nuvio = (...slots: number[]) =>
      nuvioAccount(
        "sam",
        slots.map((slot) => ({ profile_index: slot, is_kids: slot === 4 })),
      );
    begin({ id: A });
    nuvio(1, 3);
    localStorage.setItem("harbor.nuvio.locked-tabs.3", "file");
    const text = await saved();
    begin({ id: A });
    nuvio(1, 3, 4);
    const kid = JSON.stringify(child("made up", 5));
    localStorage.setItem("harbor.nuvio.kid.4", kid);
    localStorage.setItem("harbor.nuvio.locked-tabs.4", "here");
    for (let i = 0; i < 3; i++) {
      await restore(text);
      assert.equal(localStorage.getItem("harbor.nuvio.kid.4"), kid);
      assert.equal(localStorage.getItem("harbor.nuvio.locked-tabs.4"), "here");
    }
  });
}

test("Nuvio's profiles keep their kids setting too (BUG 108)", async () => {
  const nuvio = (user: string, ...slots: number[]) =>
    nuvioAccount(
      user,
      slots.map((slot) => ({
        profile_index: slot,
        is_kids: !!localStorage.getItem(`harbor.nuvio.kid.${slot}`),
      })),
    );
  const set = (slot: number, kid: object, tabs: string) => {
    localStorage.setItem(`harbor.nuvio.kid.${slot}`, JSON.stringify(kid));
    localStorage.setItem(`harbor.nuvio.locked-tabs.${slot}`, tabs);
  };
  const seen = () => [
    ...[2, 3, 4].flatMap((slot) => [
      localStorage.getItem(`harbor.nuvio.kid.${slot}`),
      localStorage.getItem(`harbor.nuvio.locked-tabs.${slot}`),
    ]),
    loadNuvioState().profiles.map((one) => one.is_kids),
  ];
  const five = child("made up", 5);
  begin({ id: A });
  set(3, child(null, 9), "file");
  set(4, five, "file");
  nuvio("sam", 1, 2, 3, 4);
  const text = await FILES.old();

  begin({ id: A });
  set(2, five, "here");
  nuvio("sam", 1, 2, 3);
  await restore(text);
  const added = [JSON.stringify(five), "file"];
  assert.deepEqual(seen(), [
    ...[JSON.stringify(five), "here", null, null, ...added],
    [false, true, false, true],
  ]);

  begin({ id: A });
  set(2, five, "here");
  nuvio("somebody else", 1, 2, 3);
  await restore(text);
  assert.deepEqual(seen(), [
    // The child who was here belongs to the other account, and place 2 to a grown-up now.
    ...[null, null, JSON.stringify(child(null, 9)), "file", ...added],
    [false, false, true, true],
  ]);
});

test("Nuvio: whoever is here keeps their PIN, or none, from here (BUG 147)", async () => {
  const state = (...slots: number[]) =>
    nuvioAccount(
      "sam",
      slots.map((slot) => ({
        profile_index: slot,
        is_kids: !!localStorage.getItem(`harbor.nuvio.kid.${slot}`),
      })),
    );
  const pin = (slot: number) => `harbor.nuvio.pin_cache.sam.${slot}`;
  begin({ id: A });
  for (const slot of [1, 2, 4]) localStorage.setItem(pin(slot), `file ${slot}`);
  localStorage.setItem("harbor.nuvio.kid.3", JSON.stringify(child("file")));
  localStorage.setItem("harbor.nuvio.locked-tabs.2", '{"movies":true}');
  state(1, 2, 3, 4);
  const text = await FILES.old();
  begin({ id: A });
  localStorage.setItem(pin(1), "here 1");
  localStorage.setItem("harbor.nuvio.kid.3", JSON.stringify(child(null, 4)));
  localStorage.setItem("harbor.nuvio.locked-tabs.2", '{"anime":true}');
  state(1, 2, 3);
  for (let i = 0; i < 2; i++) {
    await restore(text);
    assert.deepEqual(
      [1, 2].map((slot) => localStorage.getItem(pin(slot))),
      ["here 1", null],
    );
    assert.equal(localStorage.getItem("harbor.nuvio.kid.3"), JSON.stringify(child(null, 4)));
    assert.deepEqual(JSON.parse(localStorage.getItem("harbor.nuvio.locked-tabs.2")!), {
      anime: true,
      movies: true,
    });
    // Slot 4 isn't here before the first restore only.
    if (i === 0) assert.equal(localStorage.getItem(pin(4)), "file 4");
  }
  assert.equal(localStorage.getItem(pin(4)), "file 4");
});

test("an old age for the whole device is not taken over a second time (BUG 108)", async () => {
  begin({ id: A }, { id: B, kid: child(null) });
  localStorage.setItem("harbor.kids.age", "3");
  const text = await FILES.old();
  localStorage.setItem("harbor.kids.age.adopted", "1");
  await restore(text);
  assert.equal(localStorage.getItem("harbor.kids.age.adopted"), "1");
});

test("the part with the profiles says that it holds no PINs (BUG 71)", () => {
  assert.equal(
    backupSectionNote("profiles"),
    "PINs aren't in this file. On a new device, set them again.",
  );
});

test("a child of another Nuvio account leaves nothing on the people of the file (BUG 167)", async () => {
  const kid = (slot: number) => localStorage.getItem(`harbor.nuvio.kid.${slot}`);
  const tabs = (slot: number) => localStorage.getItem(`harbor.nuvio.locked-tabs.${slot}`);
  const nuvio = (user: string, kids: number[]) => {
    begin({ id: A });
    const profiles = [1, 2, 3, 4].map((slot) => ({
      profile_index: slot,
      is_kids: kids.includes(slot),
    }));
    nuvioAccount(user, profiles);
    for (const slot of kids) {
      const setting = { age: 5, curfewMinutes: null, parentPinHash: `${user}'s` };
      localStorage.setItem(`harbor.nuvio.kid.${slot}`, JSON.stringify(setting));
      localStorage.setItem(`harbor.nuvio.locked-tabs.${slot}`, '{"liveTv":true}');
    }
  };
  nuvio("sam", [3, 4]);
  // Sam's fourth is a child, but nobody ever chose anything for that one.
  localStorage.removeItem("harbor.nuvio.kid.4");
  localStorage.removeItem("harbor.nuvio.locked-tabs.4");
  const text = await FILES.old();

  nuvio("kim", [2, 4]);
  for (const _ of [1, 2]) {
    await restore(text);
    assert.deepEqual([kid(2), tabs(2)], [null, null], "a grown-up of Sam's is not Kim's child");
    assert.match(kid(3)!, /sam's/);
    assert.equal(tabs(3), '{"liveTv":true}');
    assert.deepEqual(
      JSON.parse(kid(4)!),
      { age: 7, curfewMinutes: null, parentPinHash: null },
      "still a child, without the PIN of Kim's family",
    );
    assert.equal(tabs(4), null);
  }

  // A setting that is damaged in the file is as good as none.
  for (const broken of ["null", "{broken", ""]) {
    nuvio("sam", [3, 4]);
    localStorage.setItem("harbor.nuvio.kid.3", broken);
    const damaged = await FILES.old();
    nuvio("kim", [2, 4]);
    await restore(damaged);
    assert.equal(JSON.parse(kid(3)!)?.age, 7);
  }

  // A file without sign-ins doesn't bring Sam's account, so Kim's children stay as they are.
  nuvio("sam", [3]);
  const bare = JSON.stringify(await buildBackup(["profiles", "settings", "other"]));
  nuvio("kim", [2, 4]);
  await restore(bare);
  assert.match(localStorage.getItem(nuvioStateKey)!, /kim/);
  assert.match(kid(2)!, /kim's/);
  assert.match(kid(4)!, /kim's/);

  // The disk is full and the account in the file can't take the place of the one here.
  nuvio("kim", [2, 4]);
  const set = localStorage.setItem;
  localStorage.setItem = (key: string, value: string) => {
    if (key === nuvioStateKey) throw new DOMException("full", "QuotaExceededError");
    set.call(localStorage, key, value);
  };
  try {
    await restore(text);
  } finally {
    localStorage.setItem = set;
  }
  assert.match(localStorage.getItem(nuvioStateKey)!, /kim/);
  assert.match(kid(2)!, /kim's/);
  assert.match(kid(4)!, /kim's/);
  assert.equal(tabs(2), '{"liveTv":true}');

  // Or the setting of one of Sam's children can't be written, which would make a grown-up of it.
  for (const refused of [3, 4]) {
    nuvio("kim", [2, 4]);
    const here = () => [localStorage.getItem(nuvioStateKey), kid(2), kid(3), kid(4), tabs(2)];
    const was = here();
    localStorage.setItem = (key: string, value: string) => {
      if (key === `harbor.nuvio.kid.${refused}` && !value.includes("kim's"))
        throw new DOMException("full", "QuotaExceededError");
      set.call(localStorage, key, value);
    };
    let missing: string[] = [];
    try {
      const file = parseBackup(text);
      assert.ok(file.ok);
      missing = await applyBackup(file.backup);
    } finally {
      localStorage.setItem = set;
    }
    assert.deepEqual(here(), was, "Kim's account and children stay");
    assert.ok(missing.includes("lists") && missing.includes("signIns"), "and it is said");
  }
});

test("Nuvio's state under its old name counts only while the new one isn't there", async () => {
  const OLD = "harbor.nuvio.state";
  const kid = (slot: number) => localStorage.getItem(`harbor.nuvio.kid.${slot}`);
  const setKid = (slot: number, name: string) =>
    localStorage.setItem(`harbor.nuvio.kid.${slot}`, JSON.stringify(child(name, 5)));
  const list = (...kids: number[]) =>
    [1, 2, 3].map((slot) => ({ profile_index: slot, is_kids: kids.includes(slot) }));
  const old = (user: string, ...kids: number[]) => {
    nuvioAccount(user, list(...kids));
    localStorage.setItem(OLD, localStorage.getItem(nuvioStateKey)!);
    localStorage.removeItem(nuvioStateKey);
  };
  begin({ id: A });
  old("sam", 3);
  setKid(3, "sam");
  const text = await FILES.old();

  // Only the old one on both sides: it is written back under its own name.
  begin({ id: A });
  old("kim", 2);
  setKid(2, "kim");
  await restore(text);
  assert.equal(kid(2), null);
  assert.match(kid(3)!, /sam/);
  assert.match(localStorage.getItem(OLD)!, /"sam"/);
  assert.equal(localStorage.getItem(nuvioStateKey), null);

  // The new one is here, so its account stays the one of this device, and so do its children.
  begin({ id: A });
  nuvioAccount("kim", list(2));
  setKid(2, "kim");
  await restore(text);
  assert.equal(loadNuvioState().session?.user?.id, "kim");
  assert.match(kid(2)!, /kim/);
  assert.equal(kid(3), null, "a grown-up of Kim's isn't made a child");
});

test("the sign-in list knows the Nuvio account as the app stores it", async () => {
  begin({ id: A });
  nuvioAccount("sam", []);
  const held = { [nuvioStateKey]: localStorage.getItem(nuvioStateKey)! };
  assert.deepEqual(signInsIn(held), ["Nuvio"]);
  const bare = await buildBackup(["profiles", "settings", "other"]);
  assert.equal(JSON.stringify(bare).includes("made up"), false);
  assert.match(JSON.stringify(await buildBackup()), /made up/);
});

for (const [name, file] of Object.entries(FILES))
  test(`${name}: a restore neither ends a wait after wrong PINs here nor brings one along (BUG 551)`, async () => {
    const TRIES = "harbor.pin.tries.v1";
    start(A, { id: A });
    localStorage.setItem(TRIES, "file");
    const text = await file();
    assert.ok(!text.includes(TRIES));
    localStorage.setItem(TRIES, "here");
    await restore(text);
    assert.equal(localStorage.getItem(TRIES), "here");
  });

for (const [name, file] of Object.entries(FILES))
  test(`${name}: a yes to a device in this home stays on this device (BUG 542)`, async () => {
    const ALLOWED = "harbor.home-allowed.v1";
    start(A, { id: A });
    localStorage.setItem(ALLOWED, '["192.168.1.5:8080"]');
    const text = await file();
    assert.ok(!text.includes(ALLOWED));
    localStorage.setItem(ALLOWED, "[]");
    await restore(text);
    assert.equal(localStorage.getItem(ALLOWED), "[]");
  });
