// BUG 669: files that can't be read while the app's own storage is empty are not written over.
import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import "./_localstorage-stub.ts";
import {
  loadEffective,
  persistEffective,
  profileKey,
  recoverSettingsFile,
} from "../src/lib/settings/profile-store.ts";

const files: Record<string, string | null> = {};
let failing: string[] = [];
// A slow disk: the read of user-data.json waits for this.
let slow: Promise<void> | null = null;
let reloads = 0;
(window as any).location = { reload: () => void (reloads += 1) };
(globalThis as any).__TAURI_INTERNALS__ = (window as any).__TAURI_INTERNALS__ = {
  invoke: async (name: string, given?: { content: string }) => {
    const [, file, what] = /^(.+)_(read|write)$/.exec(name)!;
    if (what === "write") return void (files[file] = given!.content);
    if (file === "user_data") await slow;
    if (failing.includes(file)) throw new Error("Input/output error (os error 5)");
    return files[file] ?? null;
  },
};

const LIST = "harbor.watchlist.v1.alex";
const PROFILES = "harbor.profiles.v1";
const UNREAD = "harbor.durable-store.unread";
const roster = (id: string) =>
  JSON.stringify({ activeId: id, profiles: [{ id, settingsLinked: false }] });
const DATA = JSON.stringify({ [LIST]: '["tt1"]', [PROFILES]: roster("alex") });
const shown = () => loadEffective("alex", false).spoilerHideThumbnails;
let starts = 0;

/** One start of the app, up to the moment it saves what it holds; the read may still be under way. */
async function start(): Promise<{ read: Promise<void>; store: any }> {
  const n = ++starts;
  const store = await import(`../src/lib/durable-store.ts?start=${n}`);
  const file = await import(`../src/lib/settings/file-store.ts?start=${n}`);
  const read: Promise<void> = store.loadDurableStore();
  // main.tsx doesn't wait longer than three seconds.
  if (slow) store.openWithoutStore?.();
  else await read;
  if (localStorage.getItem(PROFILES) === null) store.durableSetItem(PROFILES, roster("default"));
  await store.flushDurableStore();
  const id = JSON.parse(localStorage.getItem(PROFILES)!).activeId;
  const found = recoverSettingsFile(await file.readSettingsFile(), id, false);
  await file.writeSettingsFile(persistEffective(found ?? loadEffective(id, false), id, false));
  return { read, store };
}

let settings = "";
beforeEach(() => {
  localStorage.clear();
  failing = [];
  slow = null;
  reloads = 0;
  const own = loadEffective("alex", false);
  persistEffective({ ...own, spoilerHideThumbnails: !own.spoilerHideThumbnails }, "alex", false);
  settings = localStorage.getItem(profileKey("alex"))!;
  localStorage.clear();
  files.user_data = DATA;
  files.settings = settings;
});

for (const unread of [["user_data"], ["settings"], ["user_data", "settings"]]) {
  test(`nothing is lost when ${unread.join(" and ")} can't be read`, async () => {
    const usual = shown();
    failing = unread;
    await start();
    assert.equal(files.user_data === DATA || !unread.includes("user_data"), true);
    assert.equal(files.settings, settings);
    // The same trouble once more.
    await start();
    assert.equal(files.settings, settings);

    failing = [];
    await start();
    assert.equal(localStorage.getItem(PROFILES), roster("alex"));
    assert.equal(JSON.parse(files.user_data!)[LIST], '["tt1"]');
    assert.equal(shown(), !usual);
    assert.equal(JSON.parse(files.settings!).spoilerHideThumbnails, !usual);

    // From here on the app's own newer settings count again.
    const now = loadEffective("alex", false);
    persistEffective({ ...now, spoilerHideThumbnails: usual }, "alex", false);
    await start();
    assert.equal(shown(), usual);
  });
}

test("a full storage doesn't make the file smaller, and the profiles come first", async () => {
  const real = localStorage.setItem;
  localStorage.setItem = (key: string, value: string) => {
    if (key === LIST) throw new Error("QuotaExceededError");
    real.call(localStorage, key, value);
  };
  try {
    await start();
  } finally {
    localStorage.setItem = real;
  }
  assert.equal(files.user_data, DATA);
  assert.equal(localStorage.getItem(PROFILES), roster("alex"));
  await start();
  assert.equal(localStorage.getItem(LIST), '["tt1"]');
  assert.equal(JSON.parse(files.user_data!)[LIST], '["tt1"]');
});

/** The disk wakes up long after the app opened. */
async function lateStart(meanwhile?: () => void): Promise<void> {
  const had = files.user_data;
  let wake = () => {};
  slow = new Promise((resolve) => (wake = resolve));
  const { read, store } = await start();
  assert.equal(files.user_data, had);
  if (localStorage.getItem(UNREAD) !== null) assert.equal(files.settings, settings);
  meanwhile?.();
  wake();
  await read;
  await store.flushDurableStore();
  slow = null;
}

