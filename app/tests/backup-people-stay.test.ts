import assert from "node:assert/strict";
import test from "node:test";
import "./_localstorage-stub.ts";
import "./_indexeddb-stub.ts";

const { applyBackup, buildBackup, buildPhoneBackup, parseBackup } =
  await import("../src/lib/backup.ts");

const A = "p_a1_b2";
const B = "p_c3_d4";
const N = "p_n9_n9";
type Person = Record<string, unknown> & { id: string };
const device = (...people: Person[]) => {
  localStorage.clear();
  const profiles = people.map((one, i) => ({
    name: `name of ${one.id}`,
    isPrimary: i === 0,
    shareStremioWith: null,
    passwordHash: null,
    hideContent: null,
    lockedTabs: null,
    kid: null,
    createdAt: i + 1,
    ...one,
  }));
  localStorage.setItem("harbor.profiles.v1", JSON.stringify({ activeId: people[0].id, profiles }));
};
const people = (): Person[] => JSON.parse(localStorage.getItem("harbor.profiles.v1")!).profiles;
const person = (id: string) => people().find((one) => one.id === id)!;
const ids = () => people().map((one) => one.id);
const restore = async (text: string) => {
  const file = parseBackup(text);
  assert.ok(file.ok);
  await applyBackup(file.backup);
};
const list = JSON.stringify([{ id: "tt1", type: "movie", name: "One", addedAt: 1 }]);
const KID = { age: 6, curfewMinutes: 30, parentPinHash: "parent" };

const FILES: Record<string, () => Promise<string>> = {
  phone: async () => JSON.stringify(await buildPhoneBackup()),
  full: async () => JSON.stringify(await buildBackup()),
  profiles: async () => JSON.stringify(await buildBackup(["profiles"])),
  old: async () => JSON.stringify({ ...(await buildBackup()), sections: undefined }),
};
for (const [name, saved] of Object.entries(FILES)) {
  test(`${name}: someone made after the backup stays in the list with everything of theirs`, async () => {
    device({ id: A }, { id: B });
    const text = await saved();
    device({ id: A }, { id: B }, { id: N, passwordHash: "pin", kid: KID });
    localStorage.setItem(`harbor.watchlist.v1.${N}`, list);
    const before = person(N);
    await restore(text);
    assert.deepEqual(ids(), [A, B, N]);
    assert.deepEqual(person(N), before);
    assert.match(localStorage.getItem(`harbor.watchlist.v1.${N}`)!, /tt1/);
  });

  test(`${name}: someone new with nothing yet stays too`, async () => {
    device({ id: A });
    const text = await saved();
    device({ id: A }, { id: N });
    await restore(text);
    assert.deepEqual(ids(), [A, N]);
  });

  test(`${name}: the empty first profile of a new device makes room, a used one doesn't`, async () => {
    device({ id: A }, { id: B });
    const text = await saved();
    device({ id: N });
    await restore(text);
    assert.deepEqual(ids(), [A, B]);
    device({ id: N });
    localStorage.setItem(`harbor.watchlist.v1.${N}`, list);
    await restore(text);
    assert.deepEqual(ids(), [A, B, N]);
    device({ id: N, passwordHash: "pin" });
    await restore(text);
    assert.deepEqual(ids(), [A, B, N]);
  });

  test(`${name}: a PIN and child settings from here stay as strict as they are`, async () => {
    device(
      { id: A, passwordHash: "old" },
      { id: B, name: "Old name", hideContent: { anime: true, sports: false, adult: false } },
    );
    const text = await saved();
    device(
      { id: A, passwordHash: "new" },
      {
        id: B,
        passwordHash: "own",
        kid: KID,
        hideContent: { anime: false, sports: false, adult: true },
        lockedTabs: { movies: true, shows: false },
      },
    );
    await restore(text);
    assert.equal(person(A).passwordHash, "new");
    assert.equal(person(B).name, "Old name");
    assert.equal(person(B).passwordHash, "own");
    assert.deepEqual(person(B).kid, KID);
    assert.deepEqual(person(B).hideContent, { anime: false, sports: false, adult: true });
    assert.deepEqual(person(B).lockedTabs, { movies: true, shows: false });
  });
}

test("a grown-up gets the pages the file closed, and keeps the ones closed here", async () => {
  device({ id: A }, { id: B, lockedTabs: { movies: true, shows: false } });
  const text = await FILES.full();
  device({ id: A }, { id: B, lockedTabs: { movies: false, anime: true } });
  await restore(text);
  assert.deepEqual(person(B).lockedTabs, { movies: true, shows: false, anime: true });
});

test("child settings of a Nuvio profile here stay, and come back where there are none", async () => {
  const [kid, tabs] = ["harbor.nuvio.kid.2", "harbor.nuvio.locked-tabs.2"];
  device({ id: A });
  localStorage.setItem(kid, '{"age":12}');
  localStorage.setItem(tabs, '{"movies":false}');
  const text = await FILES.full();
  localStorage.setItem(kid, '{"age":5}');
  localStorage.setItem(tabs, '{"movies":true}');
  await restore(text);
  assert.deepEqual(
    [kid, tabs].map((key) => localStorage.getItem(key)),
    ['{"age":5}', '{"movies":true}'],
  );
  device({ id: A });
  await restore(text);
  assert.deepEqual(
    [kid, tabs].map((key) => localStorage.getItem(key)),
    ['{"age":12}', '{"movies":false}'],
  );
});

test("a restore gives a child no watched time back, also from a file that has it", async () => {
  const spent = (seconds: number) =>
    JSON.stringify({ date: "2026-12-22", seconds, unlocked: false, extra: 0 });
  device({ id: A }, { id: B, kid: KID });
  localStorage.setItem(`harbor.curfew.${B}`, spent(60));
  const file = await buildBackup();
  assert.ok(!Object.keys(file.data).some((key) => key.startsWith("harbor.curfew.")));
  const older = { ...file, data: { ...file.data, [`harbor.curfew.${B}`]: spent(60) } };
  for (const one of [file, older]) {
    localStorage.setItem(`harbor.curfew.${B}`, spent(3600));
    await restore(JSON.stringify(one));
    assert.equal(localStorage.getItem(`harbor.curfew.${B}`), spent(3600));
  }
});
