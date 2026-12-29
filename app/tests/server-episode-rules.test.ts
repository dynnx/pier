import assert from "node:assert/strict";
import { test } from "node:test";
import type { Addon } from "../src/lib/addons.ts";
import type { AutoDlSeries } from "../src/lib/auto-download.ts";
import {
  currentSeason,
  eligibleEpisodes,
  grabKey,
  nextUnairedDate,
} from "../src/lib/auto-download/episodes.ts";
import {
  evaluateRelease,
  heightFromText,
  type DownloadProfile,
} from "../src/lib/auto-download/profiles.ts";
import type { Meta } from "../src/lib/cinemeta.ts";
import { waysOf } from "../src/lib/server/new-episodes.ts";
import * as server from "../../server/src/episode-rules.js";

const DAY = 86_400_000;
const at = (days: number) => new Date(Date.now() - days * DAY).toISOString();
const meta = {
  id: "tt1",
  type: "series",
  name: "Demo",
  videos: [
    { id: "s", season: 0, episode: 1, released: at(50) },
    { id: "b", season: 1, episode: 2, released: at(40), name: "Two" },
    { id: "a", season: 1, number: 1, firstAired: at(45), title: "One" },
    { id: "a2", season: 1, episode: 1, released: at(45) },
    { id: "c", season: 2, episode: 1, released: at(3) },
    { id: "d", season: 2, episode: 2, released: at(1) },
    { id: "n", season: 2, episode: 3 },
    { id: "e", season: 2, episode: 4, released: at(-4) },
    { id: "f", season: 2, episode: 5, released: at(-2) },
  ],
} as unknown as Meta;
const rule = (more: object): AutoDlSeries =>
  ({
    id: "tt1",
    addedAt: Date.now() - 20 * DAY,
    stop: { kind: "off" },
    grabbedCount: 0,
    grabbedKeys: [],
    episodes: "new",
    ...more,
  }) as unknown as AutoDlSeries;

test("the server wants the same episodes as the app", () => {
  for (const more of [
    {},
    { episodes: "all" },
    { episodes: "all", stop: { kind: "seasonEnd" } },
    { episodes: "all", stop: { kind: "count", value: 3 } },
    { episodes: "all", stop: { kind: "count", value: 3, from: 1 }, grabbedCount: 3 },
    { episodes: "all", stop: { kind: "count", value: 1, from: 0 }, grabbedCount: 4 },
    { episodes: "all", grabbedKeys: ["tt1:S1E1", "tt1:S2E2"] },
    { addedAt: Date.now() },
    { stop: { kind: "seasonEnd" } },
    { episodes: "all", stop: { kind: "seasonEnd", season: 1 } },
    { stop: { kind: "seasonEnd", season: 1 } },
    { addedAt: Date.now(), stop: { kind: "seasonEnd" } },
    { addedAt: Date.now() - 46 * DAY, stop: { kind: "seasonEnd" } },
    { addedAt: Date.now() - 46 * DAY, stop: { kind: "seasonEnd" }, grabbedKeys: ["tt1:S1E1"] },
  ]) {
    const mine = rule(more);
    const app = eligibleEpisodes(mine, meta, new Set(mine.grabbedKeys));
    assert.deepEqual(
      server.wantedEpisodes(mine, meta, () => false),
      app,
      JSON.stringify(more),
    );
  }
  assert.equal(server.nextAirDate(meta), nextUnairedDate(meta));
  assert.equal(server.grabKey("tt1", 1, 2), grabKey("tt1", 1, 2));
});

test("the server and the app name the same season for a rule until the season ends", () => {
  const over = { ...meta, videos: meta.videos!.filter((v) => (v.season ?? 0) < 2) } as Meta;
  for (const [more, show, season] of [
    [{}, over, null],
    [{ addedAt: Date.now() - 42 * DAY }, over, 1],
    [{ episodes: "all" }, over, 1],
    [{}, meta, 2],
    [{ addedAt: Date.now() }, meta, 2],
    [{ addedAt: Date.now() - 46 * DAY }, meta, 1],
    [{ addedAt: Date.now() - 46 * DAY, grabbedKeys: ["tt1:S1E1"] }, meta, 2],
    [{ episodes: "all" }, { ...meta, videos: [] }, null],
  ] as [object, Meta, number | null][]) {
    const mine = rule({ stop: { kind: "seasonEnd" }, ...more });
    assert.equal(currentSeason(mine, show), season, JSON.stringify(more));
    assert.equal(server.seasonOf(mine, show), season, JSON.stringify(more));
  }
});

test("the server judges a release the way the app does", () => {
  const names = [
    "Show.S01E02.2160p.WEB.x265-GRP",
    "Show 1080p CAM",
    "Show [720p] (HDR)",
    "Show 4K",
    "Show 576p",
    "Show",
    "show.1080i.multi audio",
  ];
  const values = [
    ["maxResolution", 1080],
    ["minResolution", 720],
    ["prefer", "x265"],
    ["avoid", "HDR"],
    ["require", "multi audio"],
    ["block", "cam"],
    ["prefer", "--"],
  ] as const;
  const profile = (conditions: readonly (readonly [string, string | number])[]) =>
    [
      { conditions: conditions.map(([kind, value], n) => ({ id: String(n), kind, value })) },
    ] as unknown as DownloadProfile[];
  for (const name of names) {
    assert.equal(server.heightFromText(name), heightFromText(name));
    for (const list of [...values.map((v) => [v]), values.slice(2, 4)]) {
      const { allowed, score } = evaluateRelease(profile(list), name);
      assert.deepEqual(server.judge(profile(list), name), { allowed, score }, `${name} ${list}`);
    }
  }
});

test("the page hands over the add-ons that have a web address, with their query kept", () => {
  const addon = (transportUrl: string, manifest: object) =>
    ({ transportUrl, manifest: { id: "x", name: "Demo", ...manifest } }) as unknown as Addon;
  const ways = waysOf([
    addon("https://a.example/k%7Cey/manifest.json?t=1", {
      types: ["movie", "series"],
      idPrefixes: ["tt"],
      resources: ["stream", { name: "meta", types: ["series"], idPrefixes: ["kitsu:"] }],
    }),
    addon("harbor-plugin://one", { types: ["series"], resources: ["stream"] }),
    addon("https://b.example/manifest.json", { types: ["series"], resources: ["catalog"] }),
  ]);
  assert.deepEqual(ways, [
    {
      name: "Demo",
      stream: {
        address: "https://a.example/k%7Cey/stream/{type}/{id}.json?t=1",
        kinds: [{ types: ["movie", "series"], prefixes: ["tt"] }],
      },
      meta: {
        address: "https://a.example/k%7Cey/meta/{type}/{id}.json?t=1",
        kinds: [{ types: ["series"], prefixes: ["kitsu:"] }],
      },
    },
  ]);
});
