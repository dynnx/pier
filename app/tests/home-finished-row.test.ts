import "./_localstorage-stub.ts";
import assert from "node:assert/strict";
import { test } from "node:test";
import { flushPromises, hookHarness } from "./helpers/hook-harness";
import * as finished from "../src/lib/home-finished";

const watch = (n: number, from = 0) =>
  Array.from({ length: n }, (_, i) => ({
    id: `tt${from + i}`,
    type: "movie",
    name: `Film ${from + i}`,
  }));
const book = (id: string, bookProgress: number, updatedAt: number) => ({
  ebook: { id, title: `Book ${id}`, authors: [] },
  resume: { bookProgress, updatedAt },
});

function setup(over: Record<string, any> = {}) {
  const state = {
    books: [book("a", 100, 2_000), book("b", 100, 1_000)] as any[],
    next: {} as Record<string, any>,
    asked: [] as string[],
    downvoted: new Set<string>(),
    ebook: true,
    pid: "p1",
    wait: null as Promise<void> | null,
    ...over,
  };
  const hook = hookHarness("src/views/home/hooks/use-finished-row.ts", "useFinishedRow", {
    "@/lib/anime-hide": { useHideAnimeRows: (rows: any) => rows },
    "@/lib/card-anime": { isCardAnimeId: (id: string) => id.startsWith("kitsu:") },
    "@/lib/cw-dismiss": { isCwDismissed: () => false },
    "@/lib/features/install": { useInstallFeatures: () => ({ ebook: state.ebook }) },
    "@/lib/feed/exclude": { buildExclusionSets: () => ({}), isExcluded: () => false },
    "@/lib/feed/preferences": {
      getDownvotedIds: () => state.downvoted,
      subscribePrefs: () => () => {},
    },
    "@/lib/feed/skipped": { isQueueItemHidden: (id: string) => id === "tt3" },
    "@/lib/home-defaults": { FINISHED_ROW: "because-you-finished" },
    "@/lib/home-finished": finished,
    "@/lib/home-next-up": {
      nextUp: async (thing: any) => {
        state.asked.push(thing.id);
        await state.wait;
        return state.next[thing.id] ?? { watch: [], reads: [] };
      },
      showFinished: async () => false,
    },
    "@/lib/i18n": { useT: () => over.t ?? t },
    "@/lib/manual-watched": {
      manualWatchedLibraryItems: () => [],
      manualWatchedVersion: () => 0,
      subscribeManualWatched: () => () => {},
    },
    "@/lib/manga/use-manga-catalogue": { useAnilistMangaLists: () => lists },
    "@/lib/manga/sources": { comicForSure: () => false },
    "@/lib/manga-progress": { useMangaProgressList: () => none },
    "@/lib/movie-watched": { isMovieWatchedLocal: () => false, useMovieWatchedIds: () => none },
    "@/lib/parental": { useTabLocked: () => false },
    "@/lib/playback-history": { playbackEntries: () => [] },
    "@/lib/profiles": { useProfiles: () => ({ activeId: state.pid }) },
    "@/lib/settings": { useSettings: () => settings },
    "@/lib/watched-flag": { isWatchedFlagged: () => false, useWatchedFlagIds: () => none },
    "./use-ebook-resumes": { useEBookResumes: () => state.books },
  });
  const watched = (meta: any) => meta.id === "tt0" || !!state.seen?.includes(meta.id);
  const render = async (more = {}) => {
    let out: any;
    for (let i = 0; i < 4; i++) {
      out = hook.render(none, none, { listed: true, wanted: true, active: true, watched, ...more });
      await flushPromises();
      await flushPromises();
      await new Promise((done) => setImmediate(done));
    }
    return out;
  };
  return { state, render, unmount: () => hook.unmount() };
}
const none: any[] = [];
const lists = { groups: [] };
const settings = { settings: { tmdbKey: "", hideContent: {} } };
const t = (key: string, vars?: any) => (vars ? `${key}:${vars.title}` : key);

test("the last finished thing that has something after it names the row", async () => {
  const { state, render, unmount } = setup({ next: { b: { watch: watch(8), reads: [] } } });
  const { row, taken, settled } = await render();
  assert.deepEqual(state.asked.slice(0, 2), ["a", "b"]);
  assert.equal(taken?.id, "b");
  assert.equal(settled, true);
  assert.match(row[0].name, /Book b$/);
  // Seen (tt0) and hidden (tt3) titles are left out.
  assert.deepEqual(
    row[0].metas.map((meta: any) => meta.id),
    ["tt1", "tt2", "tt4", "tt5", "tt6", "tt7"],
  );
  assert.equal(row[0].readFirst, true);
  unmount();
});

test("a hidden row asks nothing, and a child's Home does not have it", async () => {
  const { state, render, unmount } = setup({ next: { a: { watch: watch(8), reads: [] } } });
  const hidden = await render({ wanted: false });
  assert.equal(hidden.row.length, 1);
  assert.equal(hidden.row[0].metas.length, 0);
  assert.equal(hidden.settled, true);
  assert.deepEqual((await render({ wanted: false, listed: false })).row, []);
  assert.deepEqual(state.asked, []);
  unmount();
});

test("nothing found leaves an empty row and is tried again when Home opens again", async () => {
  const { state, render, unmount } = setup();
  const first = await render();
  assert.equal(first.row[0].metas.length + first.row[0].reads.length, 0);
  assert.equal(first.settled, true);
  const asked = state.asked.length;
  await render();
  assert.equal(state.asked.length, asked, "not asked again while Home is open");
  await render({ active: false });
  state.next.a = { watch: watch(8, 10), reads: [] };
  assert.equal((await render()).taken?.id, "a");
  unmount();
});

test("another profile never sees what the one before finished", async () => {
  const { state, render, unmount } = setup({ next: { a: { watch: watch(8), reads: [] } } });
  assert.equal((await render()).taken?.id, "a");
  state.pid = "p2";
  state.books = [book("c", 100, 3_000)];
  state.wait = new Promise(() => {});
  const other = await render();
  assert.equal(other.taken, null);
  assert.equal(other.settled, false, "the row above waits for the new answer");
  assert.equal(other.row[0].metas.length, 0);
  unmount();
});

test("when too little is left of a row, the next finished thing takes over", async () => {
  const { state, render, unmount } = setup({
    next: { a: { watch: watch(5, 10), reads: [] }, b: { watch: watch(8, 20), reads: [] } },
  });
  assert.equal((await render()).taken?.id, "a");
  state.seen = ["tt10", "tt11"];
  state.downvoted = new Set(["x"]);
  assert.equal((await render()).taken?.id, "b");
  unmount();
});

test("a slow or failing source is left out after a while", async () => {
  assert.equal(await finished.inTime(new Promise(() => {}), "other", 5), "other");
  assert.equal(await finished.inTime(Promise.reject(new Error("offline")), "other"), "other");
  assert.equal(await finished.inTime(Promise.resolve("own"), "other"), "own");
});
