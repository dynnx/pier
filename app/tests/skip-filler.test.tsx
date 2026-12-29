// "Skip filler episodes": the rule itself, the player's next episode, the queue and Play.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test, { after, beforeEach } from "node:test";
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import * as jsx from "react/jsx-runtime";
import ts from "typescript";
import "./helpers/two-people.tsx";
import { selectQueueEpisode } from "../src/lib/queue-episode.ts";

const hour = 3_600_000;
after(() => setTimeout(() => process.exit(), 100));

function load(path: string, mocks: Record<string, any>) {
  const code = ts.transpileModule(readFileSync(new URL(`../${path}`, import.meta.url), "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const out: any = {};
  new Function("require", "exports", code)((id: string) => {
    if (id === "react") return React;
    if (id === "react/jsx-runtime") return jsx;
    if (id in mocks) return mocks[id];
    throw new Error(`Unexpected dependency: ${id}`);
  }, out);
  return out;
}

const marks = new Map<string, string>();
let answer: () => Promise<void> = async () => {};
let asked = 0;
const fillerOf = async (id: string, eps: any[]) => {
  asked++;
  await answer();
  const mark = marks.get(`${id}:${eps[0].season}:${eps[0].episode}`);
  return new Map(mark ? [[0, mark]] : []);
};
const rule = load("src/lib/skip-filler.ts", {
  "./anime-entry-filler": { fillerOf },
  "./anime-id": { isAnimeMeta: (m: any) => /^kitsu:/.test(m.id) },
});
const ep = (episode: number, season = 1, more = {}) => ({ season, episode, ...more });
const filler = (id: string, ...eps: any[]) => {
  for (const e of eps) marks.set(`${id}:${e.season}:${e.episode}`, "filler");
};
beforeEach(() => {
  marks.clear();
  rule.forgetFiller();
  answer = async () => {};
  asked = 0;
});

const list = [1, 2, 3, 4, 5].map((n) => ep(n));
const after1 = (skip?: any) => list.find((e) => e.episode > 1 && !skip?.(e.season, e.episode));
const found = async (id: string, pick: any, anime = false) => {
  await rule.findFillerSoon({ id, anime }, pick);
  return pick(rule.knownFiller(id));
};

test("goes past filler to the story, and only past real filler", async () => {
  filler("kitsu:1", ep(2), ep(3));
  marks.set("kitsu:1:1:4", "mixed");
  assert.equal((await found("kitsu:1", after1)).episode, 4);
  assert.equal((await found("kitsu:2", after1)).episode, 2, "another show is not touched");
});

test("only filler left leaves nothing", async () => {
  filler("kitsu:1", ...list);
  assert.equal(await found("kitsu:1", after1), undefined);
});

test("a show that is no anime is never asked about", async () => {
  filler("tt1", ep(2));
  assert.equal((await found("tt1", after1)).episode, 2);
  assert.equal(asked, 0);
  assert.equal((await found("tt1", after1, true)).episode, 3);
});

test("a pick that stays where it is comes to an end", async () => {
  filler("kitsu:1", ep(2));
  assert.equal((await found("kitsu:1", () => ep(2))).episode, 2);
});

test("offline: the plain next one, at once", async () => {
  filler("kitsu:1", ep(2));
  answer = async () => {
    throw new Error("offline");
  };
  assert.equal((await found("kitsu:1", after1)).episode, 2);
});

test("a slow answer is waited for about a second, once, and told later", async () => {
  filler("kitsu:1", ep(2));
  let open = () => {};
  const gate = new Promise<void>((done) => (open = done));
  answer = () => gate;
  const before = rule.fillerFoundVersion();
  let t = Date.now();
  assert.equal((await found("kitsu:1", after1)).episode, 2);
  assert.ok(Date.now() - t >= 900 && Date.now() - t < 1600);
  t = Date.now();
  await found("kitsu:1", after1);
  assert.ok(Date.now() - t < 500, "not waited for again");
  open();
  await new Promise((done) => setTimeout(done, 20));
  assert.ok(rule.fillerFoundVersion() > before);
  assert.equal((await found("kitsu:1", after1)).episode, 3);
});

test("the queue's next episode goes past filler, not past the one in progress", () => {
  const skip = (_s: number, e: number) => e === 2 || e === 3;
  const pick = (progress: any, skipping: any) =>
    selectQueueEpisode({
      episodes: list as any,
      progress,
      isWatched: (_s: number, e: number) => e === 1,
      skip: skipping,
    } as any);
  const number = (picked: any) => picked?.episode?.episode ?? picked?.episode;
  assert.equal(number(pick(null, undefined)), 2);
  assert.equal(number(pick(null, skip)), 4);
});

// The player.
const adjacentCalls: any[] = [];
let shows: Record<string, any[]> = {};
let sequel: Record<string, string> = {};
const seriesEpisodes = {
  fetchAdjacentEpisodes: async (meta: any, cur: any, opts: any) => {
    adjacentCalls.push(opts);
    const eps = shows[meta.id];
    const at = eps.findIndex((e) => e.season === cur.season && e.episode === cur.episode);
    const next = eps.slice(at + 1).find((e) => !opts.skip?.(e.season, e.episode)) ?? null;
    const prev = eps[at - 1] ?? null;
    const other = sequel[meta.id];
    if (next || !other) return { prev, next };
    const first = shows[other].find((e) => !opts.skip?.(e.season, e.episode, other)) ?? null;
    return {
      prev,
      next: first && { ...first, sourceMetaId: other },
      nextMeta: { id: other, type: "series", name: other },
    };
  },
};
const { useEpisodeNavigation } = load("src/views/player/hooks/use-episode-navigation.ts", {
  "@/lib/cinemeta": {
    isAddonNativeMeta: (m: any) => !!m.native,
    sortedAddonVideos: (v: any) => v,
  },
  "@/lib/series-episodes": seriesEpisodes,
  "@/lib/hidden-episodes": { isEpisodeHidden: () => false },
  "@/lib/skip-filler": rule,
  "@/lib/local-library": { localShowEpisodes: () => [], findLocalEpisode: () => null },
  "@/lib/local-library/to-play": { filesAround: () => ({}), numbersOnFile: () => null },
  "@/lib/player/local-url": { isLocalUrl: () => false },
  "@/lib/download/completed-episode-source": { completedEpisodeSource: async () => null },
  "@/lib/streams/source-kinds": { skipsLocalAfter: () => false },
  "@/lib/download/downloads-store": { completedDownloadFor: async () => null },
  "@/lib/download/player-src": {},
  "@/views/library/local-tab/show-group": {},
});

async function player(settings: any, src: any = {}, room = { inRoom: false, isHost: false }) {
  let nav: any;
  const opened: any[] = [];
  const full = {
    meta: { id: "kitsu:1", type: "series" },
    url: "https://x",
    episode: ep(1),
    ...src,
  };
  function Watching({ on }: { on: any }) {
    nav = useEpisodeNavigation({
      ...{ src: full, settings: on, debrids: [], authKey: null, ...room },
      ...{ sendInvite() {}, claimHost() {}, replacePlayerSrc() {} },
      openPicker: (meta: any, episode: any) => opened.push([meta.id, episode.episode]),
    });
    return null;
  }
  const root = createRoot(document.createElement("div"));
  const set = (on: any) =>
    act(async () => {
      root.render(<Watching on={on} />);
      await new Promise((done) => setTimeout(done, 30));
    });
  await set(settings);
  return { nav: () => nav, set, opened, close: () => act(() => root.unmount()) };
}
const on = { skipFiller: true };

test("player: Next names and opens the next episode of the story; Previous stays", async () => {
  shows = { "kitsu:1": list };
  filler("kitsu:1", ep(1), ep(3), ep(4));
  const p = await player(on, { episode: ep(2) });
  assert.equal(p.nav().adjacent.next.episode, 5);
  assert.equal(p.nav().adjacent.prev.episode, 1);
  await act(async () => p.nav().goToEpisode(p.nav().adjacent.next));
  assert.deepEqual(p.opened, [["kitsu:1", 5]]);
  await act(async () => p.nav().goToEpisode(ep(3)));
  assert.deepEqual(p.opened[1], ["kitsu:1", 3], "picked by hand, it plays");
  await p.set({ skipFiller: false });
  assert.equal(p.nav().adjacent.next.episode, 3, "switched off while playing");
  await p.close();
});

test("player, off: one lookup with what it always asked, and no question about filler", async () => {
  shows = { "kitsu:1": list };
  filler("kitsu:1", ep(2));
  adjacentCalls.length = 0;
  const p = await player({ skipFiller: false });
  assert.equal(p.nav().adjacent.next.episode, 2);
  assert.equal(adjacentCalls.length, 1);
  assert.equal(adjacentCalls[0].skip, undefined);
  assert.equal("pastSkippedSeasons" in adjacentCalls[0], false);
  assert.equal(asked, 0);
  await p.close();
});

test("player: into the next part, whose first episodes are filler too", async () => {
  shows = { "kitsu:1": [ep(1), ep(2)], "kitsu:9": [ep(1), ep(2), ep(3)] };
  sequel = { "kitsu:1": "kitsu:9" };
  filler("kitsu:1", ep(2));
  filler("kitsu:9", ep(1));
  const p = await player(on);
  assert.equal(p.nav().adjacent.next.episode, 2);
  assert.equal(p.nav().adjacent.nextMeta?.id, "kitsu:9");
  await p.close();
  sequel = {};
});

test("player: until the marks are there the plain next one stands", async () => {
  shows = { "kitsu:1": list };
  filler("kitsu:1", ep(2));
  let open = () => {};
  const gate = new Promise<void>((done) => (open = done));
  answer = () => gate;
  const p = await player(on);
  assert.equal(p.nav().adjacent.next.episode, 2);
  open();
  await p.set(on);
  assert.equal(p.nav().adjacent.next.episode, 3);
  await p.close();
});

test("player: only filler left is no next episode", async () => {
  shows = { "kitsu:1": list };
  filler("kitsu:1", ...list);
  const p = await player(on);
  assert.equal(p.nav().adjacent.next, null);
  await p.close();
});

test("Watch Together: a guest's own switch does nothing, the host's does", async () => {
  shows = { "kitsu:1": list };
  filler("kitsu:1", ep(2));
  const guest = await player(on, {}, { inRoom: true, isHost: false });
  assert.equal(guest.nav().adjacent.next.episode, 2);
  await guest.close();
  const host = await player(on, {}, { inRoom: true, isHost: true });
  assert.equal(host.nav().adjacent.next.episode, 3);
  await host.close();
});

// Play in the TV mode.
test("Play goes past filler that was only noted as next, and resumes one that was begun", async () => {
  const { saveLocalCw, forgetLocalCw } = await import("../src/lib/local-cw");
  const { bpSavedPlace } = await import("../src/views/big-picture/detail/bp-saved-place");
  const show: any = {
    ...{ id: "tt100", type: "series", name: "Show" },
    videos: list.map((e) => ({ ...e, id: `tt100:1:${e.episode}`, released: "2020-01-01" })),
  };
  const skip = (_s: number, e: number) => e === 2 || e === 3;
  const at = (episode: number, positionMs: number, skipping?: any) => {
    localStorage.clear();
    forgetLocalCw();
    const card = { id: "tt100", type: "series", name: "Show", season: 1, episode, positionMs };
    saveLocalCw({ ...card, durationMs: hour, t: Date.now() } as any);
    return bpSavedPlace(show, "tt100", null, null, undefined, skipping)?.state?.episode;
  };
  assert.equal(at(2, 0, skip), 4);
  assert.equal(at(2, 0), 2, "off");
  assert.equal(at(2, 600_000, skip), 2, "begun");
  const account = (timeOffset: number): any => ({
    ...{ _id: "tt100", type: "series", name: "Show", _mtime: new Date().toISOString() },
    state: { season: 1, episode: 2, timeOffset, duration: hour },
  });
  const all = () => true;
  assert.equal(at(2, 0, all), 2, "nothing after it: not back to the first episode");
  localStorage.clear();
  forgetLocalCw();
  const play = (item: any, s?: any) => bpSavedPlace(show, "tt100", null, item, undefined, s);
  assert.equal(play(account(1), skip)?.state?.episode, 4);
  assert.equal(play(account(1))?.state?.episode, 2);
  assert.equal(play(account(600_000), skip)?.state?.episode, 2);
});

test("anime page: what comes next goes past filler, but not past one that was begun", async () => {
  const module = "../src/views/detail/anime-episodes/use-anime-progress-map";
  const { useAnimeProgressMap } = await import(module);
  const { DEFAULT_SETTINGS } = (await import("../src/lib/settings/defaults")) as any;
  const { setManualWatched } = (await import("../src/lib/manual-watched")) as any;
  const { saveResumeMs } = (await import("../src/lib/resume")) as any;
  localStorage.clear();
  const id = "kitsu:77";
  const row = (number: number, more = {}) =>
    ({
      ...{ id: number, number, seasonNumber: 1, length: 24, airdate: "2020-01-01" },
      ...more,
    }) as any;
  const rows = [row(1), row(2, { filler: true }), row(3, { fillerMixed: true })];
  setManualWatched?.(id, 1, 1, true);
  const none = new Set<string>();
  const next = async (skipFiller: boolean) => {
    let out: any;
    function Page() {
      out = useAnimeProgressMap({
        ...{ episodes: rows, displayEpisodes: rows, metaId: id, traktWatched: none },
        ...{ mwVersion: 0, settings: { ...DEFAULT_SETTINGS, skipFiller } },
        anilistWatched: new Set(["1:1", "1"]),
      } as any);
      return null;
    }
    const root = createRoot(document.createElement("div"));
    await act(async () => root.render(<Page />));
    await act(() => root.unmount());
    return [out.progressFor(rows[0]).watched, out.nextUpNum];
  };
  assert.deepEqual(await next(false), [true, 2]);
  assert.deepEqual(await next(true), [true, 3]);
  saveResumeMs(id, 600_000, 1, 2, 1_440_000);
  assert.deepEqual(await next(true), [true, 2]);
});

test("the switch is off to begin with, kept with the others and synced", async () => {
  const { DEFAULT_SETTINGS } = (await import("../src/lib/settings/defaults")) as any;
  if (DEFAULT_SETTINGS) assert.equal(DEFAULT_SETTINGS.skipFiller, false);
  assert.match(readFileSync("src/lib/settings/defaults.ts", "utf8"), /skipFiller: false/);
  assert.match(
    readFileSync("src/lib/tv-link/sync-lines.ts", "utf8"),
    /pref\("pref\|skipFiller", "skipFiller", false\)/,
  );
});
