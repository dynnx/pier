import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { beforeEach, test } from "node:test";
import "./_localstorage-stub.ts";

// Without an account, Play in the TV mode began every show at its first episode, although this
// device knew the place.
const { saveLocalCw, forgetLocalCw } = await import("../src/lib/local-cw");
const { saveResumeMs } = await import("../src/lib/resume");
const { setManualWatched, resetManualWatchedCache } = await import("../src/lib/manual-watched");
const { bpResumeMark } = await import("../src/views/big-picture/detail/bp-resume-mark");
const { bpSavedPlace } = await import("../src/views/big-picture/detail/bp-saved-place").catch(
  () => ({ bpSavedPlace: (...args: any[]) => args[3] }),
);

const HOUR = 3_600_000;
const show = {
  id: "tt100",
  type: "series",
  name: "Show",
  videos: [1, 2].flatMap((season) =>
    [1, 2, 3].map((episode) => ({
      id: `tt100:${season}:${episode}`,
      season,
      episode,
      released: "2020-01-01T00:00:00Z",
    })),
  ),
} as any;
const card = (id: string, season: number, episode: number, t = Date.now(), at = 600_000) => ({
  id,
  type: "series" as const,
  name: "Show",
  season,
  episode,
  positionMs: at,
  durationMs: HOUR,
  t,
});
const record = (season: number, episode: number, t: number, timeOffset = 60_000) =>
  ({
    _id: "tt100",
    type: "series",
    name: "Show",
    _mtime: new Date(t).toISOString(),
    state: { season, episode, timeOffset, duration: HOUR },
  }) as any;
const play = (
  account: any = null,
  meta = show,
  imdb: string | null = "tt100",
  tmdb: any = null,
  chosen?: any,
) => {
  const entry = bpSavedPlace(meta, imdb, tmdb, account, chosen);
  const { ep, resumed } = bpResumeMark(meta, entry, { byKey: new Map() } as any) as any;
  return { at: `${ep.season ?? ep.imdbSeason}:${ep.episode ?? ep.imdbEpisode}`, resumed, entry };
};

beforeEach(() => {
  localStorage.clear();
  forgetLocalCw();
  resetManualWatchedCache();
});

test("the title page asks for the saved place", () => {
  const page = readFileSync(
    new URL("../src/views/big-picture/bp-detail.tsx", import.meta.url),
    "utf8",
  );
  assert.match(page, /const cwEntry = useBpSavedPlace\(/);
});

test("without an account Play goes on where this device was", () => {
  saveLocalCw(card("tt100", 2, 2));
  const { at, resumed, entry } = play();
  assert.equal(at, "2:2");
  assert.equal(resumed, true);
  assert.equal(entry.state.timeOffset, 600_000);
});

test("a place saved under the show's other id counts too", () => {
  saveLocalCw(card("tmdb:tv:55", 1, 3));
  assert.equal(play(null, show, "tt100", 55).at, "1:3");
});

test("a finished episode leads to the next one", () => {
  saveResumeMs("tt100", HOUR * 0.97, 1, 3, undefined, 0.97);
  const { at, entry } = play();
  assert.equal(at, "2:1");
  assert.ok(entry.state.timeOffset < 5000, "the next episode starts at its beginning");
});

test("the newest place wins, the account's or this device's", () => {
  const now = Date.now();
  saveLocalCw(card("tt100", 1, 2, now - 5 * HOUR));
  assert.equal(play(record(2, 3, now - HOUR)).at, "2:3");
  assert.equal(play(record(2, 3, now - 9 * HOUR)).at, "1:2");
});

test("an episode whose tick was taken off by hand is no place to go on", () => {
  saveLocalCw(card("tt100", 2, 2));
  setManualWatched("tt100", 2, 2, false);
  assert.notEqual(play().at, "2:2");
});

test("a show never begun still starts at its first episode", () => {
  assert.deepEqual([play().at, play().resumed], ["1:1", false]);
});

test("an episode the account has as finished leads to the next one", () => {
  const { at, entry } = play(record(1, 3, Date.now(), HOUR * 0.97));
  assert.equal(at, "2:1");
  assert.ok(entry.state.timeOffset < 5000, "the next episode starts at its beginning");
  assert.equal(play(record(1, 3, Date.now(), HOUR * 0.5)).at, "1:3");
  assert.equal(play(record(2, 3, Date.now(), HOUR * 0.97)).at, "2:3", "there is no next one");
});

test("the card that named the next episode is followed until something newer is played", () => {
  const now = Date.now();
  const chosen = { season: 2, episode: 1, t: now };
  const old = record(1, 1, now - HOUR);
  assert.equal(play(old, show, "tt100", null, chosen).at, "2:1");
  saveLocalCw(card("tt100", 2, 2, now + 1000));
  assert.equal(play(old, show, "tt100", null, chosen).at, "2:2");
});

test("only a card that can name its next episode hands one over", async () => {
  const { bpCwPlayAt } = await import("../src/views/big-picture/bp-cw-place");
  const next = (more: object, state: object = {}) =>
    bpCwPlayAt({
      _id: "tt100",
      type: "series",
      name: "Show",
      upNext: true,
      ...more,
      state: { season: 1, episode: 4, timeOffset: 0, duration: HOUR, ...state },
    } as any);
  assert.deepEqual(next({}), { season: 1, episode: 4 });
  assert.equal(next({ waitingForAir: true }), null);
  assert.equal(next({ _id: "kitsu:5" }), null);
  assert.equal(next({ upNext: undefined }), null);
  assert.deepEqual(next({ upNext: undefined }, { timeOffset: 5000 }), { season: 1, episode: 4 });
});

test("the quick panel names the episode of the card it stands on", () => {
  const panel = readFileSync(
    new URL("../src/views/big-picture/bp-quick-panel.tsx", import.meta.url),
    "utf8",
  );
  assert.match(panel, /requestBpPlay\(metaId, bpCwPlayAt\(cwItem\)\)/);
});
