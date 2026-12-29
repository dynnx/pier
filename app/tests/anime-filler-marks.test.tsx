import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import ts from "typescript";
import type { KitsuEpisode } from "../src/lib/providers/kitsu.ts";

function load(path: string, mocks: Record<string, unknown>, globals: Record<string, unknown> = {}) {
  const code = ts.transpileModule(readFileSync(new URL(`../${path}`, import.meta.url), "utf8"), {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
      jsx: ts.JsxEmit.ReactJSX,
    },
  }).outputText;
  const exports: any = {};
  const names = Object.keys(globals);
  new Function("require", "exports", ...names, code)(
    (id: string) => {
      if (id === "react/jsx-runtime") return jsx;
      if (id === "react") return React;
      assert.ok(id in mocks, `Unexpected dependency: ${id}`);
      return mocks[id];
    },
    exports,
    ...names.map((name) => globals[name]),
  );
  return exports;
}
const jsx = await import("react/jsx-runtime");

type Row = { mal_id: number; aired: string | null; filler?: boolean };
const day = (n: number) => new Date(Date.UTC(2015, 0, 1 + n * 7)).toISOString();
const row = (n: number, filler = false, aired: string | null = day(n)): Row => ({
  mal_id: n,
  aired,
  filler,
});
const ep = (number: number, more: Partial<KitsuEpisode> = {}): KitsuEpisode =>
  ({ id: number, number, seasonNumber: 1, title: "", airdate: day(number).slice(0, 10), ...more }) as KitsuEpisode;
const run = (count: number, more: (n: number) => Partial<KitsuEpisode> = () => ({})) =>
  Array.from({ length: count }, (_, i) => ep(i + 1, more(i + 1)));

function store() {
  const data = new Map<string, string>();
  return {
    data,
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => void data.set(key, value),
  };
}

function marks(options: {
  mal?: Row[] | Error | (() => Row[]);
  list?: { fillers: number[]; mixed?: number[]; last?: number; t: number };
  localStorage?: ReturnType<typeof store>;
}) {
  const asked = { mal: [] as string[], list: 0 };
  const { markFiller } = load(
    "src/lib/anime-filler-marks.ts",
    {
      "./anime-fillers": {
        fillerList: async () => {
          asked.list++;
          return options.list ?? { fillers: [], t: 0 };
        },
      },
      "./providers/anime-catalog-client": {
        animeCatalogRequest: async (path: string) => {
          asked.mal.push(path);
          const mal = typeof options.mal === "function" ? options.mal() : options.mal;
          if (mal instanceof Error) throw mal;
          const page = Number(/page=(\d+)/.exec(path)?.[1]);
          const rows = mal ?? [];
          return {
            data: rows.slice((page - 1) * 100, page * 100),
            pagination: { has_next_page: rows.length > page * 100 },
          };
        },
      },
    },
    { localStorage: options.localStorage ?? store() },
  );
  return { markFiller, asked };
}
const filler = (eps: KitsuEpisode[]) => eps.filter((e) => e.filler).map((e) => e.number);
const mixed = (eps: KitsuEpisode[]) => eps.filter((e) => e.fillerMixed).map((e) => e.number);

test("filler comes from MyAnimeList's list of the season, over more than one page", async () => {
  const { markFiller, asked } = marks({
    mal: Array.from({ length: 170 }, (_, i) => row(i + 1, [3, 68, 131].includes(i + 1))),
  });
  const eps = run(170);
  await markFiller(eps, 34572);
  assert.deepEqual(filler(eps), [3, 68, 131]);
  assert.equal(asked.mal.length, 2);
  assert.equal(asked.list, 0, "the second site isn't asked when the first knows");
});

test("what the episodes' own source marked is kept and nothing is asked", async () => {
  const { markFiller, asked } = marks({ mal: [row(1, true), row(2)] });
  const eps = run(2, (n) => (n === 2 ? { filler: true } : {}));
  await markFiller(eps, 1);
  assert.deepEqual(filler(eps), [2]);
  assert.deepEqual(asked, { mal: [], list: 0 });
});

