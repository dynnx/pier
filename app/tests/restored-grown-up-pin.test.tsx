// BUG 714: after a restore a child must not be the one who sets a grown-up's new PIN.
import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { afterEach, test } from "node:test";
import { useState } from "react";
import { act, chosen, mount, now, open, twoPeople, wait } from "./helpers/two-people.tsx";
import "./_indexeddb-stub.ts";
import type { RestorePart } from "../src/lib/restore-missing.ts";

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
globalThis.FileReader = window.FileReader;

// jsdom has no pages to load, and says so when the app starts again.
let starts = 0;
const say = console.error;
console.error = (...what) =>
  /not implemented: navigation/i.test(String(what[0]?.message ?? what[0]))
    ? void starts++
    : say(...what);

const { applyBackup, buildBackup, parseBackup } = await import("../src/lib/backup.ts");
const { restoreBackup } = await import("../src/lib/backup-finish.ts");
const { hashProfilePassword, rememberProfilePin, rememberedProfilePin } =
  await import("../src/lib/profile-password.ts");
const { PROFILES_KEY, SHARED_KEY } = await import("../src/lib/settings/profile-store.ts");
const { setAskWhoInterval } = await import("../src/lib/settings/ask-who.ts");
const { writeSettingsFor } = await import("../src/lib/layout-sync/store.ts");
const { setGroupPrefs } = await import("../src/lib/iptv/group-order.ts");
const { addToWatchlist, readLocalEntries } = await import("../src/lib/watchlist.ts");
const { getSecret, setSecret } = await import("../src/lib/secret-store.ts");
const { releaseRoster } = await import("../src/lib/restored-roster.ts");
const { pinIsNeeded } = await import("../src/lib/pin-needed.ts");
const { useRestoredPins } = await import("../src/lib/use-restored-pins.ts");
const { ProfilePickerModal } = await import("../src/components/profile-picker/picker-modal.tsx");
const { BpWhoIsWatching } = await import("../src/views/big-picture/bp-who-is-watching.tsx");
const { BpBackupRestored } = await import("../src/views/big-picture/phone/bp-backup-restored.tsx");
const { BackupRow } = await import("../src/views/settings/backup-row.tsx");

const PIN = "2468";
const PICTURE = "https://pictures.test/old.png";
const ASK = /Ask a grown-up to set Alex's PIN\./;
const SET = /Set a PIN for Alex/;
const page = () => document.body.textContent ?? "";
const named = (name: string) => now.profiles.find((one) => one.name === name)!;

let shut: (() => Promise<void>) | null = null;
const show = async (what: Parameters<typeof mount>[0]) => {
  await shut?.();
  shut = await mount(what);
  await wait(30);
};
afterEach(async () => {
  await shut?.();
  shut = null;
  // The next test is another device, where no restore stands.
  releaseRoster();
});

/** The page is taken away right after the button was pressed. */
let goesAway = false;
const press = async (label: string) => {
  const all = [...document.querySelectorAll<HTMLElement>("button")];
  const found = all.find((one) => (one.getAttribute("aria-label") ?? one.textContent) === label);
  assert.ok(found, `no "${label}": ${page()}`);
  if (goesAway) {
    found.click();
    await shut!();
    shut = null;
  } else await act(async () => found.click());
  await wait(900);
};
const type = async (pin: string) => {
  for (const digit of pin) {
    const all = [...document.querySelectorAll("button")];
    const key = all.find((one) => one.textContent === digit);
    assert.ok(key, `no pad: ${page()}`);
    await act(async () => key.click());
    await wait();
  }
  await wait(60);
};

