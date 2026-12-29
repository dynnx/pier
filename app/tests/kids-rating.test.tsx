// A film without a known rating doesn't reach a child: not in the rows, the worlds, "More to
// explore" or a collection, and its own page asks for the parent PIN (BUG 581).
import assert from "node:assert/strict";
import test from "node:test";
import { act, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import type { Meta } from "../src/lib/cinemeta.ts";
import "./helpers/picker-dom.tsx";

type Answer = Record<string, unknown>;
/** What the made-up TMDB says for each address, and what was asked. */
let answers: Record<string, Answer> = {};
let asked: URL[] = [];

globalThis.sessionStorage ??= window.sessionStorage;
window.Element.prototype.scrollTo = () => {};
Object.assign(globalThis, {
  ResizeObserver: class {
    observe() {}
    unobserve() {}
    disconnect() {}
  },
  IntersectionObserver: class {
    observe() {}
    unobserve() {}
    disconnect() {}
  },
  fetch: async (input: RequestInfo | URL) => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    asked.push(url);
    const found = url.host === "api.themoviedb.org" && answers[url.pathname.replace("/3/", "")];
    return found
      ? new Response(JSON.stringify(found), { headers: { "content-type": "application/json" } })
      : new Response("{}", { status: 404 });
  },
});

const { SettingsProvider, useSettings } = await import("../src/lib/settings.tsx");
const { ProfilesProvider } = await import("../src/lib/profiles.tsx");
const { AuthProvider } = await import("../src/lib/auth.tsx");
const { TogetherProvider } = await import("../src/lib/together/provider.tsx");
const { ViewProvider } = await import("../src/lib/view.tsx");
const { hashProfilePassword } = await import("../src/lib/profile-password.ts");
const { kidsSpecs, buildKidsHero } = await import("../src/views/kids/kids-specs.ts");
const { franchiseFetcher } = await import("../src/views/kids/kids-franchises.ts");
const { keepForKids, kidWord } = await import("../src/lib/kids-rating.ts").catch(() => ({
  keepForKids: async (_: string, all: Meta[]) => all,
  kidWord: async () => ({ word: "fits" }),
}));
const { KidsDetailView } = await import("../src/views/kids-detail.tsx");

const US = (certification: string) => ({
  release_dates: {
    results: [{ iso_3166_1: "US", release_dates: [{ certification: "" }, { certification }] }],
  },
});
const show = (rating: string | null, genre: number) => ({
  genres: [{ id: genre }],
  content_ratings: { results: rating === null ? [] : [{ iso_3166_1: "US", rating }] },
});
const film = (id: number, title: string) => ({
  id,
  title,
  poster_path: `/${id}.jpg`,
  backdrop_path: `/${id}.jpg`,
  release_date: "2001-01-01",
  genre_ids: [16],
});
const names = (metas: Meta[]) => metas.map((one) => one.name).sort();

test.beforeEach(() => {
  answers = {};
  asked = [];
});

test("every list of films for children has a lowest rating as well as a highest", async () => {
  answers = { "discover/movie": { results: [] }, "discover/tv": { results: [] } };
  await buildKidsHero("k1", new Map() as never, { age: 7, movie: "PG", kidsGenreTv: false });
  for (const row of kidsSpecs("k1", { age: 5, movie: "G", kidsGenreTv: true }))
    await row.fetcher(1);
  await franchiseFetcher(
    "k1",
    {
      source: { kind: "keyword", keyword: "robots" },
    } as never,
    7,
  )(1);
  const films = asked.filter((url) => url.pathname.endsWith("discover/movie"));
  assert.ok(films.length >= 5, `${films.length} lists were asked for`);
  for (const url of films) {
    assert.equal(url.searchParams.get("certification.gte"), "G", url.search);
    assert.match(url.searchParams.get("certification.lte") ?? "", /^P?G$/);
  }
});

