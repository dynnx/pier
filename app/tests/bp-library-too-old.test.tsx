// A list of a child that has only titles too old for them looked as if nothing was in it (BUG 636).
import assert from "node:assert/strict";
import test from "node:test";
import { act, mount, now, open, twoPeople, wait } from "./helpers/two-people.tsx";

const RATED: Record<number, string> = { 1: "G", 3: "R" };
globalThis.fetch = window.fetch = (async (input: unknown) => {
  const id = Number(/movie\/(\d+)$/.exec(new URL(String(input)).pathname)?.[1]);
  if (!(id in RATED)) return Response.json({}, { status: 404 });
  const release_dates = [{ certification: RATED[id] }];
  return Response.json({ id, release_dates: { results: [{ iso_3166_1: "US", release_dates }] } });
}) as typeof fetch;
globalThis.ResizeObserver ??= globalThis.IntersectionObserver ??= class {
  observe() {}
  unobserve() {}
  disconnect() {}
} as never;
window.Element.prototype.scrollTo = () => {};
window.Element.prototype.scrollIntoView = () => {};
const { AuthProvider } = await import("../src/lib/auth.tsx");
const { TraktProvider } = await import("../src/lib/trakt/provider.tsx");
const { SimklProvider } = await import("../src/lib/simkl/provider.tsx");
const { AnilistProvider } = await import("../src/lib/anilist/provider.tsx");
const { MalProvider } = await import("../src/lib/mal/provider.tsx");
const { LetterboxdProvider } = await import("../src/lib/stremboxd/provider.tsx");
const { TogetherProvider } = await import("../src/lib/together/provider.tsx");
const { ViewProvider } = await import("../src/lib/view.tsx");
const { MediaFavoritesProvider, setMediaFavorite } = await import("../src/lib/media-favorites.tsx");
const { CharacterFavoritesProvider } = await import("../src/lib/character-favorites.tsx");
const { MangaFavoritesProvider } = await import("../src/lib/manga-favorites.tsx");
const { BpLibrary } = await import("../src/views/big-picture/bp-library.tsx");

const SAID = "Nothing in this list is for your age.";
const EMPTY = "No favorites yet. Save a movie or show to see it here.";
const shown = () => document.getElementById("root")!.textContent ?? "";
const save = (id: number) =>
  act(async () =>
    setMediaFavorite(
      now.activeId!,
      { id: `tmdb:movie:${id}`, type: "movie", name: `Film ${id}` },
      true,
    ),
  );

test("a child's list with only titles too old for them says so, and names none", async () => {
  twoPeople("Pier", { tmdbKey: "key" });
  const close = await mount(
    <AuthProvider>
      <TraktProvider>
        <SimklProvider>
          <AnilistProvider>
            <MalProvider>
              <LetterboxdProvider>
                <TogetherProvider>
                  <ViewProvider>
                    <MediaFavoritesProvider>
                      <CharacterFavoritesProvider>
                        <MangaFavoritesProvider>
                          <BpLibrary onSelect={() => {}} />
                        </MangaFavoritesProvider>
                      </CharacterFavoritesProvider>
                    </MediaFavoritesProvider>
                  </ViewProvider>
                </TogetherProvider>
              </LetterboxdProvider>
            </MalProvider>
          </AnilistProvider>
        </SimklProvider>
      </TraktProvider>
    </AuthProvider>,
  );
  try {
    await open("Sam");
    const tab = [...document.querySelectorAll("button")].find((b) => b.textContent === "Favorites");
    await act(async () => tab!.click());
    await wait(120);
    assert.ok(shown().includes(EMPTY), shown());
    await save(3);
    await wait(120);
    assert.ok(shown().includes(SAID), shown());
    assert.ok(!shown().includes("Film 3") && !shown().includes(EMPTY));
    await save(1);
    await wait(120);
    assert.ok(!shown().includes(SAID), shown());
    assert.ok(shown().includes("Film 1") && !shown().includes("Film 3"));
  } finally {
    await close();
  }
});
