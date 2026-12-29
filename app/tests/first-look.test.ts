// The storage of the page can look empty at a start although everything is still there: nothing may
// run, and so nothing may be saved, before it was looked at again.
// @ts-expect-error Node test types are intentionally outside the browser-only tsconfig.
import assert from "node:assert/strict";
// @ts-expect-error Node test types are intentionally outside the browser-only tsconfig.
import { readFileSync } from "node:fs";
// @ts-expect-error Node test types are intentionally outside the browser-only tsconfig.
import { beforeEach, test } from "node:test";
import "./_localstorage-stub.ts";

const PROFILES = "harbor.profiles.v1";
const KNOWN = JSON.stringify({ [PROFILES]: '{"profiles":[{"id":"dad"}]}' });
let file: string | null | Error = null;
let reads = 0;
let reloads = 0;
const page = globalThis as unknown as { __TAURI_INTERNALS__?: unknown; name: string };
Object.assign(page, { name: "", location: { reload: () => void (reloads += 1) } });
const bridge = {
  invoke: async (cmd: string) => {
    assert.equal(cmd, "user_data_read");
    reads += 1;
    if (file instanceof Error) throw file;
    return file;
  },
};
const { storageReady } = await import("../src/lib/first-look.ts");
const NOW = [0, 0, 0];

beforeEach(() => {
  localStorage.clear();
  Object.assign(page, { name: "", __TAURI_INTERNALS__: bridge });
  file = null;
  reads = reloads = 0;
});

test("a storage with people in it starts at once, without a look at the disk", async () => {
  localStorage.setItem(PROFILES, "{}");
  assert.equal(await storageReady(NOW), true);
  assert.equal(reads, 0);
});

test("a new install starts at once", async () => {
  assert.equal(await storageReady(NOW), true);
  file = "{}";
  assert.equal(await storageReady(NOW), true);
  assert.equal(reloads, 0);
});

test("a file that is there but can't be read is no new install", async () => {
  for (const one of [new Error("not now"), "{ damaged", ""]) {
    file = one;
    page.name = "";
    assert.equal(await storageReady(NOW), false);
    assert.equal(await storageReady(NOW), true);
  }
  assert.equal(reloads, 3);
});

test("a disk that never answers doesn't keep the app closed", async () => {
  page.__TAURI_INTERNALS__ = { invoke: () => new Promise(() => {}) };
  assert.equal(await storageReady(NOW, 20), true);
  assert.equal(reloads, 0);
});

test("the mark goes away when loading again helped", async () => {
  file = KNOWN;
  assert.equal(await storageReady(NOW), false);
  localStorage.setItem(PROFILES, "{}");
  assert.equal(await storageReady(NOW), true);
  assert.equal(page.name, "");
});

test("a browser has no file to ask", async () => {
  delete page.__TAURI_INTERNALS__;
  assert.equal(await storageReady(NOW), true);
  assert.equal(reads, 0);
});

test("empty, but known on the disk: it waits until the storage is there", async () => {
  file = KNOWN;
  setTimeout(() => localStorage.setItem(PROFILES, "{}"), 5);
  assert.equal(await storageReady([0, 20, 20]), true);
  assert.equal(reloads, 0);
});

test("still empty: the page loads once more, saves nothing, and then goes on", async () => {
  file = KNOWN;
  assert.equal(await storageReady(NOW), false);
  assert.equal(reloads, 1);
  assert.equal(localStorage.length, 0);
  // After that load.
  assert.equal(await storageReady(NOW), true);
  assert.equal(reloads, 1);
  // The mark is gone, so a later start looks again.
  assert.equal(page.name, "");
});

test("a storage that is closed counts as empty", async () => {
  file = KNOWN;
  const real = localStorage.getItem;
  localStorage.getItem = () => {
    throw new Error("The operation is insecure.");
  };
  try {
    assert.equal(await storageReady(NOW), false);
  } finally {
    localStorage.getItem = real;
  }
});

test("the desktop and the TV look before anything of the app is loaded", () => {
  const read = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
  for (const [html, start, main] of [
    ["index.html", "start.ts", "main"],
    ["index-tv.html", "start-tv.ts", "main-tv"],
  ]) {
    assert.match(read(html), new RegExp(`src="/src/${start.replace(".", "\\.")}"`));
    assert.doesNotMatch(read(html), new RegExp(`src="/src/${main}\\.tsx"`));
    const text = read(`src/${start}`);
    assert.ok(text.indexOf("storageReady()") < text.indexOf(`import("@/${main}")`));
    // Whatever is imported at the top runs before the look.
    const top = [...text.matchAll(/^import .*?["'](.+)["'];$/gm)].map(([, path]) => path);
    assert.deepEqual(
      top.filter((path) => path !== "@/lib/older-browsers"),
      ["@/lib/first-look"],
    );
  }
});
