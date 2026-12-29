// @ts-nocheck
import assert from "node:assert/strict";
import test from "node:test";
import { act, renderElement } from "./helpers/picker-dom.tsx";

globalThis.IntersectionObserver = window.IntersectionObserver = class {
  observe() {}
  unobserve() {}
  disconnect() {}
};
const { createElement } = await import("react");
const { ProfilesProvider } = await import("../src/lib/profiles.tsx");
const { AuthProvider } = await import("../src/lib/auth.tsx");
const { TogetherProvider } = await import("../src/lib/together/provider.tsx");
const { ViewProvider } = await import("../src/lib/view.tsx");
const { ContextMenuProvider } = await import("../src/lib/context-menu.tsx");
const { AnimeHero } = await import("../src/components/anime-hero.tsx");
globalThis.fetch = window.fetch = (async () => new Response("{}", { status: 404 })) as typeof fetch;

// The banner on Anime once broke the whole page for every title that has a logo.
test("Anime's banner shows a title's own logo", async () => {
  const logo = "https://example.invalid/logo.png";
  const meta = (n: number) => ({ id: `kitsu:${n}`, type: "series", name: `Made up ${n}`, logo, background: "https://example.invalid/b.jpg" });
  const { unmount } = await renderElement(
    [ProfilesProvider, AuthProvider, TogetherProvider, ViewProvider, ContextMenuProvider].reduceRight(
      (inside, Provider) => createElement(Provider as never, null, inside),
      createElement(AnimeHero, { slides: [meta(1), meta(2)], topPicks: [] } as never),
    ),
  );
  try {
    await act(() => new Promise((done) => setTimeout(done, 100)));
    assert.ok(document.querySelector(`img[src="${logo}"]`));
  } finally {
    await unmount();
  }
});
