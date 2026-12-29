import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import { momentAfter } from "../src/lib/manga/change-moment";
import { linkListing } from "../src/lib/manga/reading-links";
import {
  listMangaProgress,
  placeMangaProgress,
  recordMangaProgress,
  updateMangaTitleProgress,
  type MangaProgressEntry,
} from "../src/lib/manga-progress";

const kept = new Map<string, string>();
globalThis.localStorage = {
  getItem: (key) => kept.get(key) ?? null,
  setItem: (key, value) => void kept.set(key, String(value)),
  removeItem: (key) => void kept.delete(key),
  clear: () => kept.clear(),
  key: (index) => [...kept.keys()][index] ?? null,
  get length() {
    return kept.size;
  },
};

const NOW = Date.UTC(2026, 11, 19);
const HOUR = 3_600_000;
const entry = (id: string, chapter: number, updatedAt: number): MangaProgressEntry => ({
  id,
  title: "Title 7",
  chapterId: `${id}#${chapter}`,
  chapterNumber: String(chapter),
  chapterLabel: `Chapter ${chapter}`,
  page: 1,
  totalPages: 20,
  updatedAt,
});
const newest = () => listMangaProgress("me").sort((a, b) => b.updatedAt - a.updatedAt)[0];

beforeEach(() => localStorage.clear());

test("reading on after a place from a fast clock is noted later than that place", () => {
  placeMangaProgress("me", [entry("al::7", 5, NOW + HOUR)]);
  recordMangaProgress("me", entry("al::7", 6, NOW));
  assert.equal(newest().chapterNumber, "6");
  assert.equal(newest().updatedAt, NOW + HOUR + 1000);
  updateMangaTitleProgress("me", { ...entry("al::7", 7, NOW + 5), upNext: true });
  assert.equal(newest().updatedAt, NOW + HOUR + 2000);
});

test("the same series in another source counts too, another title does not", () => {
  linkListing("sx-comix::x", { key: "a:7", id: 7, title: "Title 7", altTitles: [], genres: [] });
  placeMangaProgress("me", [entry("al::7", 5, NOW + HOUR)]);
  recordMangaProgress("me", entry("sx-comix::x", 6, NOW));
  assert.equal(newest().id, "sx-comix::x");
  recordMangaProgress("me", entry("al::8", 1, NOW));
  assert.equal(listMangaProgress("me").find((e) => e.id === "al::8")!.updatedAt, NOW);
});

test("ordinary times are kept as they are, the same moment included", () => {
  recordMangaProgress("me", entry("al::7", 5, NOW));
  recordMangaProgress("me", entry("al::7", 6, NOW + 10));
  assert.equal(newest().updatedAt, NOW + 10);
  updateMangaTitleProgress("me", entry("al::7", 7, NOW + 10));
  assert.equal(newest().updatedAt, NOW + 10);
});

test("what was taken off on a fast clock can be read and followed again", () => {
  localStorage.setItem(
    "harbor.tvlink.removals.v1.me",
    JSON.stringify({ "r|a:7": NOW + HOUR, "f|a:7": NOW + HOUR }),
  );
  recordMangaProgress("me", entry("al::7", 6, NOW));
  assert.equal(newest().updatedAt, NOW + HOUR + 1000);
  assert.equal(momentAfter("me", "f", "al::7", NOW), NOW + HOUR + 1000);
  assert.equal(momentAfter("me", "f", "al::8", NOW), NOW);
});