test("a world made of a film collection leaves out what has no rating or a higher one", async () => {
  answers = {
    "search/collection": { results: [{ id: 7, name: "World" }] },
    "collection/7": {
      id: 7,
      name: "World",
      parts: [
        film(101, "Good G"),
        film(102, "Good PG"),
        film(103, "Not rated"),
        film(104, "Teens"),
        film(105, "No word"),
        film(106, "No answer"),
      ],
    },
    "movie/101": US("G"),
    "movie/102": US("PG"),
    "movie/103": US("NR"),
    "movie/104": US("PG-13"),
    "movie/105": { release_dates: { results: [] } },
  };
  const world = franchiseFetcher(
    "k2",
    {
      source: { kind: "collection", queries: ["World"] },
    } as never,
    7,
  );
  assert.deepEqual(names(await world(1)), ["Good G", "Good PG"]);
});

test("shows: a rating for older ones is out, and without a rating only children's shows stay", async () => {
  const one = (id: number, name: string) => ({ ...film(id, name), name });
  answers = {
    "discover/tv": {
      results: [one(201, "Quiet"), one(202, "Loud"), one(203, "Blocks"), one(204, "Unknown")],
    },
    "tv/201": show("TV-PG", 18),
    "tv/202": show("TV-14", 10751),
    "tv/203": show(null, 10762),
    "tv/204": show(null, 18),
  };
  const row = kidsSpecs("k3").find((spec) => spec.key === "family-tv")!;
  assert.deepEqual(names(await row.fetcher(1)), ["Blocks", "Quiet"]);
});

let settingsReady = false;
function WithKey({ children }: { children: ReactNode }) {
  const { settings, update } = useSettings();
  if (settings.tmdbKey !== "k4") {
    queueMicrotask(() => update({ tmdbKey: "k4" }));
    return null;
  }
  settingsReady = true;
  return <>{children}</>;
}
const pause = (ms: number) => act(() => new Promise<void>((done) => setTimeout(done, ms)));
const shown = () => document.body.textContent ?? "";

async function open(
  who: "adult" | "kid",
  meta: Meta,
  parentPinHash: string | null = null,
  age = 7,
) {
  localStorage.clear();
  const base = { avatar: null, passwordHash: null, createdAt: 1, color: "#111" };
  const kid = { age, curfewMinutes: null, parentPinHash };
  localStorage.setItem(
    "harbor.profiles.v1",
    JSON.stringify({
      activeId: who,
      profiles: [
        { ...base, id: "adult", name: "Ann", isPrimary: true },
        { ...base, id: "kid", name: "Kid", isPrimary: false, kid },
      ],
    }),
  );
  const root = createRoot(document.getElementById("root")!);
  await act(async () =>
    root.render(
      <SettingsProvider>
        <WithKey>
          <ProfilesProvider>
            <AuthProvider>
              <TogetherProvider>
                <ViewProvider>
                  <KidsDetailView meta={meta} />
                </ViewProvider>
              </TogetherProvider>
            </AuthProvider>
          </ProfilesProvider>
        </WithKey>
      </SettingsProvider>,
    ),
  );
  for (let i = 0; i < 12; i++) await pause(50);
  assert.ok(settingsReady);
  return () => act(async () => root.unmount());
}
const titled = (id: number, name: string): Meta => ({
  id: `tmdb:movie:${id}`,
  type: "movie",
  name,
});
const PAGE = { overview: "What it is about", genres: [{ id: 16, name: "Animation" }] };

