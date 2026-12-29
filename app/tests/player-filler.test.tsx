import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import React from "react";
import * as jsx from "react/jsx-runtime";
import { renderToStaticMarkup } from "react-dom/server";
import ts from "typescript";
import * as build from "../src/lib/providers/anime-episode-build.ts";
import { hookHarness } from "./helpers/hook-harness.ts";
import type { PlayEpisode } from "../src/lib/view.tsx";

function load(
  path: string,
  mocks: Record<string, any>,
  globals: Record<string, any> = {},
  stub = false,
) {
  const code = ts.transpileModule(readFileSync(new URL(`../${path}`, import.meta.url), "utf8"), {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
      jsx: ts.JsxEmit.ReactJSX,
    },
  }).outputText;
  const out: any = {};
  new Function("require", "exports", ...Object.keys(globals), code)(
    (id: string) => {
      if (id === "react") return React;
      if (id === "react/jsx-runtime") return jsx;
      if (id in mocks) return mocks[id];
      if (stub)
        return new Proxy({}, { get: (_t, name) => (name === "__esModule" ? true : () => null) });
      throw new Error(`Unexpected dependency: ${id}`);
    },
    out,
    ...Object.values(globals),
  );
  return out;
}

const day = (n: number) => new Date(Date.UTC(2015, 0, 1 + n * 7)).toISOString().slice(0, 10);

/** A show of 24 episodes: two seasons elsewhere, one entry here. MyAnimeList says 3, 14 and 15 are filler. */
function show(
  options: { offline?: boolean; malLast?: number; shared?: boolean; found?: any } = {},
) {
  const asked = { mal: 0, identity: 0, entry: 0 };
  const store = new Map<string, string>();
  const localStorage = {
    getItem: (key: string) => store.get(key) ?? null,
    setItem: (key: string, value: string) => void store.set(key, value),
  };
  const last = options.malLast ?? 24;
  const marks = load(
    "src/lib/anime-filler-marks.ts",
    {
      "./anime-fillers": { fillerList: async () => ({ fillers: [], t: 0 }) },
      "./providers/anime-catalog-client": {
        animeCatalogRequest: async () => {
          asked.mal++;
          if (options.offline) throw new Error("offline");
          return {
            data: Array.from({ length: last }, (_, i) => ({
              mal_id: i + 1,
              aired: day(i + 1),
              filler: [3, 14, 15].includes(i + 1),
            })),
            pagination: { has_next_page: false },
          };
        },
      },
    },
    { localStorage },
  );
  const { fillerOf } = load("src/lib/anime-entry-filler.ts", {
    "./anime-filler-marks": marks,
    "./providers/anime-kitsu-addon": {
      animeKitsuMeta: async () => {
        asked.entry++;
        if (options.offline) throw new Error("offline");
        return {
          id: "kitsu:7",
          videos: Array.from({ length: 24 }, (_, i) => ({
            id: `kitsu:7:${i + 1}`,
            season: 1,
            episode: i + 1,
            title: "",
            released: options.shared ? day(1) : day(i + 1),
          })),
        };
      },
    },
    "./providers/anime-episode-build": build,
    "./providers/anime-mapping": {
      animeMappingByKitsu: async () => null,
      kitsuToMal: async () => 70,
    },
    "./providers/kitsu": {
      kitsuEpisodes: async () =>
        Array.from({ length: 24 }, (_, i) => ({
          id: i + 1,
          number: i + 1,
          seasonNumber: 1,
          title: "",
          synopsis: "",
          thumbnail: null,
          airdate: day(i + 1),
          length: 24,
        })),
    },
    "./streams/anime-identity": {
      resolveAnimeIdentity: async (_meta: string, _imdb: string | null, ep: PlayEpisode) => {
        asked.identity++;
        if (options.found !== undefined) return options.found;
        const number = (ep.season - 1) * 12 + ep.episode;
        return { streamId: `kitsu:7:${number}`, kitsuId: 7, number };
      },
    },
  });
  return { fillerOf, asked };
}

const own = (number: number, more: Partial<PlayEpisode> = {}): PlayEpisode => ({
  season: 1,
  episode: number,
  airDate: day(number),
  kitsuStreamId: `kitsu:7:${number}`,
  ...more,
});
const other = (
  season: number,
  episode: number,
  shown = (season - 1) * 12 + episode,
): PlayEpisode => ({
  season,
  episode,
  airDate: day(shown),
});

test("only the episodes in the list are given, yet the whole season decides", async () => {
  const { fillerOf, asked } = show();
  // The panel shows the second season elsewhere: E2 there is number 14 here.
  const list = [13, 14, 15, 16].map((n) => own(n, { imdbSeason: 2, imdbEpisode: n - 12 }));
  assert.deepEqual(
    [...(await fillerOf("kitsu:7", list))],
    [
      [1, "filler"],
      [2, "filler"],
    ],
  );
  assert.equal(asked.identity, 0);
  await fillerOf("kitsu:7", [own(3)]);
  assert.deepEqual([asked.mal, asked.entry], [1, 1], "one lookup for the show");
});

test("a season and number of another list count only with the same day", async () => {
  const { fillerOf } = show();
  assert.deepEqual(
    [...(await fillerOf("tt1", [other(1, 3), other(2, 2), other(2, 4), other(2, 3, 16)]))],
    [
      [0, "filler"],
      [1, "filler"],
    ],
  );
  const undated = { season: 1, episode: 3 };
  assert.equal((await fillerOf("tt1", [undated])).size, 0, "no day, no mark");
});

test("a place taken from another numbering is not believed when the day differs", async () => {
  const { fillerOf } = show();
  assert.equal((await fillerOf("kitsu:7", [own(3, { airDate: day(20) })])).size, 0);
  assert.equal((await fillerOf("kitsu:7", [own(3, { airDate: undefined })])).size, 1);
});

