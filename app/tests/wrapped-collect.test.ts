import assert from "node:assert/strict";
import test from "node:test";
import "./_localstorage-stub.ts";

// BUG 374: without Trakt every film counted as a series, and one play written
// down in two places counted twice.
const MIN = 60_000;
let trakt: unknown[] = [];
globalThis.fetch = (async () => Response.json(trakt)) as typeof fetch;

const { savePlayback } = await import("../src/lib/playback-history");
const manual = await import("../src/lib/manual-watched");
const session = await import("../src/lib/trakt/session");
const { collectWatchEvents } = await import("../src/lib/wrapped/collect");
type Entry = Parameters<typeof savePlayback>[1];

const play = (id: string, title: string, season?: number, episode?: number) =>
  savePlayback(id, { title } as Entry, season, episode);
const tick = (id: string, name: string, season: number, episode: number) => {
  manual.setManualWatched(id, season, episode, true);
  manual.recordManualWatchedMeta(id, { type: "series", name });
};
const collect = async (traktConnected = false) => {
  const { events, source } = await collectWatchEvents({ traktConnected });
  return { source, plays: events.map((e) => `${e.type} ${e.title}`).sort() };
};
const row = (title: string, ago: number) => ({
  id: ago,
  type: "episode",
  watched_at: new Date(Date.now() - ago).toISOString(),
  show: { title, year: 2020, ids: { imdb: "tt900" } },
  episode: { season: 1, number: 1, ids: {} },
});

test.beforeEach(() => {
  localStorage.clear();
  manual.resetManualWatchedCache();
});

test("films count as films without Trakt", async () => {
  play("tt1", "Film");
  play("tmdb:movie:2", "Film two");
  play("tt3", "Show", 1, 2);
  play("kitsu:4", "Anime", 1, 1);
  assert.deepEqual(await collect(), {
    source: "local",
    plays: ["anime Anime", "movie Film", "movie Film two", "series Show"],
  });
});

test("an episode played and ticked is one play", async () => {
  play("tt3", "Show", 1, 2);
  tick("tt3", "Show", 1, 2);
  assert.deepEqual((await collect()).plays, ["series Show"]);
});

test("two episodes of one show stay two plays", async () => {
  play("tt3", "Show", 1, 2);
  play("tt3", "Show", 1, 3);
  assert.deepEqual((await collect()).plays, ["series Show", "series Show"]);
});

test("Trakt and this device writing down one anime play count it once", async () => {
  session.setSession({
    accessToken: "made-up",
    refreshToken: "made-up",
    createdAt: Math.floor(Date.now() / 1000),
    expiresIn: 9e6,
    username: null,
  } as Parameters<typeof session.setSession>[0]);
  play("kitsu:4", "My Anime!", 1, 1);
  trakt = [row("My Anime", 4 * MIN)];
  assert.equal((await collect(true)).plays.length, 1);
  trakt = [row("My Anime", 300 * MIN)];
  assert.equal((await collect(true)).plays.length, 2, "an earlier play is another one");
  play("kitsu:4", "My Anime!", 1, 2);
  trakt = [row("My Anime", 4 * MIN)];
  assert.equal((await collect(true)).plays.length, 2, "one known play stands for one");
});
