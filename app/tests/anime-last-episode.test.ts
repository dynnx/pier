import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import ts from "typescript";
import * as dates from "../src/lib/dates.ts";

/**
 * BUG 76: on the day of a season's last episode no date lies ahead any more, because the list only
 * knows the day. The time then has to come from AniList, as it does for every episode before it.
 */
const NOON = Date.parse("2026-12-21T12:00:00Z");
const AIRS = Date.parse("2026-12-21T15:30:00Z");
const DAYS = ["2026-12-14T00:00:00.000Z", "2026-12-21T00:00:00.000Z"];
const compile = (code: string) =>
  ts.transpileModule(code, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
const source = (path: string) =>
  readFileSync(new URL(`../src/lib/${path}`, import.meta.url), "utf8");

/** Whatever a module is not given answers with nothing. */
const nothing = new Proxy({}, { get: () => async () => null });
function load(path: string, given: Record<string, unknown>): any {
  const exports = {};
  new Function("require", "exports", compile(source(path)))(
    (id: string) => given[id.replace(/^(@\/lib|\.)\//, "")] ?? nothing,
    exports,
  );
  return exports;
}

let asked = 0;
const schedule = { 1: (AIRS - 7 * 86400000) / 1000, 2: AIRS / 1000 };
const anilist = async () => {
  asked += 1;
  return schedule;
};

function series(days: string[]) {
  const videos = days.map((released, i) => ({
    season: 1,
    episode: i + 1,
    title: `E${i}`,
    released,
  }));
  return load("series-episodes.ts", {
    dates,
    cache: {
      lruSet: (map: Map<unknown, unknown>, key: unknown, value: unknown) => map.set(key, value),
    },
    "memory-profiler": { registerCache() {} },
    "media-cache": { onMediaCacheClear() {}, mediaCacheGeneration: () => 0, MEDIA_TTL: {} },
    "metadata-policy": { addonOnlyMetadata: () => false },
    "metadata-addons": { readMetadataAddonOrder: () => [] },
    "metadata-sources": { normalizeMetadataSourceChain: () => [], addonKeyFromSource: () => null },
    "meta-resource": { preferCustomMeta: () => false },
    "safe-fetch": {
      safeFetch: async () => ({ ok: true, json: async () => ({ meta: { videos } }) }),
    },
    "providers/tmdb/tmdb-client": { effectiveTmdbLanguage: () => "en" },
    "providers/anime-entry": { resolveAnimeEntry: async () => ({ kitsuId: 7, meta: { videos } }) },
    "providers/kitsu": { kitsuEpisodes: async () => [], parseKitsuId: () => 7 },
    "providers/anime-franchise-root": { franchiseRoot: async (id: string) => id },
    "providers/tvdb-proxy": { fetchTvdbProxyImages: async () => ({}), pickTvdbImage: () => null },
    "streams/anime-identity": { foreignAnimeProviderSeasons: () => new Set() },
    "anilist/cw-next-airing": { anilistIdForCwItem: async () => 9 },
    "anilist/next-airing": {
      ...load("anilist/next-airing.ts", { dates }),
      fetchAnilistAiringSchedule: anilist,
    },
  });
}

async function detail(days: string[]): Promise<(string | undefined)[]> {
  const code = source("providers/anime-detail.ts");
  const start = code.indexOf("async function applyAnilistAiringDates(");
  const end = code.indexOf("\nasync function loadAnimeDetails(", start);
  const update = new Function(
    "kitsuToAnilist",
    "fetchAnilistAiringSchedule",
    "airTime",
    "mayStillAir",
    `${compile(code.slice(start, end))}\nreturn applyAnilistAiringDates;`,
  )(async () => 9, anilist, dates.airTime, dates.mayStillAir);
  const rows = days.map((airdate, i) => ({ number: i + 1, seasonNumber: 1, airdate }));
  await update(rows, 7);
  return rows.map((row) => row.airdate);
}
const listed = (id: string) => async (days: string[]) =>
  (
    (await series(days).fetchEpisodeList({ id, type: "series", name: "Tideline" }, {})) as {
      airDate?: string;
    }[]
  ).map((row) => row.airDate);

for (const [where, dated] of [
  ["the anime page", detail],
  ["the anime episode list", listed("kitsu:7")],
  ["the Cinemeta episode list", listed("tt0000007")],
] as const) {
  test(`${where}: the last episode is not out before its time`, async (t) => {
    t.mock.timers.enable({ apis: ["Date"], now: NOON });
    asked = 0;
    const last = (await dated(DAYS)).at(-1);
    assert.equal(asked, 1);
    assert.equal(dates.outAt(last), AIRS);
    assert.ok(dates.isUpcomingDate(last));
    // Having the first episodes written as real times makes no difference.
    assert.equal(dates.outAt((await dated(["2026-12-14T15:30:00Z", DAYS[1]])).at(-1)), AIRS);
    t.mock.timers.setTime(AIRS + 1000);
    assert.ok(!dates.isUpcomingDate((await dated(DAYS)).at(-1)), "out from its time on");
  });

  test(`${where}: a season that ended is left alone`, async (t) => {
    t.mock.timers.enable({ apis: ["Date"], now: NOON + 2 * 86400000 });
    asked = 0;
    assert.deepEqual(await dated(DAYS), DAYS);
    assert.equal(asked, 0);
  });
}