test("the page of a film without a rating asks for the parent PIN; one for children opens", async () => {
  answers = {
    "movie/301": { ...US("NR"), ...film(301, "Unrated one"), ...PAGE },
    "movie/302": {
      ...US("PG"),
      ...film(302, "Fine one"),
      ...PAGE,
      recommendations: { results: [film(303, "Also fine"), film(304, "Also unrated")] },
    },
    "movie/303": US("G"),
    "movie/304": { release_dates: { results: [] } },
  };
  const hash = await hashProfilePassword("2468");
  let close = await open("kid", titled(301, "Unrated one"), hash);
  try {
    assert.match(shown(), /doesn't know this title's age rating\. Ask a grown-up to enter the/);
    assert.doesNotMatch(shown(), /What it is about|Play/);
  } finally {
    await close();
  }
  close = await open("kid", titled(301, "Unrated one"));
  try {
    assert.match(shown(), /doesn't know this title's age rating\. Ask a grown-up to switch prof/);
  } finally {
    await close();
  }
  close = await open("kid", titled(302, "Fine one"), hash);
  try {
    assert.doesNotMatch(shown(), /Ask a grown-up/);
    assert.match(shown(), /What it is about/);
    // One of the two titles like it: a row draws an empty card for each until it is on screen.
    assert.match(shown(), /More to explore/);
    assert.equal(document.querySelectorAll("[data-skeleton-caption]").length, 1);
  } finally {
    await close();
  }
});

test("a children's show without a rating may be in a row, but its page asks; without a key every page does", async () => {
  answers = {
    "tv/501": { ...film(501, "Blocks"), name: "Blocks", ...PAGE, ...show(null, 10762) },
  };
  let close = await open("kid", { id: "tmdb:tv:501", type: "series", name: "Blocks" });
  try {
    assert.match(shown(), /Ask a grown-up to switch profiles/);
  } finally {
    await close();
  }
  close = await open("adult", { id: "tmdb:tv:501", type: "series", name: "Blocks" });
  try {
    assert.doesNotMatch(shown(), /Ask a grown-up/);
  } finally {
    await close();
  }
  const title: Meta = { id: "tt0000009", type: "movie", name: "By genre", genres: ["Family"] };
  assert.deepEqual(names(await keepForKids("", [title], 7)), ["By genre"]);
  assert.equal((await kidWord("", title, 7)).word, "unknown");
  // A genre doesn't help one that is known to be for older ones.
  answers["tv/502"] = show("TV-MA", 10751);
  const old: Meta = { id: "tmdb:tv:502", type: "series", name: "Old", genres: ["Family"] };
  assert.deepEqual(await keepForKids("k4", [old], 7), []);
});

test("a film and a show with the same bare number each get their own answer", async () => {
  answers = { "movie/603": US("G"), "tv/603": show("TV-MA", 35) };
  for (const id of ["tmdb:603", "603"]) {
    const word = async (type: Meta["type"]) => (await kidWord("key", { id, type }, 7)).word;
    assert.equal(await word("movie"), "fits");
    assert.equal(await word("series"), "old");
  }
});

test("a look-up that failed is tried again the next time", async () => {
  answers = {
    "search/collection": { results: [{ id: 8, name: "Again" }] },
    "collection/8": { id: 8, name: "Again", parts: [film(401, "Later known")] },
  };
  const world = franchiseFetcher(
    "k5",
    {
      source: { kind: "collection", queries: ["Again"] },
    } as never,
    7,
  );
  const fetchNow = globalThis.fetch;
  globalThis.fetch = async (input, init) => {
    if (String(input instanceof Request ? input.url : input).includes("/movie/401"))
      throw new TypeError("offline");
    return fetchNow(input, init);
  };
  assert.deepEqual(names(await world(1)), []);
  globalThis.fetch = fetchNow;
  answers["movie/401"] = US("G");
  // Not at once: TMDB is left alone for a moment after a failure.
  const { clearMediaCache } = await import("../src/lib/media-cache.ts");
  await clearMediaCache();
  assert.deepEqual(names(await world(1)), ["Later known"]);
});

const type = async (pin: string) => {
  for (const digit of pin) {
    const key = [...document.querySelectorAll("button")].find((b) => b.textContent === digit)!;
    await act(async () => key.click());
  }
  for (let i = 0; i < 10; i++) await pause(50);
};

