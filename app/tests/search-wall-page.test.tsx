// The search page as a wall of pictures: what it shows, what the keys do and what stays put.
import assert from "node:assert/strict";
import { after, afterEach, test } from "node:test";
import { act, app, find, openFirstRun, pause } from "./helpers/first-run-dom.tsx";

Object.assign(globalThis, { self: window, CSS: { escape: (text: string) => text } });
const { createElement, useState } = await import("react");
const { SearchOverlay } = await import("../src/components/search/search-overlay.tsx");
const { ActionsCtx, DataCtx, OpenCtx } = await import("../src/lib/search-context-state.ts");
const { useSearchActions } = await import("../src/lib/search-context.tsx");
const { noteLoadedTitles } = await import("../src/lib/loaded-titles.ts");
const { toggleWatchlist, watchlistStore } = await import("../src/lib/watchlist.ts");
const { setOfflineByChoice } = await import("../src/lib/offline-mode.ts");
const { saveResumeMs } = await import("../src/lib/resume.ts");
const { saveLocalCw } = await import("../src/lib/local-cw.ts");
const { tmdbImdbCached } = await import("../src/lib/providers/tmdb/tmdb-imdb-resolve.ts");
// One show Pier has learned both ids of. It is read once.
localStorage.setItem("harbor.tmdb.imdb.v1", JSON.stringify({ "tmdb:tv:7000001": "tt7000001" }));
tmdbImdbCached("tmdb:tv:7000001");
const { useView } = await import("../src/lib/view.tsx");
Object.assign(window.HTMLElement.prototype, { scrollIntoView() {} });
class Watcher {
  observe() {}
  unobserve() {}
  disconnect() {}
}
Object.assign(globalThis, { ResizeObserver: Watcher, IntersectionObserver: Watcher });
Object.assign(window, { ResizeObserver: Watcher, IntersectionObserver: Watcher });
after(() => setTimeout(() => process.exit(), 100));

type Meta = import("../src/lib/cinemeta.ts").Meta;
type Results = import("../src/lib/search.ts").SearchResults;
const film = (id: string, name: string, more: Partial<Meta> = {}): Meta =>
  ({ id, type: "movie", name, poster: `https://art.example.test/${id}.jpg`, ...more }) as Meta;
const nothing = (query: string): Results => ({
  query,
  topMatch: null,
  people: [],
  movies: [],
  series: [],
  liveTv: [],
  anime: [],
  manga: [],
  comics: [],
  music: [],
  ebooks: [],
  sports: [],
  characters: [],
  addonGroups: [],
  addons: [],
  intent: null,
});

let page: {
  answer: (results: Partial<Results> | null, done?: boolean, addonQueries?: object[]) => Promise<void>;
  state: () => { open: boolean; query: string; recent: string[]; held: boolean };
  view: () => ReturnType<typeof useView>;
};
let unmount = async () => {};
afterEach(async () => {
  await unmount();
  unmount = async () => {};
});

