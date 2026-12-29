// A child's lists, title page, links, saved titles and playing go by one limit, the age a grown-up
// set. The row "Ages" only narrows the kids' page and never writes that age (BUG 609).
import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import test from "node:test";
import type { Meta } from "../src/lib/cinemeta.ts";
import { act, mount, now, open, twoPeople, wait } from "./helpers/two-people.tsx";

// Vite hands the player a stylesheet as text and finds a name with a dot in it.
registerHooks({
  resolve: (name, context, next) =>
    name.endsWith(".css?inline")
      ? { url: "data:text/javascript,export default ''", shortCircuit: true }
      : next(name.endsWith(".helpers") ? `${name}.ts` : name, context),
});
globalThis.self ??= window;
const canvas = new Proxy({}, { get: () => () => ({ data: [] }), set: () => true });
window.HTMLCanvasElement.prototype.getContext = () => canvas as never;
window.Element.prototype.scrollTo = () => {};
globalThis.ResizeObserver ??= globalThis.IntersectionObserver ??= class {
  observe() {}
  unobserve() {}
  disconnect() {}
} as never;
const RATED: Record<number, string> = { 1: "G", 2: "PG", 3: "PG-13", 4: "", 5: "R" };
/** Films rated a second time in the US, as for a longer cut. */
const AGAIN: Record<number, string> = { 5: "PG" };
const answer = (async (input: unknown) => {
  const id = Number(/movie\/(\d+)$/.exec(new URL(String(input)).pathname)?.[1]);
  if (!(id in RATED)) return Response.json({}, { status: 404 });
  const films = [1, 2, 3, 4].filter((one) => one !== id);
  const list = {
    results: films.map((one) => ({ id: one, title: `Film ${one}`, poster_path: "/p.jpg" })),
  };
  return Response.json({
    id,
    title: `Film ${id}`,
    overview: "What it is about",
    genres: [{ id: 16, name: "Animation" }],
    release_dates: {
      results: [
        {
          iso_3166_1: "US",
          release_dates: [RATED[id], AGAIN[id] ?? ""].map((certification) => ({ certification })),
        },
      ],
    },
    recommendations: list,
  });
}) as typeof fetch;
globalThis.fetch = window.fetch = answer;

const { kidsSpecs } = await import("../src/views/kids/kids-specs.ts");
const { KIDS_AGES, kidsCap, useKidLimit, useKidsAge } = await import("../src/lib/kids-age.ts");
const { useKidTitle, useKidTitles, useWithoutOld } = await import("../src/lib/use-kids-rating.ts");
const { KidPlayGate } = await import("../src/components/kid-play-gate.tsx");
const { addLocalEntries, readLocalLibrary } = await import("../src/lib/local-library.ts");
const { localPlayerSrc } = await import("../src/lib/local-library/player-src.ts");
const { AuthProvider } = await import("../src/lib/auth.tsx");
const { TogetherProvider } = await import("../src/lib/together/provider.tsx");
const { ViewProvider, useView } = await import("../src/lib/view.tsx");
const { PlayerView } = await import("../src/views/player.tsx");
const { PlayPicker } = await import("../src/views/play-picker.tsx");

const film = (id: number): Meta => ({ id: `tmdb:movie:${id}`, type: "movie", name: `Film ${id}` });
const FILMS = [1, 2, 3, 4].map(film);
const SAVED = FILMS.map((meta) => ({ key: `my:${meta.id}`, meta }));

let seen: {
  limit: number | null;
  row: ReturnType<typeof useKidsAge>;
  list: string;
  saved: string;
  pages: string[];
};
let view: ReturnType<typeof useView>;
const numbers = (all: Meta[] | null) => all?.map((one) => one.id.slice(-1)).join() ?? "waiting";
const Hidden = ({ meta }: { meta: Meta }) => (
  <KidPlayGate meta={meta}>
    <i data-plays={meta.id.slice(-1)} />
  </KidPlayGate>
);
function Probe({ play }: { play: number[] }) {
  view = useView();
  const saved = useWithoutOld(SAVED);
  seen = {
    limit: useKidLimit(),
    row: useKidsAge(),
    list: numbers(useKidTitles(FILMS)),
    saved: numbers(saved && saved.map((one) => one.meta)),
    pages: [
      useKidTitle(FILMS[0]).word,
      useKidTitle(FILMS[1]).word,
      useKidTitle(FILMS[2]).word,
      useKidTitle(FILMS[3]).word,
    ].map(String),
  };
  return play.map((id) => <Hidden key={id} meta={film(id)} />);
}
const plays = () =>
  [...document.querySelectorAll<HTMLElement>("[data-plays]")].map((i) => i.dataset.plays).join();