/** The backup of Alex, whose profile has a PIN, Sam, a child without a parent PIN, and `others`. */
async function backupWith(...others: { name: string; pin?: string }[]): Promise<string> {
  twoPeople("Pier");
  await show(null);
  await act(async () => {
    rememberProfilePin("alex", PIN);
    now.updateProfile("alex", { passwordHash: await hashProfilePassword(PIN) });
  });
  for (const { name, pin } of others)
    await act(async () => {
      const made = now.createProfile({ name, color: "#f9a8d4" });
      if (pin) now.updateProfile(made.id, { passwordHash: await hashProfilePassword(pin) });
    });
  const file = JSON.stringify(await buildBackup());
  await shut?.();
  shut = null;
  return file;
}
/** Alex with settings, a key and the groups of a playlist, all written by the app itself. */
let groupsAt: string | undefined;
async function backupWithSettings(withPin: boolean): Promise<string> {
  twoPeople("Pier");
  await show(null);
  await act(async () => {
    chosen.update({ showPlaylistsTab: true, rpdbKey: "from-the-file" });
    setGroupPrefs("made-up", { hidden: ["News"], pinned: [] });
    if (withPin) now.updateProfile("alex", { passwordHash: await hashProfilePassword(PIN) });
  });
  await wait(60);
  groupsAt = Object.keys(localStorage).find((key) =>
    localStorage.getItem(key)?.includes("made-up"),
  );
  assert.ok(groupsAt);
  const file = JSON.stringify(await buildBackup());
  await shut?.();
  shut = null;
  return file;
}
/** As a new Pier starts: one empty profile. */
function newDevice(): void {
  localStorage.clear();
  localStorage.setItem(
    SHARED_KEY,
    JSON.stringify({ accountProvider: "stremio", profilePromptInterval: "never" }),
  );
  const guest = { id: "first", name: "Guest", avatar: null, color: "#7dd3fc", createdAt: 1 };
  const plain = { shareStremioWith: null, kid: null, isPrimary: true, passwordHash: null };
  localStorage.setItem(
    PROFILES_KEY,
    JSON.stringify({ profiles: [{ ...guest, ...plain }], activeId: "first" }),
  );
}
const restore = async (text: string) => {
  const read = parseBackup(text);
  assert.ok(read.ok);
  await applyBackup(read.backup);
};

const SCREENS = [
  ["the computer", () => <ProfilePickerModal />],
  ["the TV", () => <BpWhoIsWatching onClose={() => {}} />],
] as const;

for (const [screen, list] of SCREENS) {
  test(`child's profile open, also after a restart: a grown-up is to be asked, on ${screen}`, async () => {
    const file = await backupWith({ name: "Kim" });
    newDevice();
    await restore(file);
    await show(null);
    await open("Sam");
    // The same device started again: the child's profile is still the open one.
    await show(list());
    assert.equal(now.activeProfile?.name, "Sam");
    await act(async () => now.openPicker());
    await press("Switch to Alex");
    assert.match(page(), ASK);
    assert.doesNotMatch(page(), SET);
    const digits = [...document.querySelectorAll("button")].filter((one) =>
      /^\d$/.test(one.textContent ?? ""),
    );
    assert.equal(digits.length, 0, "there is nothing to type on");
    await press("Back");
    assert.equal(pinIsNeeded(named("Alex")), true);

    // Kim's profile opens without a PIN, and from there it goes as before.
    await open("Kim");
    await show(list());
    await act(async () => now.openPicker());
    await press("Switch to Alex");
    assert.match(page(), SET);
    await type(PIN);
    await type(PIN);
    await wait(900);
    assert.equal(now.activeProfile?.name, "Alex");
  });

  test(`the only grown-up can still set a PIN with a child's profile open, on ${screen}`, async () => {
    const file = await backupWith();
    newDevice();
    await restore(file);
    // Nobody but these two: the empty profile of the new device is gone.
    await show(null);
    assert.deepEqual(now.profiles.map((one) => one.name).sort(), ["Alex", "Sam"]);
    await open("Sam");
    await show(list());
    await act(async () => now.openPicker());
    await press("Switch to Alex");
    assert.match(page(), SET);
    await type(PIN);
    await type(PIN);
    await wait(900);
    assert.equal(now.activeProfile?.name, "Alex");
  });

  test(`another grown-up who needs a new PIN too is no way in, on ${screen}`, async () => {
    const file = await backupWith({ name: "Kim", pin: "1111" });
    newDevice();
    await restore(file);
    await show(null);
    await open("Sam");
    await show(list());
    await act(async () => now.openPicker());
    await press("Switch to Alex");
    assert.match(page(), SET);
  });
}

/** The restore on the computer, with a file that somebody picks. */
async function onComputer(text: string): Promise<void> {
  await show(<BackupRow />);
  const input = document.querySelector<HTMLInputElement>('input[type="file"]')!;
  const file = new window.File([text], "pier.harbx");
  Object.defineProperty(input, "files", { value: [file], configurable: true });
  await act(async () => void input.dispatchEvent(new Event("change", { bubbles: true })));
  await wait(100);
  await press("Restore and reload");
}
function Tv({ text }: { text: string }) {
  const [left, setLeft] = useState<RestorePart[] | null>(null);
  const pins = useRestoredPins(() => window.location.reload());
  const go = async () => {
    const read = parseBackup(text);
    assert.ok(read.ok);
    const missing = await restoreBackup(read.backup);
    if (pins.begin() || missing.length > 0) setLeft(missing);
    else window.location.reload();
  };
  return left ? (
    <BpBackupRestored missing={left} pins={pins} />
  ) : (
    <button onClick={() => void go()}>go</button>
  );
}
async function onTv(text: string): Promise<void> {
  await show(<Tv text={text} />);
  await press("go");
}

