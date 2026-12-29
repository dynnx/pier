import "./_localstorage-stub.ts";
import assert from "node:assert/strict";
import test from "node:test";
import type { LocalEntry } from "../src/lib/local-library.ts";
import type { Meta } from "../src/lib/cinemeta.ts";

const { addLocalEntries, readLocalLibrary, removeLocalEntry } =
  await import("../src/lib/local-library.ts");
const { resolveLocalPlayVersions } = await import("../src/lib/local-library/playback.ts");

// BUG 607: an anime list counts each season by itself, the files on disk are named by the show's.
const file = (season: number, episode: number, more: Partial<LocalEntry> = {}): LocalEntry => ({
  id: `${season}x${episode}`,
  path: `/shows/${season}x${episode}.mkv`,
  filename: `Star Hunters S0${season}E0${episode}.mkv`,
  title: "Star Hunters",
  year: 2020,
  type: "show",
  season,
  episode,
  imdbId: "tt7",
  addedAt: 1,
  ...more,
});
const disk = (...files: LocalEntry[]) => {
  for (const { id } of readLocalLibrary()) removeLocalEntry(id);
  addLocalEntries(files, true);
};
type Episode = NonNullable<Parameters<typeof resolveLocalPlayVersions>[1]>;
const plays = (episode: Episode, meta: Partial<Meta> = {}) =>
  resolveLocalPlayVersions(
    { id: "kitsu:9", type: "series", name: "Star Hunters", releaseInfo: "2020-", ...meta } as Meta,
    episode,
    "tt7",
  ).map(({ id }) => id);
const fifth = { season: 1, episode: 5 };

test("a later season of an anime plays the file of that season", () => {
  disk(file(1, 5), file(2, 5));
  assert.deepEqual(plays({ ...fifth, imdbSeason: 2, imdbEpisode: 5 }), ["2x5"]);
  assert.deepEqual(plays(fifth), [], "nobody knows which season this is");
  assert.deepEqual(plays({ ...fifth, kitsuStreamId: "kitsu:9:5" }, { id: "tt7" }), []);
  assert.deepEqual(plays(fifth, { id: "tt7" }), ["1x5"]);
  assert.deepEqual(plays({ season: 2, episode: 5 }, { id: "tt7" }), ["2x5"]);
});

test("an unknown season plays a file only when name and year make it certain", () => {
  disk(file(0, 5), file(1, 5));
  assert.deepEqual(plays(fifth), ["1x5"]);
  assert.deepEqual(plays(fifth, { name: "Star Hunters Season 2", releaseInfo: "2023" }), []);
  assert.deepEqual(plays(fifth, { releaseInfo: "2023" }), []);
  assert.deepEqual(plays(fifth, { releaseInfo: undefined }), []);
  disk(file(2, 5));
  assert.deepEqual(plays(fifth), [], "only a later season is on disk");
});