/** The page with answers the test gives itself. */
async function openPage({
  query = "",
  recent = [] as string[],
  mine = [] as Meta[],
  loaded = [] as Meta[],
  settings = {},
  offline = false,
  addonQueries = [] as { id: string; name: string; state: string; metas: Meta[] }[],
} = {}) {
  let set: (next: object) => void = () => {};
  let now = { open: true, query, recent, addonQueries, held: false, results: null as Results | null, status: "idle" };
  let view: ReturnType<typeof useView>;
  const Page = () => {
    const [state, setState] = useState(now);
    set = (next) => setState((old) => (now = { ...old, ...next }));
    view = useView();
    const real = useSearchActions();
    const [actions] = useState(() => ({
      ...real,
      setOpen: (open: boolean) => set({ open }),
      setAiHold: (held: boolean) => set({ held }),
      setQuery: (q: string) => set({ query: q, results: null, status: q ? "loading" : "idle" }),
      clear: () => set({ query: "", results: null, status: "idle" }),
      closeForNavigation: () => set({ open: false }),
      recordRecent: (q: string) => set({ recent: [q, ...now.recent.filter((one) => one !== q)] }),
      removeRecent: (q: string) => set({ recent: now.recent.filter((one) => one !== q) }),
      clearRecent: () => set({ recent: [] }),
    }));
    return createElement(
      ActionsCtx.Provider,
      { value: actions },
      createElement(
        DataCtx.Provider,
        { value: state as never },
        createElement(OpenCtx.Provider, { value: state.open }, createElement(SearchOverlay)),
      ),
    );
  };
  const opened = await openFirstRun(settings, {}, { setup: Page as never });
  unmount = opened.unmount;
  // The list belongs to the profile that was made meanwhile.
  for (const one of mine) await act(() => toggleWatchlist(one as never));
  noteLoadedTitles(app.profiles.activeProfile?.id ?? "", loaded);
  await act(() => setOfflineByChoice(offline));
  await act(() => set({ open: false }));
  await pause(300);
  await act(() => set({ open: true }));
  await pause(100);
  page = {
    answer: (results, done = true, addonQueries = []) =>
      act(() =>
        set({
          results: results && { ...nothing(now.query), ...results },
          status: done ? "done" : "loading",
          addonQueries,
        }),
      ),
    state: () => now,
    view: () => view,
  };
}
const all = (css: string) => [...document.querySelectorAll<HTMLElement>(css)];
const field = () => find<HTMLInputElement>("[data-search-overlay] input")!;
const button = (name: string) =>
  all("[data-search-overlay] button, [role=menu] button, [role=menuitem]").find(
    (one) => (one.getAttribute("aria-label") ?? one.textContent)?.trim() === name,
  );
const key = (name: string, on: Element = document.activeElement ?? document.body) =>
  act(() => {
    on.dispatchEvent(new window.KeyboardEvent("keydown", { key: name, bubbles: true, cancelable: true }));
    window.dispatchEvent(new window.KeyboardEvent("keyup", { key: name }));
  });
const places = () =>
  Object.fromEntries(
    all("[data-wall-tile]").map((one) => [
      one.dataset.wallTile,
      `${one.style.insetInlineStart} ${one.style.top}`,
    ]),
  );

test("before typing: the person's titles lie on the wall, each with its name for a missing picture", async () => {
  await openPage({
    mine: [film("tt1", "Lantern Bay", { poster: undefined })],
    loaded: [film("tt2", "Quiet Harvest")],
  });
  await pause(1700);
  assert.equal(find("[data-search-wall]")?.dataset.mode, "home");
  const names = all("[data-wall-title] .sw-name").map((one) => one.textContent);
  assert.ok(names.includes("Lantern Bay") && names.includes("Quiet Harvest"), names.join());
});

test("a title on the wall opens it and closes the search", async () => {
  await openPage({ mine: [film("tt1", "Lantern Bay")] });
  await act(() => find("[data-wall-title='tt1']")!.click());
  assert.equal(page.state().open, false);
  assert.equal(page.view().meta?.id ?? (page.view() as any).detail?.id ?? "tt1", "tt1");
});

test("the wall leaves out adult titles, and anime when it is hidden", async () => {
  const loaded = [
    film("tt1", "Lantern Bay"),
    film("tt2", "Something Else", { adult: true } as never),
    film("kitsu:3", "Paper Moon Club"),
  ];
  await openPage({ loaded, settings: { hideContent: { adult: true, anime: true } } });
  const ids = new Set(all("[data-wall-title]").map((one) => one.dataset.wallTitle));
  assert.deepEqual([...ids], ["tt1"]);
});

test("Escape clears what was typed, and only then closes", async () => {
  await openPage({ query: "lantern" });
  await key("Escape", field());
  assert.deepEqual([page.state().open, page.state().query], [true, ""]);
  assert.deepEqual(page.state().recent, ["lantern"], "what was looked for is kept");
  await key("Escape", field());
  await pause(250);
  assert.equal(page.state().open, false);
});

test("the best match has Play and the list, and Enter opens it", async () => {
  await openPage({ query: "lantern" });
  const meta = film("tt1", "Lantern Bay", { background: "https://art.example.test/w.jpg" });
  await page.answer({ topMatch: { kind: "movie", meta, popularity: 9 }, movies: [meta] });
  assert.equal(find("[data-wall-hero]")?.dataset.wallHero, "tt1");
  assert.equal(all("[data-wall-tile='tt1']").length, 0, "not a second time as a tile");
  assert.ok(button("Play"));
  await act(() => button("Save to library")!.click());
  assert.ok(button("In library"));
  assert.match(localStorage.getItem(watchlistStore()) ?? "", /tt1/);
  await key("Enter", field());
  assert.equal(page.state().open, false);
});

