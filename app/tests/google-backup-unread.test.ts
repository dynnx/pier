// BUG 643: a file that can't be read at the first start after a restore is not written over.
import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import "./_localstorage-stub.ts";
import { writeGoogleBackup } from "../src/lib/google-backup.ts";

const files: Record<string, string | null> = { user_data: null, google_backup: null };
let failing: string[] = [];
(globalThis as any).__TAURI_INTERNALS__ = (window as any).__TAURI_INTERNALS__ = {
  invoke: async (name: string, given?: { content: string }) => {
    const [, file, what] = /^(.+)_(read|write)$/.exec(name)!;
    if (what === "write") return void (files[file] = given!.content);
    if (failing.includes(file)) throw new Error("Input/output error (os error 5)");
    return files[file];
  },
};

const LIST = "harbor.watchlist.v1.alex";
const PROFILES = "harbor.profiles.v1";
const SAVED = JSON.stringify({ [PROFILES]: '{"activeId":"alex"}', [LIST]: '["tt1"]' });
let starts = 0;
/** One start of the app: an empty one makes a first profile, and Google's file follows. */
async function start(): Promise<void> {
  const store = await import(`../src/lib/durable-store.ts?start=${++starts}`);
  await store.loadDurableStore();
  if (localStorage.getItem(PROFILES) === null)
    store.durableSetItem(PROFILES, '{"activeId":"default"}');
  await store.flushDurableStore();
  await writeGoogleBackup();
}
beforeEach(() => {
  localStorage.clear();
  failing = [];
  files.user_data = files.google_backup = null;
});

for (const [name, own, unread] of [
  ["Google's file", null, ["google_backup"]],
  ["both files", null, ["user_data", "google_backup"]],
  ["the app's own file", SAVED, ["user_data"]],
] as const) {
  test(`${name} is left as it is after a reading error, and read at the next start`, async () => {
    files.user_data = own;
    files.google_backup = SAVED;
    failing = [...unread];
    await start();
    assert.equal(files.user_data, own);
    assert.equal(files.google_backup, SAVED);

    failing = [];
    await start();
    assert.equal(localStorage.getItem(LIST), '["tt1"]');
    assert.equal(localStorage.getItem(PROFILES), '{"activeId":"alex"}');
    assert.equal(JSON.parse(files.user_data!)[LIST], '["tt1"]');
    assert.ok(files.google_backup!.includes("tt1"));
  });
}

test("a full storage doesn't make the file smaller", async () => {
  files.user_data = SAVED;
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
  assert.equal(files.user_data, SAVED);
  assert.equal(files.google_backup, null);
  await start();
  assert.equal(localStorage.getItem(LIST), '["tt1"]');
});

test("a short trouble with reading is not noticed", async () => {
  files.user_data = SAVED;
  failing = ["user_data"];
  setTimeout(() => (failing = []), 100);
  await start();
  assert.equal(localStorage.getItem(LIST), '["tt1"]');
});