test("one PIN opens an unknown title until the profile changes; one that is too old has no PIN", async () => {
  answers = {
    "movie/601": { ...US("NR"), ...film(601, "Unrated one"), ...PAGE },
    "movie/602": { ...US("R"), ...film(602, "Too old"), ...PAGE },
  };
  const hash = await hashProfilePassword("2468");
  let close = await open("kid", titled(601, "Unrated one"), hash);
  await type("2468");
  assert.match(shown(), /What it is about/);
  await close();
  close = await open("kid", titled(601, "Unrated one"), hash);
  assert.match(shown(), /What it is about/, "asked twice");
  await close();
  window.dispatchEvent(new window.CustomEvent("harbor:active-profile-changed"));
  close = await open("kid", titled(601, "Unrated one"), hash);
  assert.match(shown(), /Ask a grown-up to enter the parent PIN/, "stays open for the next one");
  await close();
  close = await open("kid", titled(602, "Too old"), hash);
  try {
    assert.match(shown(), /for older viewers\. Ask a grown-up to switch profiles/);
    assert.match(shown(), /Switch profile/);
    assert.equal(document.querySelectorAll("input").length, 0);
    assert.doesNotMatch(shown(), /What it is about|parent PIN/);
  } finally {
    await close();
  }
});

test("a child's settings say that no film opens without a parent PIN and a TMDB key", async () => {
  localStorage.clear();
  const { KidsSetupPanel } = await import("../src/components/profile-picker/kids-setup-panel.tsx");
  const panel = async (hasExistingPin: boolean, key: string) => {
    const root = createRoot(document.getElementById("root")!);
    const Key = ({ children }: { children: ReactNode }) => {
      const { settings, update } = useSettings();
      if (settings.tmdbKey !== key) queueMicrotask(() => update({ tmdbKey: key }));
      return <>{children}</>;
    };
    await act(async () =>
      root.render(
        <SettingsProvider>
          <Key>
            <KidsSetupPanel
              avatar={null}
              setAvatar={() => {}}
              kid={{ age: 7, curfewMinutes: null, parentPinHash: null }}
              setKid={() => {}}
              parentPin={null}
              setParentPin={() => {}}
              hasExistingPin={hasExistingPin}
            />
          </Key>
        </SettingsProvider>,
      ),
    );
    await pause(50);
    const said = /movies and shows can't be opened in this profile/.test(shown());
    await act(async () => root.unmount());
    return said;
  };
  assert.deepEqual(
    [await panel(false, ""), await panel(true, ""), await panel(false, "k4")],
    [true, false, false],
  );
});

test("at 3 a PG page stays shut without a PIN to type, and titles like this one leave PG out", async () => {
  answers = {
    "movie/701": {
      ...film(701, "For all"),
      ...PAGE,
      ...US("G"),
      recommendations: { results: [film(702, "With a parent"), film(703, "Also for all")] },
      similar: { results: [film(704, "With a parent too")] },
    },
    "movie/702": { ...film(702, "With a parent"), ...PAGE, ...US("PG") },
    "movie/703": { ...film(703, "Also for all"), ...US("G") },
    "movie/704": { ...film(704, "With a parent too"), ...US("PG") },
  };
  const hash = await hashProfilePassword("2468");
  let close = await open("kid", titled(702, "With a parent"), hash, 3);
  try {
    assert.match(shown(), /for older viewers\. Ask a grown-up to switch profiles/);
    assert.equal(document.querySelectorAll("input").length, 0);
    assert.doesNotMatch(shown(), /What it is about|parent PIN/);
  } finally {
    await close();
  }
  close = await open("kid", titled(701, "For all"), hash, 3);
  try {
    assert.match(shown(), /What it is about/);
    assert.equal(document.querySelectorAll("[data-skeleton-caption]").length, 1);
  } finally {
    await close();
  }
  close = await open("kid", titled(701, "For all"), hash, 7);
  try {
    assert.equal(document.querySelectorAll("[data-skeleton-caption]").length, 3);
  } finally {
    await close();
  }
});