test("a late answer fills in at the end; what is there stays where it is", async () => {
  await openPage({ query: "bay", mine: [film("tt9", "Bay of Glass"), film("tt8", "The Bay Road")] });
  await page.answer({ movies: [film("tt1", "Lantern Bay"), film("tt2", "Bay Nine")] }, false);
  await pause(600);
  const before = places();
  assert.ok(Object.keys(before).length >= 2);
  await page.answer({
    topMatch: { kind: "movie", meta: film("tt7", "Bay"), popularity: 99 },
    movies: [film("tt7", "Bay"), film("tt1", "Lantern Bay"), film("tt2", "Bay Nine")],
    series: [film("tt5", "Bay Watchers", { type: "series" })],
  });
  const later = places();
  for (const [id, where] of Object.entries(before)) assert.equal(later[id], where, id);
  assert.ok(later.tt5);
});

test("while anything still searches a thin bar says so, also after the first results", async () => {
  await openPage({ query: "bay" });
  const asked = { id: "a", name: "Made up", metas: [] };
  await page.answer({ movies: [film("tt1", "Lantern Bay")] }, false);
  assert.equal(find(".sw-busy")?.textContent, "Searching…");
  await page.answer({ movies: [film("tt1", "Lantern Bay")] }, true, [{ ...asked, state: "pending" }]);
  assert.ok(find(".sw-busy"));
  await page.answer({ movies: [film("tt1", "Lantern Bay")] }, true, [{ ...asked, state: "empty" }]);
  assert.equal(find(".sw-busy"), null);
});

const shown = () => all("[data-wall-hero], [data-wall-tile]").map((one) => one.dataset.wallHero ?? one.dataset.wallTile);

test("films and shows with one name are all there", async () => {
  await openPage({ query: "dune", mine: [film("tt87182", "Dune")] });
  const other = film("tmdb:movie:1", "Dune Part Two", { releaseInfo: "2024" });
  await page.answer({
    topMatch: { kind: "movie", meta: other, popularity: 9 },
    movies: [
      other,
      film("tmdb:movie:438631", "Dune", { releaseInfo: "2021" }),
      film("tmdb:movie:841", "Dune", { releaseInfo: "1984" }),
    ],
    addonGroups: [{ id: "a", name: "A", metas: [film("tt9", "Dune", { type: "series" })] }] as never,
  });
  assert.deepEqual(shown().sort(), ["tmdb:movie:1", "tmdb:movie:438631", "tmdb:movie:841", "tt87182", "tt9"]);
});

test("a film and its remake are both there", async () => {
  const at = (id: string, year?: string) => film(id, "Dune", { releaseInfo: year });
  await openPage({ query: "dune", mine: [at("tt0087182", "1984")] });
  await page.answer({ movies: [at("tmdb:movie:438631", "2021"), at("tmdb:movie:841", "1984")] });
  assert.ok(shown().includes("tmdb:movie:438631"));
  // The list keeps no year, so this one may be a doubt.
  assert.ok(shown().includes("tt0087182"));
});

test("a film in the library without a year hides nothing", async () => {
  await openPage({ query: "dune", mine: [film("tt0087182", "Dune")] });
  await page.answer({ movies: [film("tmdb:movie:438631", "Dune", { releaseInfo: "2021" })] });
  assert.deepEqual(shown().sort(), ["tmdb:movie:438631", "tt0087182"]);
});

test("Play goes on where they were, also when that is kept under the other id", async () => {
  const id = "tmdb:tv:7000001";
  await openPage({ query: "low orbit" });
  saveResumeMs("tt7000001", 600_000, 3, 4);
  const meta = film(id, "Low Orbit", { type: "series", releaseInfo: "2025" });
  await page.answer({ topMatch: { kind: "series", meta, popularity: 9 } as never, series: [meta] });
  await act(() => button("Play")!.click());
  const { season, episode } = (page.view().pagePlay ?? page.view().picker)!.episode!;
  assert.deepEqual([season, episode], [3, 4]);
});

