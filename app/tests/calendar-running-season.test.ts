// BUG 5: a season that began before the month on screen was missing once a later one was out.
import assert from "node:assert/strict";
import test from "node:test";
import "./_localstorage-stub.ts";

type Season = { season_number: number; air_date: string; episode_count?: number };
let seasons: Season[] = [
  { season_number: 1, air_date: "2025-01-08" },
  { season_number: 2, air_date: "2026-01-07" },
  { season_number: 3, air_date: "2026-10-07" },
];
let last: { season_number: number } | null = { season_number: 3 };
let asked: number[] = [];
globalThis.fetch = (async (url: unknown) => {
  const path = new URL(String(url instanceof Request ? url.url : url)).pathname;
  const season = Number(/\/season\/(\d+)$/.exec(path)?.[1]);
  if (!season)
    return Response.json({
      name: "Show",
      seasons,
      last_episode_to_air: last,
      next_episode_to_air: null,
    });
  asked.push(season);
  const first = Date.parse(seasons[season - 1].air_date);
  return Response.json({
    episodes: Array.from({ length: seasons[season - 1].episode_count ?? 12 }, (_, n) => ({
      season_number: season,
      episode_number: n + 1,
      air_date: new Date(first + n * 7 * 86_400_000).toISOString().slice(0, 10),
    })),
  });
}) as typeof fetch;

const { tmdbTvUpcoming } = await import("../src/lib/providers/tmdb/tmdb-calendar.ts");
const month = (name: string) => (date: string) => date.startsWith(name);

test("the page of March shows the season that began in January", async () => {
  const found = await tmdbTvUpcoming("made-up", 11, month("2026-03"));
  assert.deepEqual(
    found!.episodes.map(({ season, number }) => `${season}x${number}`),
    ["2x9", "2x10", "2x11", "2x12"],
  );
  assert.ok(!asked.includes(1), "a season that was over long before is not asked for");
});

async function page(name: string, shown: Season[], newest: typeof last, id: number) {
  [seasons, last, asked] = [shown, newest, []];
  const found = await tmdbTvUpcoming("made-up", id, month(name));
  return found!.episodes.map(({ season, number }) => `${season}x${number}`);
}
const season = (season_number: number, air_date: string, episode_count: number): Season => ({
  season_number,
  air_date,
  episode_count,
});

test("the newest season is there when TMDB names no last or next episode (BUG 793)", async () => {
  const shown = [season(1, "2025-01-08", 12), season(2, "2026-01-07", 12)];
  assert.deepEqual(await page("2026-03", shown, null, 12), ["2x9", "2x10", "2x11", "2x12"]);
  assert.deepEqual(asked, [2]);
});

test("a season that goes on after the next one started is there (BUG 793)", async () => {
  const shown = [
    season(1, "2026-01-07", 12),
    season(2, "2026-02-04", 2),
    season(3, "2026-10-07", 2),
  ];
  const newest = { season_number: 3 };
  assert.deepEqual(await page("2026-03", shown, newest, 13), ["1x9", "1x10", "1x11", "1x12"]);
});

test("daily shows and seasons that were over ask TMDB for no more than one season extra (BUG 793)", async () => {
  const newest = { season_number: 4 };
  const years = (count: number) =>
    [2023, 2024, 2025, 2026].map((year, n) => season(n + 1, `${year}-01-04`, count));
  // Seasons of 200 days: only the one before, and only for a while after the next one began.
  for (const [at, want, id] of [
    ["2026-02", [3, 4], 14],
    ["2026-06", [4], 16],
  ] as const) {
    await page(at, years(200), newest, id);
    assert.deepEqual(asked.sort(), want, at);
  }
  await page("2026-02", years(12), newest, 15);
  assert.deepEqual(asked, [4]);
});