test("a special is never marked, not even one the source marked", async () => {
  const { markFiller } = marks({ mal: Array.from({ length: 12 }, (_, i) => row(i + 1, i === 0)) });
  const eps = [ep(1, { seasonNumber: 0, filler: true }), ...run(12)];
  await markFiller(eps, 1);
  assert.equal(eps[0].filler, undefined);
  assert.deepEqual(filler(eps), [1]);
});

test("a list of another length than the season gives no marks", async () => {
  const { markFiller, asked } = marks({
    mal: Array.from({ length: 50 }, (_, i) => row(i + 1, i < 20)),
  });
  const eps = run(12);
  await markFiller(eps, 1);
  assert.deepEqual(filler(eps), []);
  assert.equal(asked.list, 0);
});

test("a season that still runs counts only what was shown", async () => {
  const { markFiller } = marks({ mal: [row(1), row(2, true), row(3)] });
  const eps = run(12, (n) => (n > 3 ? { airdate: n === 4 ? "2999-01-01" : null } : {}));
  await markFiller(eps, 1);
  assert.deepEqual(filler(eps), [2]);
});

test("a number shown on another day there is another episode", async () => {
  const { markFiller } = marks({
    mal: [row(1), row(2, true), row(3, true, day(30)), row(4, true, null)],
  });
  const eps = run(4);
  await markFiller(eps, 1);
  assert.deepEqual(filler(eps), [2, 4]);
});

test("without internet nothing is guessed, and the list from before still holds", async () => {
  const localStorage = store();
  const first = marks({ mal: [row(1), row(2, true)], localStorage });
  await first.markFiller(run(2), 7);
  const key = [...localStorage.data.keys()][0];
  const kept = JSON.parse(localStorage.data.get(key)!);
  kept[7].until = 0;
  localStorage.data.set(key, JSON.stringify(kept));

  const later = marks({ mal: new Error("offline"), localStorage });
  const eps = run(2);
  await later.markFiller(eps, 7);
  assert.deepEqual(filler(eps), [2]);

  const unknown = run(2);
  await later.markFiller(unknown, 8);
  assert.deepEqual(filler(unknown), []);
  assert.equal(later.asked.list, 0, "not reached isn't the same as having no list");
});

test("a list is asked for once, then kept", async () => {
  const localStorage = store();
  const first = marks({ mal: [row(1), row(2, true)], localStorage });
  await Promise.all([first.markFiller(run(2), 7), first.markFiller(run(2), 7)]);
  assert.equal(first.asked.mal.length, 1);
  const again = marks({ mal: [], localStorage });
  const eps = run(2);
  await again.markFiller(eps, 7);
  assert.deepEqual(filler(eps), [2]);
  assert.equal(again.asked.mal.length, 0);
});

test("the second site: a season with the same length uses its own numbers", async () => {
  const { markFiller } = marks({ mal: [], list: { fillers: [2], mixed: [3], last: 12, t: 1 } });
  const eps = run(12, (n) => ({ absoluteNumber: n + 24 }));
  await markFiller(eps, 1);
  assert.deepEqual(filler(eps), [2]);
  assert.deepEqual(mixed(eps), [3]);
});

test("the second site: a later season of a longer list uses the show's own count", async () => {
  const list = { fillers: [2, 26], mixed: [27], last: 80, t: 1 };
  const eps = run(12, (n) => ({ absoluteNumber: n + 24 }));
  await marks({ mal: [], list }).markFiller(eps, 1);
  assert.deepEqual([filler(eps), mixed(eps)], [[2], [3]]);

  const unsure = run(12);
  await marks({ mal: [], list }).markFiller(unsure, 1);
  assert.deepEqual([filler(unsure), mixed(unsure)], [[], []], "no count over the show: no mark");
});

// ---- animefillerlist.com itself ----

const page = `<div class="filler"><span class="Label">Filler Episodes:</span><span class="Episodes"><a>29</a>, <a>123-125</a></span></div>
<div class="mixed_canon/filler"><span class="Label">Mixed Canon/Filler Episodes:</span><span class="Episodes"><a>2</a>, <a>8-9</a></span></div>
<tr id="eps-1"></tr><tr id="eps-170"></tr>`;