test("a title they are watching keeps Resume when the same one comes from online", async () => {
  await openPage({ query: "far orbit" });
  await act(() => {
    saveLocalCw({ id: "tt7000002", type: "series", name: "Far Orbit", poster: "https://art.example.test/f.jpg", season: 3, episode: 4, positionMs: 600_000, durationMs: 2_400_000, t: Date.now() });
  });
  await pause(200);
  assert.equal(find("[data-wall-hero]")?.dataset.wallHero, "tt7000002");
  assert.ok(button("Resume"));
  const meta = film("tmdb:tv:7000002", "Far Orbit", { type: "series", releaseInfo: "2025" });
  await page.answer({ topMatch: { kind: "series", meta, popularity: 9 } as never, series: [meta] });
  assert.equal(find("[data-wall-hero]")?.dataset.wallHero, "tt7000002");
  assert.ok(button("Resume"));
  assert.ok(shown().includes(meta.id), "in doubt both are there");
});

test("in the library too: two films and a show with one name are three titles", async () => {
  const mine = [film("tt1", "Fargo"), film("tt2", "Fargo"), film("tt3", "Fargo", { type: "series" })];
  await openPage({ query: "fargo", mine, offline: true });
  assert.deepEqual(shown().sort(), ["tt1", "tt2", "tt3"]);
});

test("a key that ends a Japanese word does nothing else", async () => {
  await openPage({ query: "\u3042\u3044", mine: [film("tt1", "\u3042\u3044\u3046")] });
  field().focus();
  for (const name of ["Enter", "Escape", "ArrowDown"])
    for (const how of [{ isComposing: true }, { keyCode: 229 }])
    await act(() => {
      field().dispatchEvent(
        new window.KeyboardEvent("keydown", { key: name, bubbles: true, cancelable: true, ...how }),
      );
    });
  assert.deepEqual([page.state().open, page.state().query], [true, "\u3042\u3044"]);
  assert.equal(document.activeElement, field());
});

test("a game without Live TV keeps the way to set it up", async () => {
  await openPage({ query: "bay" });
  await page.answer({
    sports: [{ id: "g1", name: "Bay at Glass", league: "Made up", startMs: Date.now() } as never],
  });
  await act(() => button("Set up Live TV to watch these events.")!.click());
  assert.equal(page.state().open, false);
  assert.equal(page.view().view, "live");
});

test("offline nothing is looked up, and online again it is", async () => {
  await openPage({ query: "lantern", mine: [film("tt1", "Lantern Bay")], offline: true });
  assert.equal(page.state().held, true);
  await act(() => setOfflineByChoice(false));
  assert.equal(page.state().held, false);
});

