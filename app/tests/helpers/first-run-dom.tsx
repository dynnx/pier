// The whole first run on a page, with the parts of Pier it reads.
import type { ComponentType } from "react";
import { act, renderElement } from "./picker-dom.tsx";

Object.assign(globalThis, {
  HTMLButtonElement: window.HTMLButtonElement,
  HTMLInputElement: window.HTMLInputElement,
  HTMLSelectElement: window.HTMLSelectElement,
  HTMLTextAreaElement: window.HTMLTextAreaElement,
  Image: window.Image,
  MutationObserver: window.MutationObserver,
  IntersectionObserver: class {
    observe() {}
    unobserve() {}
    disconnect() {}
  },
  ResizeObserver: class {
    observe() {}
    unobserve() {}
    disconnect() {}
  },
});
// Lottie, somewhere behind the app's cards, draws on a canvas while it loads.
const drawn: object = new Proxy(() => drawn, { get: (_, key) => (key === "then" ? undefined : () => drawn), set: () => true });
window.HTMLCanvasElement.prototype.getContext = (() => drawn) as never;
globalThis.fetch = (() => Promise.reject(new Error("offline"))) as never;

const { createElement, Fragment } = await import("react");
const { FirstRun } = await import("../../src/components/first-run/first-run.tsx");
const { OnboardingProvider } = await import("../../src/lib/onboarding.tsx");
const { AuthProvider } = await import("../../src/lib/auth.tsx");
const { ProfilesProvider } = await import("../../src/lib/profiles.tsx");
const { TraktProvider } = await import("../../src/lib/trakt/provider.tsx");
const { AnilistProvider } = await import("../../src/lib/anilist/provider.tsx");
const { MalProvider } = await import("../../src/lib/mal/provider.tsx");
const { SimklProvider } = await import("../../src/lib/simkl/provider.tsx");

export { act };
/** In short steps: React only draws what changed at the end of each. */
export async function pause(ms: number) {
  for (const end = performance.now() + ms; performance.now() < end; )
    await act(() => new Promise((done) => setTimeout(done, Math.min(20, ms))));
}
export const find = <T extends Element = HTMLElement>(css: string) =>
  document.querySelector<T>(css);
export const chapter = () => find("[data-first-run]")?.getAttribute("data-first-run");
export const click = (el: HTMLElement | null | undefined) => act(() => el!.click());

/** A key on what has the focus. The browser presses a button for Enter; this page does not. */
export async function press(key: string) {
  const on = document.activeElement as HTMLElement;
  const e = new window.KeyboardEvent("keydown", { key, bubbles: true, cancelable: true });
  await act(() => void on.dispatchEvent(e));
  if (key === "Enter" && !e.defaultPrevented) await click(on);
  await act(() => void window.dispatchEvent(new window.KeyboardEvent("keyup", { key })));
}

const { TogetherProvider } = await import("../../src/lib/together/provider.tsx");
const { ViewProvider } = await import("../../src/lib/view.tsx");
const { ParentalProvider } = await import("../../src/lib/parental.tsx");
const { SearchProvider } = await import("../../src/lib/search-context.tsx");
const { FavoritesProvider } = await import("../../src/lib/iptv/favorites.tsx");
const { MediaFavoritesProvider } = await import("../../src/lib/media-favorites.tsx");
const { CharacterFavoritesProvider } = await import("../../src/lib/character-favorites.tsx");
const { MangaFavoritesProvider } = await import("../../src/lib/manga-favorites.tsx");
const { LocalWatchlistProvider } = await import("../../src/lib/local-watchlist.tsx");
const { ContextMenuProvider } = await import("../../src/lib/context-menu.tsx");

/** What the app around setup can do meanwhile: settings that arrive, another profile. */
export const app = {} as {
  settings: ReturnType<typeof import("../../src/lib/settings.tsx").useSettings>;
  profiles: ReturnType<typeof import("../../src/lib/profiles.tsx").useProfiles>;
};
const { useSettings } = await import("../../src/lib/settings.tsx");
const { useProfiles } = await import("../../src/lib/profiles.tsx");
const { useKeyboardNavigation } = await import("../../src/lib/keyboard-navigation.ts");
/** The app's own arrow keys; on, as in Pier, only for a test that asks. */
const Steer = () => (useKeyboardNavigation({ enabled: true, wrap: false }), null);

type Around = {
  /** With the app's own arrow keys. */
  steered?: boolean;
  /** What stands in the place of setup alone, such as the part that chooses which setup opens. */
  setup?: ComponentType;
  /** Parts of the app that can stand over setup. */
  over?: ComponentType[];
};
function App({ onDone, around }: { onDone: () => void; around: Around }) {
  app.settings = useSettings();
  app.profiles = useProfiles();
  if (around.setup || around.over || around.steered)
    return createElement(
      Fragment,
      null,
      around.steered && createElement(Steer),
      ...(around.over ?? []).map((Part) => createElement(Part)),
      around.setup
        ? createElement(around.setup)
        : createElement(FirstRun, { key: app.profiles.activeProfile?.id, onDone }),
    );
  return createElement(FirstRun, { key: app.profiles.activeProfile?.id, onDone });
}

/** `settings` are the ones already stored on the device, `stored` what else is. */
export async function openFirstRun(settings?: object, stored: Record<string, object> = {}, around: Around = {}) {
  const seen = { done: 0 };
  const { unmount } = await renderElement(
    [
      ProfilesProvider,
      TraktProvider,
      AnilistProvider,
      MalProvider,
      SimklProvider,
      AuthProvider,
      OnboardingProvider,
      TogetherProvider,
      ViewProvider,
      ParentalProvider,
      SearchProvider,
      FavoritesProvider,
      MediaFavoritesProvider,
      CharacterFavoritesProvider,
      MangaFavoritesProvider,
      LocalWatchlistProvider,
      ContextMenuProvider,
    ].reduceRight(
      (inner, Part) => createElement(Part as never, null, inner),
      createElement(App, { onDone: () => void seen.done++, around }),
    ),
    { ...stored, ...(settings && { [SHARED_KEY]: settings }) },
  );
  await pause(400);
  return { seen, unmount };
}

const { loadEffective, readActiveSource, SHARED_KEY } = await import(
  "../../src/lib/settings/profile-store.ts"
);
/** What Pier would load the next time. */
export const saved = () => {
  const { profileId, linked } = readActiveSource();
  return loadEffective(profileId, linked);
};
