import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import { localToLibraryItem } from "../src/lib/continue-watching";
import { reconcileCompletedMovies } from "../src/lib/cw-movie-completion";
import { isCwMember, type LibraryItem } from "../src/lib/stremio";
import { setCurrentWatchedThresholds } from "../src/lib/watched-threshold";
import { isStremioMovieFinished } from "../src/lib/watchlist-watched";
import { filterHistory } from "../src/views/library/history-merge";

globalThis.localStorage ??= {
  getItem: () => null,
  setItem() {},
  removeItem() {},
  clear() {},
  key: () => null,
  length: 0,
} as Storage;

const MINUTE = 60_000;
const WHEN = "2026-12-01T12:00:00Z";

function limit(t: TestContext, percent: number | null) {
  const none = { animeWatchedThreshold: null, nonAnimeWatchedThreshold: null };
  setCurrentWatchedThresholds({ ...none, nonAnimeWatchedThreshold: percent });
  t.after(() => setCurrentWatchedThresholds(none));
}

const film = (percent: number, external?: LibraryItem["external"], type = "movie"): LibraryItem => ({
  _id: "tt7000001",
  type,
  name: "A film",
  removed: false,
  temp: false,
  external,
  _ctime: WHEN,
  _mtime: WHEN,
  state: { timeOffset: percent * MINUTE, duration: 100 * MINUTE, lastWatched: WHEN },
});

const SOURCES = [undefined, "trakt", "simkl", "publicmetadb"] as const;

test("with the limit on 95 a film at 93 % is shown in Continue Watching", (t) => {
  limit(t, 95);
  for (const source of SOURCES) assert.equal(isCwMember(film(93, source)), true, source ?? "own");
  const local = localToLibraryItem({
    id: "tt7000001",
    type: "movie",
    name: "A film",
    positionMs: 93 * MINUTE,
    durationMs: 100 * MINUTE,
    t: Date.parse(WHEN),
  });
  assert.equal(isCwMember(local), true, "saved on this device");
  assert.deepEqual(reconcileCompletedMovies([film(93)]).completions, []);
});

test("and counts as finished nowhere else in the library", (t) => {
  limit(t, 95);
  assert.equal(isStremioMovieFinished(film(93)), false);
  assert.deepEqual(filterHistory([film(93)]), []);
});

test("past the limit it goes, and without a higher limit 90 % stays the end", (t) => {
  limit(t, 95);
  for (const source of SOURCES) assert.equal(isCwMember(film(96, source)), false);
  for (const chosen of [null, 80]) {
    limit(t, chosen);
    for (const source of SOURCES) assert.equal(isCwMember(film(91, source)), false);
    assert.equal(isCwMember(film(89)), true);
    assert.equal(isStremioMovieFinished(film(91)), true);
  }
});

test("episodes keep their own end", (t) => {
  limit(t, 95);
  assert.equal(isCwMember(film(93, "trakt", "series")), false);
});
