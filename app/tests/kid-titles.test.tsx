import assert from "node:assert/strict";
import test from "node:test";
import { act, mount, open, twoPeople, wait } from "./helpers/two-people.tsx";

const { keepForKids } = await import("../src/lib/kids-rating.ts");
const { tmdbCollection } = await import("../src/lib/providers/tmdb.ts");
const { AuthProvider } = await import("../src/lib/auth.tsx");
const { TraktProvider } = await import("../src/lib/trakt/provider.tsx");
const { SimklProvider } = await import("../src/lib/simkl/provider.tsx");
const { AnilistProvider } = await import("../src/lib/anilist/provider.tsx");
const { MalProvider } = await import("../src/lib/mal/provider.tsx");
const { TogetherProvider } = await import("../src/lib/together/provider.tsx");
const { ViewProvider } = await import("../src/lib/view.tsx");
const { MediaFavoritesProvider } = await import("../src/lib/media-favorites.tsx");
const { ContextMenuProvider } = await import("../src/lib/context-menu.tsx");
const { CollectionView } = await import("../src/views/collection.tsx");

globalThis.ResizeObserver ??= globalThis.IntersectionObserver ??= class {
  observe() {}
  unobserve() {}
  disconnect() {}
} as never;

const RATED: Record<number, [string, string][]> = {
  1: [["US", "G"]],
  2: [["US", "PG"]],
  3: [
    ["US", "PG"],
    ["US", "R"],
  ],
  4: [["DE", "0"]],
  5: [["US", ""]],
  6: [["US", "G"]],
};
/** Kids, Family, Drama, and one TMDB knows nothing about. */
const SHOWS: Record<number, number[]> = { 1: [10762], 2: [10751], 3: [18], 4: [] };
globalThis.fetch = window.fetch = (async (input: unknown) => {
  const url = new URL(String(input));
  const movie = /movie\/(\d+)$/.exec(url.pathname);
  if (movie)
    return Response.json({
      release_dates: {
        results: RATED[+movie[1]].map(([iso_3166_1, certification]) => ({
          iso_3166_1,
          release_dates: [{ certification }],
        })),
      },
    });
  const tv = /tv\/(\d+)$/.exec(url.pathname);
  if (tv) return Response.json({ genres: SHOWS[+tv[1]].map((id) => ({ id, name: "" })) });
  if (url.pathname.includes("/collection/"))
    return Response.json({
      id: 9,
      name: "A saga",
      parts: Object.keys(RATED).map((id) => ({
        id: +id,
        title: `Film ${id}`,
        release_date: `200${id}-01-01`,
        genre_ids: id === "6" ? [27] : [16],
      })),
    });
  return Response.json({});
}) as typeof fetch;

const ids = (metas: { id: string }[]) => metas.map((meta) => meta.id.replace("tmdb:", "")).join();

test("a child is only led to films rated for them, and to shows made for children", async () => {
  const { parts } = (await tmdbCollection("key", 9))!;
  assert.equal(ids(await keepForKids("key", parts, 5)), "movie:1");
  assert.equal(ids(await keepForKids("key", parts, 9)), "movie:1,movie:2");
  const shows = [1, 2, 3, 4].map(
    (id) => ({ id: `tmdb:tv:${id}`, type: "series", name: "" }) as never,
  );
  assert.equal(ids(await keepForKids("key", shows, 5)), "tv:1");
  assert.equal(ids(await keepForKids("key", shows, 9)), "tv:1,tv:2");
});

test("a film nobody could look up is not shown", async () => {
  const film = { id: "tmdb:movie:77", type: "movie", name: "", genres: ["Family"] } as never;
  const real = globalThis.fetch;
  globalThis.fetch = window.fetch = (async () => new Response("", { status: 401 })) as never;
  try {
    assert.equal(ids(await keepForKids("key", [film], 9)), "");
  } finally {
    globalThis.fetch = window.fetch = real;
  }
});

test("the page of a collection keeps to that for a child, and shows a grown-up all of it", async () => {
  twoPeople("Pier", { tmdbKey: "key" });
  const close = await mount(
    <AuthProvider>
      <TraktProvider>
        <SimklProvider>
          <AnilistProvider>
            <MalProvider>
              <TogetherProvider>
                <ViewProvider>
                  <MediaFavoritesProvider>
                    <ContextMenuProvider>
                      <CollectionView collectionId={9} />
                    </ContextMenuProvider>
                  </MediaFavoritesProvider>
                </ViewProvider>
              </TogetherProvider>
            </MalProvider>
          </AnilistProvider>
        </SimklProvider>
      </TraktProvider>
    </AuthProvider>,
  );
  const shown = () =>
    [1, 2, 3, 4, 5, 6].filter((n) => document.body.innerHTML.includes(`Film ${n}`));
  try {
    await act(wait);
    assert.deepEqual(shown(), [1, 2, 3, 4, 5, 6]);
    await open("Sam");
    await act(wait);
    assert.deepEqual(shown(), [1, 2]);
  } finally {
    await close();
  }
});
