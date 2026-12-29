// A season that failed just now is asked for again when somebody presses Try again.
import "./helpers/first-run-dom.tsx";
import assert from "node:assert/strict";
import test, { after } from "node:test";

after(() => setTimeout(() => process.exit(), 100));

test("Try again asks at once, a mere look does not", async () => {
  let works = false;
  let asked = 0;
  globalThis.fetch = window.fetch = (async () => {
    asked++;
    return works
      ? Response.json({ episodes: [{ id: 1, episode_number: 1, season_number: 2, name: "One" }] })
      : Response.json({}, { status: 403 });
  }) as never;
  const { tmdbSeasonEpisodes } = await import("../src/lib/providers/tmdb/tmdb-details.ts");
  assert.deepEqual(await tmdbSeasonEpisodes("key", 77, 2, "en"), []);
  works = true;
  const before = asked;
  assert.deepEqual(await tmdbSeasonEpisodes("key", 77, 2, "en"), [], "left alone for a moment");
  assert.equal(asked, before);
  const now = await tmdbSeasonEpisodes("key", 77, 2, "en", true);
  assert.deepEqual(now.map((e) => e.name), ["One"]);
});

test("a season that was not there is asked for again as well", async () => {
  let there = false;
  let asked = 0;
  globalThis.fetch = window.fetch = (async () => {
    asked++;
    return there
      ? Response.json({ episodes: [{ id: 1, episode_number: 1, season_number: 3, name: "One" }] })
      : Response.json({}, { status: 404 });
  }) as never;
  const { tmdbSeasonEpisodes } = await import("../src/lib/providers/tmdb/tmdb-details.ts");
  assert.deepEqual(await tmdbSeasonEpisodes("key", 78, 3, "en"), []);
  there = true;
  const before = asked;
  assert.deepEqual(await tmdbSeasonEpisodes("key", 78, 3, "en"), []);
  assert.equal(asked, before);
  const now = await tmdbSeasonEpisodes("key", 78, 3, "en", true);
  assert.deepEqual(now.map((e) => e.name), ["One"]);
});
