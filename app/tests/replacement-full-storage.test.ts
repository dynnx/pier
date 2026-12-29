import assert from "node:assert/strict";
import test from "node:test";

// BUG 511: noting a pause must not get in the way of the pause itself when storage is full.
const kept = new Map<string, string>();
let calls: string[] = [];
let full = false;
let stop = (_: unknown) => {};
Object.assign(globalThis, {
  localStorage: {
    getItem: (key: string) => kept.get(key) ?? null,
    removeItem: (key: string) => void kept.delete(key),
    setItem: (key: string, value: string) => {
      if (full && value.length > (kept.get(key)?.length ?? 0))
        throw new Error("QuotaExceededError");
      kept.set(key, String(value));
    },
  },
  window: Object.assign(new EventTarget(), {
    __TAURI_INTERNALS__: {
      transformCallback: () => 1,
      invoke: (command: string) => {
        calls.push(command);
        if (command === "harbor_download_dir") return Promise.resolve("/downloads");
        if (command === "plugin:fs|exists") return Promise.resolve(false);
        if (command === "download_start") return new Promise((_, no) => (stop = no));
        if (command === "download_cancel")
          stop(Object.assign(new Error("canceled"), { name: "AbortError" }));
        return Promise.resolve(null);
      },
    },
  }),
});
const store = await import("../src/lib/download/downloads-store");
const { addReplacement, watchReplacements } = await import("../src/lib/auto-download/replacements");
watchReplacements();
const settle = () => new Promise((r) => setTimeout(r, 20));

for (const isFull of [false, true])
  test(`pause stops a better release and resume starts it, storage full: ${isFull}`, async () => {
    const episode = isFull ? 2 : 1;
    const id = await store.enqueueDownload({
      meta: { id: "tt1", name: "Show", type: "series" } as never,
      episode: { season: 1, episode } as never,
      url: `https://files.test/${episode}.mkv`,
    });
    addReplacement({
      ruleId: "tt1",
      title: "Show",
      poster: null,
      season: 1,
      episode,
      oldDownloadId: "old",
      oldLabel: "720p",
      oldPath: "/a",
      newDownloadId: id,
      newLabel: "1080p",
    });
    await settle();
    calls = [];
    full = isFull;
    store.pauseDownload(id);
    await settle();
    full = false;
    assert.equal(store.downloadById(id)?.status, "paused");
    assert.ok(calls.includes("download_cancel"));
    // Noted at the next change, so that taking the note away is what fails now.
    store.resumeDownload(id);
    await settle();
    store.pauseDownload(id);
    await settle();
    calls = [];
    const setItem = localStorage.setItem;
    if (isFull)
      localStorage.setItem = () => {
        throw new Error("QuotaExceededError");
      };
    store.resumeDownload(id);
    await settle();
    localStorage.setItem = setItem;
    assert.ok(calls.includes("download_start"), "resumed");
    store.pauseDownload(id);
    await settle();
  });