test("a file that answers after the app opened is taken, and the app starts anew", async () => {
  const usual = shown();
  await lateStart(() => localStorage.setItem(LIST, "[]"));
  assert.equal(reloads, 1);
  assert.equal(files.user_data, DATA);
  assert.equal(localStorage.getItem(LIST), '["tt1"]');
  await start();
  assert.equal(reloads, 1);
  assert.equal(localStorage.getItem(PROFILES), roster("alex"));
  assert.equal(JSON.parse(files.user_data!)[LIST], '["tt1"]');
  assert.equal(shown(), !usual);
  assert.equal(JSON.parse(files.settings!).spoilerHideThumbnails, !usual);
});

test("a file that fails late, or an app closed before the answer, loses nothing either", async () => {
  failing = ["user_data"];
  await lateStart();
  assert.equal(reloads, 0);
  failing = [];
  slow = new Promise(() => {});
  await start();
  assert.equal(files.settings, settings);
  slow = null;
  const usual = shown();
  await start();
  assert.equal(localStorage.getItem(PROFILES), roster("alex"));
  assert.equal(JSON.parse(files.user_data!)[LIST], '["tt1"]');
  assert.equal(shown(), !usual);
  assert.equal(JSON.parse(files.settings!).spoilerHideThumbnails, !usual);
});

test("no file, or an app with its own data: a late answer starts nothing anew", async () => {
  files.user_data = null;
  await lateStart();
  assert.equal(JSON.parse(files.user_data!)[PROFILES], roster("default"));
  assert.equal(localStorage.getItem(UNREAD), null);
  await lateStart(() => localStorage.setItem(LIST, '["tt2"]'));
  assert.equal(JSON.parse(files.user_data!)[LIST], '["tt2"]');
  assert.equal(reloads, 0);
});

test("whether this device has read its files stays out of a backup", async () => {
  const { buildBackup } = await import("../src/lib/backup.ts");
  localStorage.setItem(PROFILES, roster("alex"));
  localStorage.setItem(UNREAD, "empty");
  localStorage.setItem("harbor.settings-file.wins", "1");
  const made = JSON.stringify(await buildBackup());
  assert.match(made, /harbor\.profiles/);
  assert.doesNotMatch(made, /durable-store|settings-file/);
});

test("a backup with the profiles, restored while the file can't be read, stays", async () => {
  const { applyBackup, buildBackup } = await import("../src/lib/backup.ts");
  await start();
  localStorage.setItem(LIST, '["tt1","tt9"]');
  const backup = await buildBackup();
  localStorage.clear();
  files.user_data = DATA;
  failing = ["user_data"];
  await start();
  await applyBackup(structuredClone(backup));
  failing = [];
  await start();
  await start();
  assert.equal(localStorage.getItem(LIST), '["tt1","tt9"]');

  // Without the profiles it doesn't stand for everything, and the file still comes back.
  localStorage.clear();
  files.user_data = DATA;
  failing = ["user_data"];
  await start();
  localStorage.setItem(PROFILES, roster("alex"));
  const { [PROFILES]: _, ...data } = backup.data;
  await applyBackup({ ...structuredClone(backup), data, people: [{ id: "alex" }] } as never);
  failing = [];
  await start();
  assert.equal(localStorage.getItem(PROFILES), roster("alex"));
});

test("putting the file back is told to the sync, so nothing counts as taken off", async () => {
  const { restoredAt } = await import("../src/lib/tv-link/cleared.ts");
  failing = ["user_data"];
  await start();
  const began = restoredAt();
  failing = [];
  await start();
  assert.ok(restoredAt() > began);
  const back = restoredAt();
  await start();
  assert.equal(restoredAt(), back, "only when something was put back");
  localStorage.clear();
  settings = files.settings!;
  await lateStart(() => assert.ok(restoredAt() > 0));
  assert.ok(restoredAt() > back);
});

test("what is changed while the storage is too full for the whole file stays", async () => {
  const big = "harbor.watchlist.v1.big";
  files.user_data = JSON.stringify({ ...JSON.parse(DATA), [big]: "[]" });
  failing = ["user_data"];
  await start();
  localStorage.setItem(big, '["old"]');
  failing = [];
  const real = localStorage.setItem;
  localStorage.setItem = (key: string, value: string) => {
    if (key === big) throw new Error("QuotaExceededError");
    real.call(localStorage, key, value);
  };
  try {
    await start();
  } finally {
    localStorage.setItem = real;
  }
  assert.equal(localStorage.getItem(PROFILES), roster("alex"));
  localStorage.setItem(LIST, '["tt1","tt2"]');
  await start();
  assert.equal(localStorage.getItem(LIST), '["tt1","tt2"]');
  assert.equal(localStorage.getItem(big), "[]");
});

test("a setting changed while the storage stays too full is kept", async () => {
  const big = "harbor.watchlist.v1.big";
  files.user_data = JSON.stringify({ ...JSON.parse(DATA), [big]: "[]" });
  const real = localStorage.setItem;
  localStorage.setItem = (key: string, value: string) => {
    if (key === big) throw new Error("QuotaExceededError");
    real.call(localStorage, key, value);
  };
  try {
    await start();
    const now = shown();
    const own = loadEffective("alex", false);
    persistEffective({ ...own, spoilerHideThumbnails: !now }, "alex", false);
    await start();
    assert.equal(shown(), !now);
  } finally {
    localStorage.setItem = real;
  }
});
