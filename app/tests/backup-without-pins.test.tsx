// BUG 71: a backup holds no PINs, and restoring one never makes anything less locked than before.
import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { test } from "node:test";
import { act, mount, now, twoPeople, wait } from "./helpers/two-people.tsx";
import "./_indexeddb-stub.ts";

// The editor can make moving pictures; that package only loads in Vite, and nothing here uses it.
registerHooks({
  resolve: (name, context, next) =>
    name === "gifenc"
      ? {
          url: "data:text/javascript,export const GIFEncoder=0,quantize=0,applyPalette=0",
          shortCircuit: true,
        }
      : next(name, context),
  load: (url, context, next) => {
    const file = next(url, context);
    if (!url.endsWith("/set-icon.tsx")) return file;
    return {
      ...file,
      source: String(file.source).replaceAll("import.meta.glob", "((..._) => ({}))"),
    };
  },
});

globalThis.ResizeObserver ??= class {
  observe() {}
  unobserve() {}
  disconnect() {}
};

const { applyBackup, buildBackup, parseBackup } = await import("../src/lib/backup.ts");
const { hashProfilePassword, rememberProfilePin } = await import("../src/lib/profile-password.ts");
const { PROFILES_KEY, SHARED_KEY } = await import("../src/lib/settings/profile-store.ts");
const { pinIsNeeded } = await import("../src/lib/pin-needed.ts");
const { nuvioKidKey } = await import("../src/lib/kid-lock.ts");
const { ProfilePickerModal } = await import("../src/components/profile-picker/picker-modal.tsx");
const { BpWhoIsWatching } = await import("../src/views/big-picture/bp-who-is-watching.tsx");

const ALEX = "2468";
const PARENT = "1357";
const alexHash = await hashProfilePassword(ALEX);
const parentHash = await hashProfilePassword(PARENT);

const restore = async (text: string) => {
  const read = parseBackup(text);
  assert.ok(read.ok);
  await applyBackup(read.backup);
};
const person = (id: string) => now.profiles.find((one) => one.id === id)!;

/** Alex has a PIN and Sam, a child, a parent PIN. Gives what the app keeps, and its backup. */
async function household(): Promise<{ file: string; roster: string }> {
  twoPeople("Pier");
  const close = await mount(null);
  await act(async () => {
    rememberProfilePin("alex", ALEX);
    now.updateProfile("alex", { passwordHash: alexHash });
    now.updateProfile("sam", { kid: { age: 7, curfewMinutes: 60, parentPinHash: parentHash } });
  });
  const file = JSON.stringify(await buildBackup());
  await close();
  return { file, roster: localStorage.getItem(PROFILES_KEY)! };
}
/** As a new Pier starts: one empty profile. */
function newDevice(): void {
  localStorage.clear();
  localStorage.setItem(SHARED_KEY, JSON.stringify({ accountProvider: "stremio" }));
  const plain = { avatar: null, color: "#7dd3fc", shareStremioWith: null, kid: null };
  const first = { ...plain, id: "first", name: "Guest", createdAt: 1, isPrimary: true };
  localStorage.setItem(
    PROFILES_KEY,
    JSON.stringify({ profiles: [{ ...first, passwordHash: null }], activeId: "first" }),
  );
}
async function type(pin: string): Promise<void> {
  for (const digit of pin) {
    await act(async () => {
      const key = [...document.querySelectorAll("button")].find((one) => one.textContent === digit);
      key!.click();
    });
    await wait();
  }
  await wait(60);
}
const press = async (label: string) => {
  const button = document.querySelector<HTMLElement>(`button[aria-label="${label}"]`);
  assert.ok(button, `no "${label}": ${document.body.textContent}`);
  await act(async () => button.click());
  await wait(900);
};

test("a new file has nobody's PIN, not even as a hash", async () => {
  const { file } = await household();
  localStorage.setItem(
    nuvioKidKey(2),
    JSON.stringify({ age: 7, curfewMinutes: null, parentPinHash: parentHash }),
  );
  localStorage.setItem("harbor.nuvio.pin_cache.someone.1", alexHash);
  for (const text of [file, JSON.stringify(await buildBackup())])
    for (const secret of [alexHash, parentHash]) assert.equal(text.includes(secret), false);
});

test("(a, d) who is on this device keeps the PIN, also one set after the file was made", async () => {
  const { file, roster } = await household();
  await restore(file);
  assert.deepEqual(JSON.parse(localStorage.getItem(PROFILES_KEY)!), JSON.parse(roster));

  twoPeople("Pier");
  let close = await mount(null);
  const before = JSON.stringify(await buildBackup());
  await act(async () => now.updateProfile("alex", { passwordHash: alexHash }));
  await close();
  await restore(before);
  close = await mount(null);
  assert.equal(person("alex").passwordHash, alexHash);
  await close();
});

