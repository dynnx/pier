// Anime places from the account in the real list on this device (BUG 991): they are kept and sent as
// before, and only the order of the row goes by when they were really watched.
import "./_localstorage-stub.ts";
import assert from "node:assert/strict";
import test from "node:test";
import type { LocalCwEntry } from "../src/lib/local-cw";
import type { LibraryItem } from "../src/lib/stremio";

localStorage.setItem(
  "harbor.profiles.v1",
  JSON.stringify({ activeId: "p1", profiles: [{ id: "p1", name: "A", isPrimary: true }] }),
);
const local = await import("../src/lib/local-cw");
const { sortCwFinal } = await import("../src/lib/cw-order");
const { absorbCloudAnimeCw } = await import("../src/lib/anime-cw-absorb");

const DAY = 864e5;
const now = Date.now();
const place = (id: string, episode: number, t: number): LocalCwEntry => ({
  id,
  type: "series",
  name: id,
  isAnime: true,
  source: "library",
  season: 1,
  episode,
  videoId: `${id}:${episode}`,
  positionMs: 600_000,
  durationMs: 1_400_000,
  t,
});
const record = (id: string, episode: number, watched: number, changed: number) =>
  ({
    _id: id,
    type: "series",
    name: id,
    removed: false,
    temp: false,
    _mtime: new Date(changed).toISOString(),
    state: {
      lastWatched: new Date(watched).toISOString(),
      timeOffset: 600_000,
      duration: 1_400_000,
      video_id: `${id}:${episode}`,
    },
  }) as unknown as LibraryItem;
/** The row as the pages make it from what is kept here. */
const row = () =>
  sortCwFinal(
    local.listLocalCwMerged().map(
      (e) =>
        ({
          _id: e.id,
          type: e.type,
          name: e.name,
          state: {
            video_id: e.videoId,
            timeOffset: e.positionMs,
            lastWatched: new Date(e.t).toISOString(),
          },
        }) as unknown as LibraryItem,
    ),
  ).map((item) => item._id);
const saved = () =>
  Array.from({ length: localStorage.length }, (_, i) => localStorage.key(i)!)
    .sort()
    .map((key) => `${key}=${localStorage.getItem(key)}`);

test("an anime from long ago stays behind, and is kept with the time its record changed", () => {
  local.saveLocalCw(place("kitsu:1", 1, now - DAY));
  const old = record("kitsu:2", 3, now - 200 * DAY, now);
  absorbCloudAnimeCw([old]);
  assert.equal(local.localCwEntryMerged("kitsu:2", false)?.t, now);
  assert.deepEqual(row(), ["kitsu:1", "kitsu:2"]);
  // Looking again changes nothing, and neither does another change of the record.
  const before = saved();
  assert.ok(before.some((line) => line.includes("kitsu:2")));
  absorbCloudAnimeCw([old]);
  absorbCloudAnimeCw([record("kitsu:2", 3, now - 200 * DAY, now + 5000)]);
  assert.deepEqual(saved(), before);
  assert.deepEqual(row(), ["kitsu:1", "kitsu:2"]);
  // Watched on here, it goes to the front.
  local.saveLocalCw(place("kitsu:2", 4, now + 10_000));
  assert.deepEqual(row(), ["kitsu:2", "kitsu:1"]);
});

test("a further episode in the account keeps the later time, for the other devices", () => {
  const t = now - 60_000;
  local.saveLocalCw(place("kitsu:3", 3, t));
  absorbCloudAnimeCw([record("kitsu:3", 5, t - DAY, now)]);
  const kept = local.localCwEntryMerged("kitsu:3", false);
  assert.equal(kept?.episode, 5);
  assert.equal(kept?.t, now);
});

test("a time that is missing, from 1970 or later than the place itself is not used", () => {
  for (const watched of [undefined, 1000, now + 2 * DAY]) {
    const item = record("kitsu:4", 1, watched ?? now, now + 20_000);
    if (watched === undefined) delete item.state!.lastWatched;
    absorbCloudAnimeCw([item]);
    assert.equal(row()[0], "kitsu:4");
  }
});