test("specials, a list of another length and no internet give no mark and no error", async () => {
  assert.equal((await show().fillerOf("kitsu:7", [own(3, { season: 0 })])).size, 0);
  assert.equal((await show({ malLast: 60 }).fillerOf("kitsu:7", [own(3)])).size, 0);
  assert.equal((await show({ offline: true }).fillerOf("kitsu:7", [own(3)])).size, 0);
});

test("a show that isn't on the lists is not asked for once per episode", async () => {
  const { fillerOf, asked } = show({ found: null });
  await fillerOf(
    "tt1",
    Array.from({ length: 80 }, (_, i) => other(1, i + 1)),
  );
  assert.equal(asked.identity, 3);
});

function hook(fillerOf: any) {
  return hookHarness("src/lib/use-episode-filler.ts", "useEpisodeFiller", {
    "./anime-id": {
      isAnimeMeta: (meta: any) => /^kitsu:/.test(meta.id),
    },
    "./anime-entry-filler": { fillerOf },
  });
}

test("a film or an ordinary series is never asked about; an anime waits without a mark", async () => {
  const asked: string[] = [];
  const h = hook(async (id: string) => {
    asked.push(id);
    return new Map([[0, "filler"]]);
  });
  const series: any = { id: "tt9", type: "series" };
  const anime: any = { id: "kitsu:7", type: "series" };
  const plain = { season: 1, episode: 1 };
  const items = [
    { meta: series, episode: plain },
    { meta: anime, episode: own(3) },
    { meta: { id: "tt8" } },
  ];
  let mark = h.render(items, { on: true });
  assert.equal(mark(series, plain), undefined);
  assert.equal(mark(anime, own(3)), null);
  await new Promise((done) => setTimeout(done, 5));
  mark = h.render(items, { on: true });
  assert.equal(mark(anime, own(3)), "filler");
  assert.equal(mark(anime, own(4)), null);
  assert.deepEqual(asked, ["kitsu:7"]);
});

test("a closed panel asks nothing", () => {
  let asked = 0;
  const h = hook(async () => (asked++, new Map()));
  h.render([{ meta: { id: "kitsu:7" }, episode: own(3) }], { on: false });
  assert.equal(asked, 0);
});

const t = (text: string, values: Record<string, any> = {}) =>
  text.replace(/\{(\w+)\}/g, (_, name) => String(values[name]));
const i18n = { useT: () => t };
const badges = load("src/views/detail/badges.tsx", { "@/lib/i18n": i18n });
const words = (html: string) =>
  html
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ")
    .trim();

function row(props: any) {
  const { EpisodeRow } = load(
    "src/components/player/episode-panel/episode-row.tsx",
    {
      "@/lib/i18n": i18n,
      "@/lib/settings": { useSettings: () => ({ settings: {} }) },
      "@/lib/spoilers": { SPOILER_TEXT_CLASS: "HIDDEN", SPOILER_THUMB_CLASS: "HIDDEN" },
      "@/views/detail/badges": badges,
      "./download-action": { episodeDownloadAction: () => null },
      "./use-episode-download": { useEpisodeDownload: () => null },
      "@/lib/dates": { localDate: (d: string) => new Date(d) },
    },
    {},
    true,
  );
  return renderToStaticMarkup(
    <EpisodeRow episode={{ name: "Sea", ...own(3) }} expanded={false} {...props} />,
  );
}

test("the panel's row says Filler or Partly filler, outside what the spoiler setting hides", () => {
  const html = row({ filler: "filler", spoiler: { title: true, thumb: true } });
  assert.match(words(html), /\bFiller\b/);
  assert.match(words(row({ filler: "mixed" })), /Partly filler/);
  assert.match(html, /HIDDEN">Sea<\/p>/);
  assert.doesNotMatch(/HIDDEN">([^<]*)</.exec(html)![1], /Filler/);
  assert.doesNotMatch(words(row({ filler: null })), /filler/i);
});

test("the row has its line before the mark comes, so it never grows", () => {
  const line = /h-\[18px\]/;
  const bare = { episode: { season: 1, episode: 3 } };
  assert.match(row({ ...bare, filler: null }), line);
  assert.match(row({ ...bare, filler: "filler" }), line);
  assert.doesNotMatch(row(bare), line, "a series without a date keeps its row as it was");
});

test("the card for the next episode carries the mark", () => {
  const { SkipPill } = load(
    "src/components/player/skip-pill.tsx",
    { "@/lib/i18n": i18n, "@/views/detail/badges": badges },
    {},
    true,
  );
  const card = (nextEpFiller: any) =>
    words(
      renderToStaticMarkup(
        <SkipPill
          engine="mpv"
          segment={{ kind: "outro", startSec: 0, endSec: 100, source: "chapters" }}
          hasNextEp
          nextEp={own(3)}
          remainingSec={9}
          leadSec={15}
          visible
          nextEpFiller={nextEpFiller}
        />,
      ),
    );
  assert.match(card("filler"), /Filler/);
  assert.match(card("mixed"), /Partly filler/);
  assert.doesNotMatch(card(null), /filler/i);
});

test("every list of episodes in the player asks the one source", () => {
  for (const file of [
    "src/components/player/episode-panel/index.tsx",
    "src/components/player/episode-panel/queue-up-next.tsx",
    "src/components/player/cast-modal/episode-picker.tsx",
    "src/components/player/cast-modal/queue-panel.tsx",
    "src/views/player.tsx",
  ])
    assert.match(readFileSync(file, "utf8"), /useEpisodeFiller\(/, file);
});