test("(c) the PINs of an old file still count", async () => {
  const { file, roster } = await household();
  const old = JSON.parse(file);
  // Files had the list just as the app keeps it.
  old.data[PROFILES_KEY] = roster;
  newDevice();
  await restore(JSON.stringify(old));
  const close = await mount(null);
  assert.equal(person("alex").passwordHash, alexHash);
  assert.equal(person("sam").kid?.parentPinHash, parentHash);
  await close();
});

for (const [screen, page] of [
  ["the desktop", <ProfilePickerModal />],
  ["the big screen", <BpWhoIsWatching onClose={() => {}} />],
] as const)
  test(`(b) on a new device a new PIN is set before the profile opens, on ${screen}`, async () => {
    const { file } = await household();
    newDevice();
    await restore(file);
    const close = await mount(page);
    try {
      await wait(30);
      assert.equal(now.activeProfile, null, "somebody has to be chosen");
      assert.equal(now.pickerOpen, true);
      assert.equal(pinIsNeeded(person("alex")), true);
      assert.equal(person("sam").kid?.pinNeeded, true, "the child waits for a grown-up");
      for (const opts of [undefined, { unlocked: true }, { unlocked: true, parent: true }])
        await act(async () => assert.equal(now.selectProfile("alex", opts), false));
      await press("Switch to Alex");
      assert.match(document.body.textContent!, /Set a PIN for Alex/);
      await type("8642");
      assert.match(document.body.textContent!, /Confirm your PIN/);
      await type("8643");
      assert.match(document.body.textContent!, /didn't match/);
      assert.equal(now.activeProfile, null);
      await type("8642");
      await type("8642");
      await wait(900);
      assert.equal(now.activeProfile?.id, "alex");
      assert.equal(person("alex").passwordHash, await hashProfilePassword("8642"));
    } finally {
      await close();
    }
  });

for (const [screen, page] of [
  ["the desktop", <ProfilePickerModal />],
  ["the big screen", <BpWhoIsWatching onClose={() => {}} />],
] as const)
  test(`(b) where a grown-up has a PIN, that one is asked for first, on ${screen}`, async () => {
    const { file } = await household();
    newDevice();
    const held = JSON.parse(localStorage.getItem(PROFILES_KEY)!);
    held.profiles[0] = { ...held.profiles[0], name: "Kim", passwordHash: parentHash };
    localStorage.setItem(PROFILES_KEY, JSON.stringify(held));
    await restore(file);
    const close = await mount(page);
    try {
      await act(async () => now.openPicker());
      await press("Switch to Alex");
      assert.match(document.body.textContent!, /Enter Kim's PIN/);
      await type("0000");
      assert.match(document.body.textContent!, /Enter Kim's PIN/);
      await type(PARENT);
      assert.match(document.body.textContent!, /Set a PIN for Alex/);
      assert.equal(person("first").passwordHash, parentHash);
    } finally {
      await close();
    }
  });

test("a file made while a PIN is still needed says so again", async () => {
  const { file } = await household();
  newDevice();
  await restore(file);
  const close = await mount(null);
  const again = JSON.parse(JSON.stringify(await buildBackup()));
  await close();
  const alex = JSON.parse(again.data[PROFILES_KEY]).profiles.find(
    (one: { id: string }) => one.id === "alex",
  );
  assert.equal(alex.passwordHash, null);
  assert.equal(alex.pinNeeded, true);
});

test("an older Pier refuses a new backup, and this one opens both kinds (BUG 722)", async () => {
  const { file } = await household();
  const made = JSON.parse(file);
  // The only mark Pier 1.6.0 and older know; they look at nothing else before they restore.
  assert.notEqual(made.format, "harbor-backup");
  assert.ok(parseBackup(file).ok);
  assert.ok(parseBackup(JSON.stringify({ ...made, format: "harbor-backup" })).ok);
  assert.ok(!parseBackup(JSON.stringify({ ...made, format: "another-backup" })).ok);
});

test("the copy before an update goes back to an older Pier with every PIN (BUG 728)", async () => {
  const { file } = await household();
  const { buildCopyBeforeUpdate } = await import("../src/lib/backup.ts");
  const copy = await buildCopyBeforeUpdate();
  assert.equal(copy.format, "harbor-backup");
  const { profiles } = JSON.parse(copy.data[PROFILES_KEY]);
  assert.equal(profiles.find((one) => one.id === "alex").passwordHash, alexHash);
  assert.equal(profiles.find((one) => one.id === "sam").kid.parentPinHash, parentHash);
  // The file to take along has the new mark, and no PIN anywhere.
  assert.notEqual(JSON.parse(file).format, "harbor-backup");
  assert.ok(!file.includes(alexHash) && !file.includes(parentHash));
  localStorage.clear();
  await restore(JSON.stringify(copy));
  const close = await mount(null);
  assert.equal(person("alex").passwordHash, alexHash);
  await close();
});