const begin = (play: number[] = []) =>
  mount(
    <AuthProvider>
      <TogetherProvider>
        <ViewProvider>
          <Probe play={play} />
        </ViewProvider>
      </TogetherProvider>
    </AuthProvider>,
  );
async function limitTo(age: number) {
  const sam = now.profiles.find((one) => one.name === "Sam")!;
  const kid = { age, curfewMinutes: null, parentPinHash: null, ...sam.kid };
  await act(async () => now.updateProfile(sam.id, { kid: { ...kid, age } }));
  await wait(60);
}

for (const age of KIDS_AGES)
  test(`at ${age} lists, page, link and playing agree`, async () => {
    twoPeople("Pier", { tmdbKey: "key" });
    const close = await begin([1, 2, 3, 4]);
    try {
      await wait(60);
      assert.equal(seen.limit, null);
      assert.equal(seen.list, "1,2,3,4");
      assert.equal(plays(), "1,2,3,4");
      await limitTo(age);
      await open("Sam");
      await wait(80);
      const fits = age < 7 ? "1" : "1,2";
      assert.equal(seen.limit, age);
      assert.equal(seen.list, fits);
      assert.equal(seen.saved, `${fits},4`, "an unknown one stays among what was saved");
      const pg = age < 7 ? "old" : "fits";
      assert.deepEqual(seen.pages, ["fits", pg, "old", "unknown"]);
      assert.equal(plays(), fits);
      assert.equal(kidsCap(age).movie, age < 7 ? "G" : "PG");
      assert.equal(view.topKind, "meta", "what doesn't play leads to its page");
    } finally {
      await close();
    }
  });

/** The films a kids' row gets from TMDB, which lists them for a child of nine. */
async function fillRow(ids: number[]) {
  const before = globalThis.fetch;
  globalThis.fetch = window.fetch = (async (input: unknown) =>
    String(input).includes("discover/movie")
      ? Response.json({
          results: ids.map((id) => ({
            id,
            title: `Film ${id}`,
            poster_path: "/p.jpg",
            backdrop_path: "/b.jpg",
            release_date: "2001-01-01",
            genre_ids: [16],
          })),
        })
      : before(input as string)) as never;
  const row = kidsSpecs("key", kidsCap(9)).find((one) => one.key.includes("movie"));
  await (row ?? kidsSpecs("key", kidsCap(9))[0]).fetcher(1);
  globalThis.fetch = window.fetch = before;
}

test("a film TMDB lists by the lower of two ratings doesn't open for a child", async () => {
  await fillRow([5]);
  twoPeople("Pier", { tmdbKey: "key" });
  const close = await begin([5]);
  try {
    await limitTo(9);
    await open("Sam");
    await wait(60);
    assert.equal(plays(), "");
    assert.equal(view.topKind, "meta");
    assert.equal(view.meta?.id, "tmdb:movie:5");
  } finally {
    await close();
  }
});

test("a row TMDB filled for an older child counts for that age only", async () => {
  await fillRow([2]);
  twoPeople("Pier", { tmdbKey: "key" });
  const close = await begin([2]);
  try {
    await limitTo(5);
    await open("Sam");
    await wait(60);
    assert.equal(seen.pages[1], "old");
    assert.equal(plays(), "");
  } finally {
    await close();
  }
});

test("a raised limit brings the hidden titles back, and hiding writes nothing", async () => {
  twoPeople("Pier", { tmdbKey: "key" });
  const kept = JSON.stringify(SAVED);
  const close = await begin();
  try {
    await limitTo(5);
    await open("Sam");
    await wait(60);
    const held = { ...localStorage };
    assert.equal(seen.saved, "1,4");
    await wait(60);
    assert.deepEqual({ ...localStorage }, held);
    await limitTo(9);
    assert.equal(seen.saved, "1,2,4");
    assert.equal(seen.pages[1], "fits");
    await open("Alex");
    assert.equal(seen.saved, "1,2,3,4");
    assert.equal(JSON.stringify(SAVED), kept);
  } finally {
    await close();
  }
});