function site(localStorage: ReturnType<typeof store>, answer: () => string | null) {
  const source = readFileSync(new URL("../src/lib/anime-fillers.ts", import.meta.url), "utf8");
  const deps = [...source.matchAll(/from "([^"]+)"/g)].map((m) => m[1]);
  const mocks: Record<string, unknown> = {};
  const get = async () => {
    const html = answer();
    return { ok: html !== null, status: html ? 200 : 404, text: async () => html ?? "" };
  };
  const data = { data: { title: "Black Clover", title_english: "Black Clover", titles: [], year: 2017 } };
  for (const dep of deps)
    mocks[dep] = { safeFetch: get, animeCatalogRequest: async () => data };
  return load("src/lib/anime-fillers.ts", mocks, {
    localStorage,
    fetch: get,
    setTimeout: (done: () => void) => setImmediate(done),
  });
}

test("the page gives filler, partly filler and its last number", async () => {
  const { fillerList, fillerEpisodes } = site(store(), () => page);
  const list = await fillerList(34572);
  assert.deepEqual(list.fillers, [29, 123, 124, 125]);
  assert.deepEqual(list.mixed, [2, 8, 9]);
  assert.equal(list.last, 170);
  assert.deepEqual([...(await fillerEpisodes(34572))], [29, 123, 124, 125]);
});

test("a failed second try doesn't throw a good list away", async () => {
  const localStorage = store();
  await site(localStorage, () => page).fillerList(34572);
  const [key] = localStorage.data.keys();
  const kept = JSON.parse(localStorage.data.get(key)!);
  kept[34572].t = 0;
  localStorage.data.set(key, JSON.stringify(kept));
  const set = await site(localStorage, () => null).fillerEpisodes(34572);
  assert.deepEqual([...set], [29, 123, 124, 125]);
});

// ---- the marks on the page ----

const t = (key: string, vars: Record<string, unknown> = {}) =>
  key.replace(/\{(\w+)\}/g, (_, name) => String(vars[name]));
const badges = load("src/views/detail/badges.tsx", {
  "lucide-react": {},
  "@/lib/i18n": { useT: () => t },
});
const { EpisodeNumbers } = load("src/views/detail/anime-source/episode-numbers.tsx", {
  "@/lib/i18n": { useT: () => t },
  "../badges": badges,
});
const grid = (episodes: KitsuEpisode[]) =>
  renderToStaticMarkup(
    React.createElement(EpisodeNumbers, {
      episodes,
      chosen: 1,
      onChoose() {},
      progressFor: () => ({ ratio: 0, watched: false }),
    }),
  );

test("the number grid tells filler and partly filler by word and shape", () => {
  const html = grid(run(3, (n) => (n === 2 ? { filler: true } : n === 3 ? { fillerMixed: true } : {})));
  assert.match(html, /title="Filler"/);
  assert.match(html, /title="Partly filler"/);
  assert.match(html, /aria-label="2\. Episode 2, Filler"/);
  assert.equal(html.match(/data-filler-dot="filler"/g)?.length, 2, "one in the grid, one explained");
  assert.equal(html.match(/data-filler-dot="mixed"/g)?.length, 2);
  assert.match(html, /data-filler-legend/);
  assert.match(html, /<span style="color:oklch\(from var\(--color-ink\)[^"]*">2<\/span>/);
});

test("on the chosen number the mark takes the colour that shows there", () => {
  const html = grid(run(1, () => ({ filler: true })));
  assert.match(html, /absolute[^>]*style="color:oklch\(from var\(--color-canvas\)/);
});

test("a show without filler looks as before", () => {
  const html = grid(run(3));
  assert.doesNotMatch(html, /filler/i);
  assert.match(html, /^<ul/);
});

test("the list says which of the two it is", () => {
  assert.match(renderToStaticMarkup(React.createElement(badges.FillerBadge)), />Filler</);
  assert.match(
    renderToStaticMarkup(React.createElement(badges.FillerBadge, { mixed: true })),
    />Partly filler</,
  );
});
