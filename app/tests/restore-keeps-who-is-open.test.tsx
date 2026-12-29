import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { test } from "node:test";
import { act, mount, now, open, twoPeople, wait } from "./helpers/two-people.tsx";
import "./_indexeddb-stub.ts";

registerHooks({
  load: (url, context, next) => {
    const file = next(url, context);
    if (!url.endsWith("/set-icon.tsx")) return file;
    return {
      ...file,
      source: String(file.source).replaceAll("import.meta.glob", "((..._) => ({}))"),
    };
  },
});

const { applyBackup, buildBackup, parseBackup } = await import("../src/lib/backup.ts");
const { BackupRow } = await import("../src/views/settings/backup-row.tsx");
const { PROFILES_KEY } = await import("../src/lib/settings/profile-store.ts");
const { nuvioKidKey } = await import("../src/lib/kid-lock.ts");
const { loadNuvioState, saveNuvioState } = await import("../src/lib/nuvio/nuvio-client.ts");

/** What a backup file says, as someone picks it. */
const file = async () => JSON.stringify(await buildBackup());
const restore = async (text: string) => {
  const read = parseBackup(text);
  assert.ok(read.ok);
  await applyBackup(read.backup);
};
const kid = { age: 7, curfewMinutes: null, parentPinHash: "a parent PIN" };

for (const kept of ["Pier", "Nuvio"] as const)
  for (const profilePromptInterval of ["never", "launch"] as const)
    test(`${kept}, asks ${profilePromptInterval}: a grown-up's backup leaves the child's profile open`, async () => {
      twoPeople(kept, { profilePromptInterval });
      let close = await mount(null);
      if (kept === "Pier") await act(async () => now.updateProfile("sam", { kid }));
      else localStorage.setItem(nuvioKidKey(2), JSON.stringify(kid));
      const backup = await file();
      await open("Sam");
      await close();
      await restore(backup);
      close = await mount(null);
      try {
        await wait(30);
        assert.equal(now.activeProfile?.name, "Sam");
        const alex = now.profiles.find((one) => one.name === "Alex")!.id;
        await act(async () => void now.selectProfile(alex));
        assert.equal(now.activeProfile?.name, "Sam", "the parent PIN still holds");
      } finally {
        await close();
      }
    });

test("Pier: when the open profile is gone, someone has to be chosen", async () => {
  twoPeople("Pier");
  let close = await mount(null);
  const backup = await file();
  await close();
  const held = JSON.parse(localStorage.getItem(PROFILES_KEY)!);
  localStorage.setItem(PROFILES_KEY, JSON.stringify({ ...held, activeId: "gone" }));
  await restore(backup);
  close = await mount(null);
  try {
    assert.equal(now.activeProfile, null);
    assert.equal(now.pickerOpen, true);
    await act(async () => now.closePicker());
    assert.equal(now.pickerOpen, true, "nobody goes on as nobody");
    await act(async () => void now.selectProfile("sam"));
    assert.equal(now.activeProfile?.name, "Sam");
    assert.equal(now.pickerOpen, false);
  } finally {
    await close();
  }
});

test("Nuvio: the backup of another account asks who is watching", async () => {
  twoPeople("Nuvio");
  const as = (id: string) =>
    saveNuvioState({
      ...loadNuvioState(),
      session: { user: { id } } as ReturnType<typeof loadNuvioState>["session"],
    });
  as("one");
  let close = await mount(null);
  const backup = await file();
  // With a child open the account doesn't change at all.
  await open("Sam");
  await close();
  as("two");
  await restore(backup);
  assert.equal(loadNuvioState().session?.user?.id, "two");
  assert.equal(loadNuvioState().activeProfileIndex, 2);
  close = await mount(null);
  await open("Alex");
  await close();
  await restore(backup);
  assert.equal(loadNuvioState().session?.user?.id, "one");
  close = await mount(null);
  try {
    assert.equal(now.pickerOpen, true);
    await act(async () => now.closePicker());
    assert.equal(now.pickerOpen, true);
    await open("Alex");
    assert.equal(now.pickerOpen, false);
  } finally {
    await close();
  }
});

test("a new device asks for the PIN of the profile it opens", async () => {
  twoPeople("Pier");
  let close = await mount(null);
  await act(async () => now.updateProfile("alex", { passwordHash: "a PIN" }));
  const backup = await file();
  await close();
  localStorage.clear();
  close = await mount(null);
  await close();
  await restore(backup);
  close = await mount(null);
  try {
    assert.equal(now.activeProfile, null);
    assert.equal(now.pickerOpen, true);
  } finally {
    await close();
  }
});

test("a new device opens as the backup says", async () => {
  twoPeople("Pier");
  let close = await mount(null);
  await open("Sam");
  const backup = await file();
  await close();
  localStorage.clear();
  close = await mount(null);
  assert.equal(now.profiles.length, 1);
  await close();
  await restore(backup);
  close = await mount(null);
  try {
    assert.deepEqual(now.profiles.map((one) => one.name).sort(), ["Alex", "Sam"]);
    assert.equal(now.activeProfile?.name, "Sam");
  } finally {
    await close();
  }
});

for (const kept of ["Pier", "Nuvio"] as const)
  test(`${kept}: a child has no Restore`, async () => {
    twoPeople(kept);
    const close = await mount(<BackupRow />);
    try {
      const shown = () => document.body.textContent!.includes("Restore from a backup");
      assert.ok(shown());
      await open("Sam");
      assert.ok(!shown());
      await open("Alex");
      assert.ok(shown());
    } finally {
      await close();
    }
  });