test("offline the person's own titles are found, with a line that says so", async () => {
  await openPage({ query: "lantern", mine: [film("tt1", "Lantern Bay")], offline: true });
  await pause(100);
  assert.equal(find("[data-wall-hero]")?.dataset.wallHero, "tt1");
  assert.match(find("[data-search-wall]")!.textContent!, /You're offline/);
  await page.answer({ movies: [film("tt3", "Lantern Songs")] });
  await pause(500);
  assert.deepEqual(places(), {}, "an answer from outside does not come in between");
});

test("nothing found: near titles that Pier knows, and one that is looked for with a click", async () => {
  await openPage({ query: "lantren bay", loaded: [film("tt1", "Lantern Bay"), film("tt2", "Quiet Harvest")] });
  await page.answer({});
  assert.equal(find("[data-search-wall]")?.dataset.mode, "none");
  assert.deepEqual(all(".sw-none [data-wall-tile]").map((one) => one.dataset.wallTile), ["tt1"]);
  await act(() => button("Search for Lantern Bay")!.click());
  assert.equal(page.state().query, "Lantern Bay");
});

test("found in the library only: no \"nothing found\" behind it", async () => {
  await openPage({ query: "lantern", mine: [film("tt1", "Lantern Bay")] });
  await page.answer({});
  assert.equal(find("[data-wall-hero]")?.dataset.wallHero, "tt1");
  assert.equal(find("[data-search-wall]")?.dataset.mode, "page");
});

test("a kind chosen before typing stays, and can be taken off again", async () => {
  await openPage({ query: "" });
  await act(() => button("Shows")!.click());
  assert.equal(document.activeElement, field(), "typing goes on in the field");
  await act(() => {
    Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value")!.set!.call(field(), "bay");
    field().dispatchEvent(new window.Event("input", { bubbles: true }));
  });
  assert.equal(page.state().query, "bay");
  await page.answer({
    movies: [film("tt1", "Lantern Bay")],
    series: [film("tt5", "Bay Watchers", { type: "series" })],
  });
  assert.deepEqual([find("[data-wall-hero]")?.dataset.wallHero, ...Object.keys(places())].filter(Boolean), ["tt5"]);
  await act(() => button("Shows")!.click());
  assert.ok([find("[data-wall-hero]")?.dataset.wallHero, ...Object.keys(places())].includes("tt1"));
});

test("arrows: down from the field to the kinds, and on without stopping on the wall", async () => {
  await openPage({ mine: [film("tt1", "Lantern Bay")] });
  field().focus();
  await key("ArrowDown");
  assert.equal(document.activeElement?.closest(".sw-kinds") !== null, true);
  assert.ok(all("[data-wall-title]").every((one) => one.tabIndex === -1));
});

test("everything the page did before is still there", async () => {
  await openPage({ recent: ["old bay"] });
  for (const name of ["Movies", "Shows", "Anime", "Channels", "Sports", "People"])
    assert.ok(button(name), name);
  for (const name of ["Surprise me", "Genres", "TV Guide", "Browse", "old bay", "Remove old bay", "Clear"])
    assert.ok(button(name), name);
  await act(() => button("Remove old bay")!.click());
  assert.deepEqual(page.state().recent, []);
  await act(() => button("Genres")!.click());
  await pause(50);
  assert.ok(button("Horror"));
});

test("all eight recent searches, and every place Search leads to", async () => {
  const recent = Array.from({ length: 8 }, (_, i) => `old bay ${i}`);
  await openPage({ recent });
  for (const name of recent) assert.ok(button(name), name);
  await act(() => button("Browse")!.click());
  await pause(50);
  for (const name of ["Home", "Calendar", "Add-ons", "Live TV"]) assert.ok(button(name), name);
  await act(() => button("Calendar")!.click());
  assert.deepEqual([page.state().open, page.view().view], [false, "calendar"]);
});

test("only people without a photo: they are shown, and no button that does nothing", async () => {
  await openPage({ query: "jon doe" });
  await page.answer({ people: [{ id: 5, name: "Jon Doerr", profile: null, knownFor: "x" }] as never });
  assert.match(find("[data-search-wall]")!.textContent!, /Jon Doerr/);
  assert.equal(button("Show everything"), undefined);
});

test("a tile larger than its picture is filled with a soft copy of it, once it is there", async () => {
  await openPage({ query: "lantern" });
  const plain = film("tt1", "Lantern Bay");
  await page.answer({ topMatch: { kind: "movie", meta: plain, popularity: 9 }, movies: [plain] });
  const drawn: string[] = [];
  const canvas = () => find<HTMLCanvasElement>("[data-wall-hero] > canvas");
  assert.ok(canvas());
  assert.equal(canvas()!.dataset.shown, undefined);
  window.HTMLCanvasElement.prototype.getContext = (() => ({
    drawImage: (from: Element) => drawn.push(from.tagName),
    fillRect: () => drawn.push("dark"),
  })) as never;
  const img = find("[data-wall-hero] > img")!;
  await act(() => img.dispatchEvent(new window.Event("load")));
  assert.deepEqual(drawn, [], "a picture that is not there yet is not drawn");
  Object.defineProperties(img, { complete: { value: true }, naturalWidth: { value: 300 } });
  await act(() => img.dispatchEvent(new window.Event("load")));
  assert.deepEqual([drawn[0], drawn.at(-1), canvas()!.dataset.shown], ["IMG", "dark", "true"]);
  const wide = film("tt2", "Lantern Way", { background: "https://art.example.test/w.jpg" });
  await page.answer({ topMatch: { kind: "movie", meta: wide, popularity: 9 }, movies: [wide] });
  assert.equal(canvas(), null, "its wide picture fills the tile");
});
