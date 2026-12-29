import assert from "node:assert/strict";
import test from "node:test";
import { GitHub } from "../src/lib/cloud/github.ts";
import { noteChanges, syncManga, type MangaShelf } from "../src/lib/tv-link/manga.ts";
import { emptyBook, syncAnswer, type SyncItems } from "../src/lib/tv-link/sync.ts";

// A removal is forgotten after 90 days. On a computer whose clock is that far ahead, one that the
// phone just made looked that old, and the title came back with the next device (BUG 51).
const DAY = 86_400_000;
const REAL = Date.now() - 95 * DAY;
const hear = async (at: number) => {
  const answer = async () =>
    new Response("{}", { status: 200, headers: { date: new Date(at).toUTCString() } });
  await new GitHub(answer).start().catch(() => {});
};
const tell = (items: SyncItems, now: number) => {
  const book = emptyBook();
  syncAnswer({ book, lines: [], stremio: false, save: () => {} }, { v: 1, items }, now);
  return Object.keys(book.items);
};
const removed = (now: number) => {
  let kept: Record<string, number> = {};
  const shelf = {
    reading: () => [],
    follows: () => [],
    removals: () => kept,
    saveRemovals: (next: Record<string, number>) => void (kept = next),
    sources: () => new Set<string>(),
  } as unknown as MangaShelf;
  syncManga({ removed: { "f|sx:comix~b25l": REAL } }, shelf, now);
  return Object.keys(kept);
};
const old = { "team|A|1": { at: REAL, v: null } };

test("a clock far ahead doesn't throw away what the phone just took off", async () => {
  const now = Date.now();
  await hear(now);
  assert.deepEqual(tell(old, now), [], "with a right clock it is old");
  assert.deepEqual(removed(now), []);

  await hear(REAL + 1000);
  assert.deepEqual(tell(old, now), ["team|A|1"]);
  assert.deepEqual(removed(now), ["f|sx:comix~b25l"]);
  const next = noteChanges([["r|two"]], [], { "f|one": REAL }, now);
  assert.deepEqual(Object.keys(next ?? {}).sort(), ["f|one", "r|two"]);

  // Set right again.
  await hear(now);
  assert.deepEqual(tell(old, now), []);
});