for (const [screen, restoreHere] of [
  ["the computer", onComputer],
  ["the TV", onTv],
] as const) {
  test(`after a restore everybody who had a PIN gets a new one, on ${screen}`, async () => {
    const file = await backupWith({ name: "Kim", pin: "1111" });
    newDevice();
    starts = 0;
    await restoreHere(file);
    assert.match(page(), /Backup restored/);
    assert.equal(starts, 0);
    await press("Set Alex's PIN now");
    assert.match(page(), SET);
    await type(PIN);
    await type("1234");
    assert.match(page(), /didn't match/);
    await type(PIN);
    // The app still has the old list, and writes it down when anything in it changes.
    await act(async () => now.updateProfile("first", { name: "Guest 2" }));
    await type(PIN);
    // Whoever did that is a grown-up, so Alex's new PIN isn't asked for.
    await press("Set Kim's PIN now");
    assert.match(page(), /Set a PIN for Kim/);
    await press("Back");
    await press("Set Kim's PIN now");
    await type("1357");
    await type("1357");
    assert.equal(starts, 1, "with nobody left Pier starts again");
    await show(null);
    assert.equal(named("Alex").passwordHash, await hashProfilePassword(PIN));
    assert.equal(named("Kim").passwordHash, await hashProfilePassword("1357"));
    assert.equal(named("Guest 2"), undefined);
  });

  test(`"Later" is for one person, and the next one is asked, on ${screen}`, async () => {
    const file = await backupWith({ name: "Kim", pin: "1111" });
    newDevice();
    starts = 0;
    await restoreHere(file);
    assert.match(page(), /Backups don't include PINs\. .* can open Alex's profile\./);
    assert.doesNotMatch(page(), /Kim/);
    await press("Later");
    assert.equal(starts, 0);
    assert.match(page(), /can open Kim's profile\./);
    assert.doesNotMatch(page(), /Alex/);
    await press("Set Kim's PIN now");
    await type("1357");
    await type("1357");
    assert.equal(starts, 1, "Alex isn't asked again");
    await show(null);
    assert.equal(pinIsNeeded(named("Alex")), true);
    assert.equal(named("Kim").passwordHash, await hashProfilePassword("1357"));
  });

  test(`"Later" chosen: Pier starts again and asks when the profile is opened, on ${screen}`, async () => {
    const file = await backupWith();
    newDevice();
    starts = 0;
    await restoreHere(file);
    await act(async () => now.updateProfile("first", { name: "Guest 2" }));
    await press("Later");
    assert.equal(starts, 1);
    await show(null);
    assert.equal(pinIsNeeded(named("Alex")), true);
    assert.equal(now.profiles.length, 2);
  });

  test(`closed without "Later", the restored people are still there, on ${screen}`, async () => {
    const file = await backupWith();
    newDevice();
    await restoreHere(file);
    await act(async () => now.updateProfile("first", { name: "Guest 2" }));
    window.dispatchEvent(new window.Event("pagehide"));
    await show(null);
    assert.equal(pinIsNeeded(named("Alex")), true);
    assert.equal(now.profiles.length, 2);
    // From here on the app writes its list again.
    await act(async () => now.updateProfile("alex", { name: "Alex 2" }));
    await show(null);
    assert.ok(named("Alex 2"));
  });

  // BUG 733: the app still has the old settings too.
  for (const page of ["new PIN", "could not be put back"])
    test(`settings changed on the "${page}" page don't come over the restored ones, on ${screen}`, async () => {
      const file = await backupWithSettings(page === "new PIN");
      newDevice();
      const real = window.Storage.prototype.setItem;
      let full = page !== "new PIN";
      window.Storage.prototype.setItem = function (key, value) {
        if (full && key === groupsAt) throw new window.DOMException("full", "QuotaExceededError");
        real.call(this, key, value);
      };
      starts = 0;
      await restoreHere(file);
      full = false;
      assert.equal(starts, 0, "the page stands");
      await act(async () => chosen.update({ showPlaylistsTab: false, rpdbKey: "typed-now" }));
      await act(async () => setAskWhoInterval(chosen.update, "30m"));
      // The picture of the main profile goes into the settings by itself.
      await act(async () => now.updateProfile("first", { avatar: PICTURE }));
      const synced = writeSettingsFor("alex", { showPlaylistsTab: false });
      await wait(60);
      window.dispatchEvent(new window.Event("pagehide"));
      await show(null);
      assert.equal(chosen.settings.showPlaylistsTab, true);
      assert.equal(chosen.settings.rpdbKey, "from-the-file");
      assert.notEqual(chosen.settings.harborAvatar, PICTURE);
      assert.equal(chosen.settings.profilePromptInterval, "never");
      assert.equal(synced, false, "a sync has to bring it again");
      // From here on they are saved again.
      await act(async () => chosen.update({ showPlaylistsTab: false, rpdbKey: "later" }));
      await wait(60);
      await show(null);
      assert.equal(chosen.settings.showPlaylistsTab, false);
      assert.equal(chosen.settings.rpdbKey, "later");
      window.Storage.prototype.setItem = real;
    });

  // BUG 740: so do the lists, which the app keeps in memory.
  test(`lists changed on the page don't come over the restored ones, on ${screen}`, async () => {
    const file = await backupWithSettings(true);
    const list = localStorage.getItem(groupsAt!)!;
    newDevice();
    setGroupPrefs("made-up", { hidden: ["Sports"], pinned: [] });
    addToWatchlist({ id: "tt0000001", type: "movie", name: "Quiet Water" });
    const mine = JSON.stringify(readLocalEntries());
    assert.match(mine, /Quiet Water/);
    await restoreHere(file);
    const restoredText = JSON.stringify({ ...localStorage });
    const secrets = JSON.stringify(getSecret("harbor.trakt.session.v1.alex"));
    await act(async () => {
      setGroupPrefs("made-up", { hidden: ["Kids"], pinned: [] });
      addToWatchlist({ id: "tt0000002", type: "movie", name: "Harbor Lights" });
      setSecret("harbor.trakt.session.v1.alex", "old");
      localStorage.removeItem(groupsAt!);
    });
    await wait(60);
    window.dispatchEvent(new window.Event("pagehide"));
    assert.equal(JSON.stringify({ ...localStorage }), restoredText);
    assert.equal(JSON.stringify(getSecret("harbor.trakt.session.v1.alex")), secrets);
    assert.deepEqual(JSON.parse(localStorage.getItem(groupsAt!)!), JSON.parse(list));
    localStorage.setItem("elsewhere", "2");
    assert.equal(localStorage.getItem("elsewhere"), "2", "only what Pier keeps is stopped");

    // The new PIN is kept, and after the new start everything is again.
    await press("Set Alex's PIN now");
    await type(PIN);
    await type(PIN);
    await show(null);
    assert.equal(named("Alex").passwordHash, await hashProfilePassword(PIN));
    assert.equal(rememberedProfilePin("alex"), PIN);
    setGroupPrefs("made-up", { hidden: ["Kids"], pinned: [] });
    assert.match(localStorage.getItem(groupsAt!)!, /Kids/);
  });

  test(`a second file that fails leaves the first restore as it is, on ${screen}`, async () => {
    const file = await backupWithSettings(true);
    newDevice();
    await restoreHere(file);
    const read = parseBackup(file);
    assert.ok(read.ok);
    const damaged = { ...read.backup, data: { ...read.backup.data, [PROFILES_KEY]: "{" } };
    await assert.rejects(restoreBackup(damaged));
    await act(async () => {
      now.updateProfile("first", { name: "Guest 2" });
      setGroupPrefs("made-up", { hidden: ["Kids"], pinned: [] });
    });
    assert.doesNotMatch(localStorage.getItem(groupsAt!)!, /Kids/);
    await show(null);
    assert.equal(pinIsNeeded(named("Alex")), true);
  });

  test(`leaving the page any other way starts Pier again, on ${screen}`, async () => {
    const file = await backupWith();
    newDevice();
    await restoreHere(file);
    starts = 0;
    await shut!();
    shut = null;
    assert.equal(starts, 1);
    await show(null);
  });

  test(`the page goes away while the restore still runs: Pier starts again after it, on ${screen}`, async () => {
    const file = await backupWith();
    newDevice();
    starts = 0;
    goesAway = true;
    await restoreHere(file).finally(() => (goesAway = false));
    await wait(300);
    assert.equal(starts, 1);
    await show(null);
    assert.equal(pinIsNeeded(named("Alex")), true);
  });

  test(`a list that found no room before doesn't come after the restored one, on ${screen}`, async () => {
    const file = await backupWith();
    newDevice();
    await show(null);
    const real = window.Storage.prototype.setItem;
    window.Storage.prototype.setItem = function (key, value) {
      if (key === PROFILES_KEY) throw new window.DOMException("full", "QuotaExceededError");
      real.call(this, key, value);
    };
    await act(async () => now.updateProfile("first", { name: "Guest 2" }));
    window.Storage.prototype.setItem = real;
    await restoreHere(file);
    window.dispatchEvent(new window.Event("pagehide"));
    await show(null);
    assert.equal(pinIsNeeded(named("Alex")), true);
  });

  test(`a file in which no grown-up had a PIN starts Pier at once, on ${screen}`, async () => {
    twoPeople("Pier");
    await show(null);
    const file = JSON.stringify(await buildBackup());
    newDevice();
    starts = 0;
    await restoreHere(file);
    assert.equal(starts, 1);
    assert.doesNotMatch(page(), /PIN now/);
  });

  test(`a grown-up's PIN on this device comes before a new one, on ${screen}`, async () => {
    const file = await backupWith();
    newDevice();
    const held = JSON.parse(localStorage.getItem(PROFILES_KEY)!);
    held.profiles[0] = {
      ...held.profiles[0],
      name: "Pat",
      passwordHash: await hashProfilePassword("9876"),
    };
    localStorage.setItem(PROFILES_KEY, JSON.stringify(held));
    await restoreHere(file);
    await press("Set Alex's PIN now");
    assert.match(page(), /Enter Pat's PIN/);
    await type("9876");
    assert.match(page(), SET);
  });
}

test("no sync while the page of a restore stands, also not one that was already asking", async () => {
  const { sendToGitHubWith } = await import("../src/lib/cloud/send.ts");
  const { signedIn } = await import("../src/lib/cloud/session.ts");
  const { startCloudRunner } = await import("../src/lib/cloud/runner.ts");
  const { runPull, runPush } = await import("../src/lib/profile-sync/engine.ts");
  const { holdRoster } = await import("../src/lib/restored-roster.ts");
  newDevice();
  await show(null);
  const asked: string[] = [];
  let answer = () => {};
  sendToGitHubWith(async (url, init) => {
    asked.push(`${init?.method ?? "GET"} ${new URL(String(url)).pathname}`);
    if (asked.length === 1) await new Promise<void>((resolve) => (answer = resolve));
    const made = init?.method === "POST" ? { id: "abc", files: {} } : [];
    return new Response(JSON.stringify(made), { status: 200 });
  });
  signedIn({ login: "sample", name: null, picture: null }, "made-up");
  const runner = startCloudRunner(() => ({
    profile: null,
    activeId: () => "first",
    newId: () => "new",
    onAskWho: () => {},
  }));
  try {
    const round = runner.now();
    await wait(30);
    assert.equal(asked.length, 1);
    holdRoster();
    answer();
    await round;
    await runner.now();
    assert.deepEqual(asked, ["GET /gists"]);
    assert.deepEqual(await runPull(), { ok: false, reason: null });
    assert.deepEqual(await runPush(), { ok: false, reason: null });
    releaseRoster();
    await runner.now();
    assert.ok(asked.includes("POST /gists"));
  } finally {
    releaseRoster();
    runner.stop();
    sendToGitHubWith(null);
  }
});

test("after a restore that failed the app writes its list again", async () => {
  const file = await backupWith();
  newDevice();
  await show(null);
  const read = parseBackup(file);
  assert.ok(read.ok);
  const store = window.Storage.prototype;
  const real = store.setItem;
  store.setItem = function (key, value) {
    if (key === PROFILES_KEY) throw new window.DOMException("full", "QuotaExceededError");
    real.call(this, key, value);
  };
  await assert.rejects(restoreBackup(read.backup));
  store.setItem = real;
  await act(async () => now.updateProfile("first", { name: "Guest 2" }));
  await show(null);
  assert.ok(named("Guest 2"));
});

test("a setting changed during a restore that failed is saved after it", async () => {
  const { holdRoster } = await import("../src/lib/restored-roster.ts");
  newDevice();
  await show(null);
  holdRoster();
  await act(async () => chosen.update({ showPlaylistsTab: true, rpdbKey: "typed" }));
  await act(async () => releaseRoster());
  await wait(60);
  await show(null);
  assert.equal(chosen.settings.showPlaylistsTab, true);
  assert.equal(chosen.settings.rpdbKey, "typed");
});
