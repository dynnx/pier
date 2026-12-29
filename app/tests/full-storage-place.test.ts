// @ts-nocheck
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const values = new Map();
let limit = Infinity;
const used = () => [...values].reduce((n, [k, v]) => n + k.length + v.length, 0);
globalThis.localStorage = {
  get length() {
    return values.size;
  },
  key: (i) => [...values.keys()][i] ?? null,
  getItem: (k) => values.get(k) ?? null,
  setItem(k, v) {
    const old = values.has(k) ? k.length + values.get(k).length : 0;
    if (used() - old + k.length + v.length > limit)
      throw new DOMException("Quota exceeded", "QuotaExceededError");
    values.set(k, String(v));
  },
  removeItem: (k) => values.delete(k),
};

const { readResumeMs, saveResumeMs } = await import("../src/lib/resume.ts");
const { DISK_PREFIX } = await import("../src/lib/manga/api.ts");
const { mediaFavoriteHas, setMediaFavorite } = await import("../src/lib/media-favorites.tsx");
const { listLocalCw, saveLocalCw } = await import("../src/lib/local-cw.ts");
const { playbackHistoryRawKeys, savePlayback } = await import("../src/lib/playback-history.ts");

/** Storage full of what `write` leaves behind, with a few characters left. */
async function full(write) {
  limit = Infinity;
  values.clear();
  await write();
  assert.ok(used() > 20_000);
  limit = used() + 5;
}
const LONG = "x".repeat(20_000);
const CACHE = DISK_PREFIX + "detail";
const mangaCache = () => values.set(CACHE, LONG);
const film = {
  id: "tt1",
  type: "movie",
  name: "Film",
  positionMs: 600_000,
  durationMs: 6_000_000,
  updatedAt: Date.now(),
};

test("with full storage the place in a film is saved, and a cache goes instead", async () => {
  await full(mangaCache);
  saveResumeMs("tt1", 600_000);
  assert.equal(readResumeMs("tt1"), 600_000);
  assert.equal(values.has(CACHE), false);
});

test("with full storage a film still comes into Continue Watching", async () => {
  await full(mangaCache);
  saveLocalCw(film);
  assert.deepEqual(
    listLocalCw().map((e) => e.id),
    ["tt1"],
  );
});

test("with full storage what was played is still noted", async () => {
  await full(mangaCache);
  savePlayback("tt1", { url: "https://a.example/f.mkv", title: "Film" });
  assert.equal(playbackHistoryRawKeys().length, 1);
});

test("nothing anyone made is thrown out for it", async () => {
  await full(() => setMediaFavorite("p1", { id: "tt9", type: "movie", name: LONG }, true));
  saveResumeMs("tt1", 600_000);
  saveLocalCw(film);
  assert.equal(mediaFavoriteHas("p1", "tt9"), true);
});

test("a place that couldn't be kept is said so, to the one who asked (BUG 529)", async () => {
  await full(() => setMediaFavorite("p1", { id: "tt9", type: "movie", name: LONG }, true));
  assert.equal(saveResumeMs("tt1", 600_000), false);
  limit = Infinity;
  assert.equal(saveResumeMs("tt1", 600_000), true);
  assert.equal(readResumeMs("tt1"), 600_000);
});

test("Google TV makes room at its start, before anything is written", () => {
  const main = readFileSync(new URL("../src/main-tv.tsx", import.meta.url), "utf8");
  const at = main.indexOf("proactiveStorageCleanup();");
  assert.ok(at > 0 && at < main.indexOf("await Promise.all"));
});