for (const kept of ["Pier", "Nuvio"] as const)
  test(`the row "Ages" is only a filter for a child kept by ${kept}`, async () => {
    twoPeople(kept, { tmdbKey: "key" });
    let close = await begin();
    try {
      await open("Sam");
      await wait(60);
      const held = { ...localStorage };
      assert.deepEqual(seen.row.ages, [3, 5, 7]);
      await act(async () => seen.row.setAge(3));
      assert.equal(seen.row.age, 3);
      assert.equal(seen.limit, 7, "a step moved the limit");
      await act(async () => seen.row.setAge(12));
      assert.equal(seen.row.age, 7, "a step went over the limit");
      await act(async () => seen.row.setAge(7));
      assert.equal(seen.row.age, 7);
      assert.deepEqual({ ...localStorage }, held, "a step was written down");
    } finally {
      await close();
    }
    close = await begin();
    try {
      await wait(60);
      assert.equal(seen.limit, 7);
      assert.deepEqual(seen.row.ages, [3, 5, 7]);
    } finally {
      await close();
    }
  });

test("with no limit saved, the step this device showed so far is the limit", async () => {
  twoPeople("Nuvio", { tmdbKey: "key" });
  const { nuvioKidKey } = await import("../src/lib/kid-lock.ts");
  localStorage.removeItem(nuvioKidKey(2));
  const close = await begin();
  try {
    await wait(30);
    await act(async () => seen.row.setAge(5));
    await open("Sam");
    await wait(60);
    assert.equal(seen.limit, 5);
    assert.deepEqual(seen.row.ages, [3, 5]);
    assert.equal(seen.pages[1], "old");
  } finally {
    await close();
  }
});

test("neither the player nor the list of sources starts with a title that is too old", async () => {
  twoPeople("Pier", { tmdbKey: "key" });
  const src = { meta: film(3), url: "https://films.example/3.mp4", title: "Film 3" };
  const close = await mount(
    <AuthProvider>
      <TogetherProvider>
        <ViewProvider>
          <Probe play={[]} />
          <Late>
            <PlayerView src={src as never} />
            <PlayPicker meta={film(3)} />
          </Late>
        </ViewProvider>
      </TogetherProvider>
    </AuthProvider>,
  );
  try {
    await open("Sam");
    await wait(80);
    assert.equal(document.querySelectorAll("video, [data-late] *").length, 0);
    assert.equal(view.topKind, "meta");
  } finally {
    await close();
  }
});

test("an add-on's own id asks, and a file goes by the film it was matched with", async () => {
  const asks = [
    "kinopoisk:77",
    "tbm:77",
    "trakt:77",
    "imdb:tt77",
    "77",
    "yt_id:77",
    "vod:77",
    "local:/films/77.mkv",
  ];
  const starts = ["iptv:77", "game:77", "local:own:77"];
  addLocalEntries(
    [1, 3].map((id) => ({
      id: `f${id}`,
      path: `/films/${id}.mkv`,
      filename: `${id}.mkv`,
      title: `Film ${id}`,
      year: null,
      type: "movie" as const,
      tmdbId: id,
      imdbId: null,
      addedAt: 1,
    })),
  );
  const [good, old] = readLocalLibrary().map((file) => localPlayerSrc(file).meta);
  assert.equal(old.id, "local:f3");
  for (const [meta, plays, page] of [
    ...asks.map((id) => [{ id, type: "movie", name: id }, false, id] as const),
    ...starts.map((id) => [{ id, type: "movie", name: id }, true, null] as const),
    [good, true, null] as const,
    [old, false, "tmdb:movie:3"] as const,
  ]) {
    twoPeople("Pier", { tmdbKey: "key" });
    const close = await mount(
      <AuthProvider>
        <TogetherProvider>
          <ViewProvider>
            <Probe play={[]} />
            <Late>
              <KidPlayGate meta={meta as Meta}>
                <b data-started />
              </KidPlayGate>
            </Late>
          </ViewProvider>
        </TogetherProvider>
      </AuthProvider>,
    );
    try {
      await open("Sam");
      await wait(80);
      assert.equal(document.querySelector("[data-started]") !== null, plays, meta.id);
      if (page) assert.equal(view.meta?.id, page);
      else assert.notEqual(view.topKind, "meta", meta.id);
    } finally {
      await close();
    }
  }
});

/** Only in the child's profile: a grown-up's would really start. */
function Late({ children }: { children: React.ReactNode }) {
  return useKidLimit() === null ? null : <div data-late>{children}</div>;
}
