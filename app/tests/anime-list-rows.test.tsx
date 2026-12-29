// Names under the posters of a Studio row follow "Hide titles under posters", and the rows of a
// person's own anime lists keep the page's room between them (BUGS 997 and 998).
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { act, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import type { Meta } from "../src/lib/cinemeta.ts";
import "./helpers/picker-dom.tsx";

globalThis.sessionStorage ??= window.sessionStorage;
class Watcher {
  observe() {}
  unobserve() {}
  disconnect() {}
}
Object.assign(globalThis, {
  ResizeObserver: Watcher,
  IntersectionObserver: Watcher,
  fetch: async () => new Response("{}", { status: 404 }),
});

const { SettingsProvider } = await import("../src/lib/settings.tsx");
const { ProfilesProvider } = await import("../src/lib/profiles.tsx");
const { AuthProvider } = await import("../src/lib/auth.tsx");
const { TogetherProvider } = await import("../src/lib/together/provider.tsx");
const { ViewProvider } = await import("../src/lib/view.tsx");
const { AnilistProvider } = await import("../src/lib/anilist/provider.tsx");
const { ContextMenuProvider } = await import("../src/lib/context-menu.tsx");
const { setSession } = await import("../src/lib/anilist/session.ts");
const { MalProvider } = await import("../src/lib/mal/provider.tsx");
const { PickCard } = await import("../src/components/pick-card.tsx");
const { RowSkeletonCard } = await import("../src/components/row.tsx");
const { AnilistRows } = await import("../src/views/anime/anilist-rows.tsx");
const { MalRows } = await import("../src/views/anime/mal-rows.tsx");

const css = document.createElement("style");
css.textContent = readFileSync(new URL("../src/themes/studio/polish.css", import.meta.url), "utf8");
document.head.append(css);
document.documentElement.dataset.themeLayout = "studio";

async function draw(node: ReactNode, stored: Record<string, unknown> = {}, anilist = false) {
  localStorage.clear();
  const token = { accessToken: "made-up", createdAt: 1, expiresAt: 9e12 };
  setSession(anilist ? { ...token, userId: 7, userName: "made-up" } : null);
  const adult = { avatar: null, passwordHash: null, createdAt: 1, color: "#111" };
  localStorage.setItem(
    "harbor.profiles.v1",
    JSON.stringify({
      activeId: "adult",
      profiles: [{ ...adult, id: "adult", name: "Ann", isPrimary: true }],
    }),
  );
  for (const [key, value] of Object.entries(stored))
    localStorage.setItem(key, JSON.stringify(value));
  const root = createRoot(document.getElementById("root")!);
  await act(async () =>
    root.render(
      <SettingsProvider>
        <ProfilesProvider>
          <AuthProvider>
            <TogetherProvider>
              <ViewProvider>
                <AnilistProvider>
                  <MalProvider>
                    <ContextMenuProvider>{node}</ContextMenuProvider>
                  </MalProvider>
                </AnilistProvider>
              </ViewProvider>
            </TogetherProvider>
          </AuthProvider>
        </ProfilesProvider>
      </SettingsProvider>,
    ),
  );
  await act(() => new Promise<void>((done) => setTimeout(done, 100)));
  return () => act(async () => root.unmount());
}

const film: Meta = { id: "mal:1", type: "series", name: "Made up anime" };
const card = (
  <div className="harbor-row-track">
    <PickCard meta={film} />
    <RowSkeletonCard shape="portrait" />
  </div>
);
const settings = (hidePosterTitles: boolean) => {
  const kept = { hidePosterTitles, theme: { preset: "studio" } };
  return { "harbor.settings": kept, "harbor.settings.shared": kept };
};
/** Drawn, and not squeezed to the one pixel that only screen readers get. */
function seen(selector: string): boolean {
  let el = document.querySelector<HTMLElement>(selector);
  if (!el) return false;
  for (; el && el !== document.body; el = el.parentElement) {
    const { display, width, clipPath, opacity } = getComputedStyle(el);
    if (display === "none" || width === "1px" || clipPath?.startsWith("inset") || opacity === "0") return false;
  }
  return true;
}

test("in Studio a poster in a row has its name under it", async () => {
  const close = await draw(card, settings(false));
  try {
    assert.match(document.querySelector("[data-media-card]")?.textContent ?? "", /Made up anime/);
    assert.equal(seen("[data-poster-card-caption]"), true);
    assert.equal(seen("[data-skeleton-caption]"), true, "the placeholder keeps the same room");
  } finally {
    await close();
  }
});

test("whoever hides the names has none, and no room for them", async () => {
  const close = await draw(card, settings(true));
  try {
    assert.equal(seen("[data-poster-card-caption]"), false);
    assert.equal(seen("[data-skeleton-caption]"), false);
  } finally {
    await close();
  }
});

const entry = (id: number, status: string) => ({
  id,
  status,
  progress: 0,
  score: 0,
  private: false,
  media: { id, idMal: id, title: { romaji: `Anime ${id}` }, coverImage: {}, format: "TV" },
});
const lists = {
  "harbor.anilist.collection.v1.7": {
    at: 1,
    groups: [
      { status: "CURRENT", name: "Watching", isCustomList: false, entries: [entry(1, "CURRENT")] },
      { status: "PLANNING", name: "Plan", isCustomList: false, entries: [entry(2, "PLANNING")] },
    ],
  },
};

test("the rows of the own lists take the page's room between them", async () => {
  const close = await draw(
    <div id="place">
      <AnilistRows />
    </div>,
    lists,
    true,
  );
  try {
    const rows = [...document.querySelectorAll('[data-scroll-anchor^="row:anilist:"]')];
    assert.equal(rows.length, 2);
    const holder = rows[0].parentElement!;
    assert.equal(rows[1].parentElement, holder);
    for (const name of ["flex", "flex-col", "gap-[inherit]"])
      assert.ok(holder.classList.contains(name), name);
  } finally {
    await close();
  }
  // The room comes through the page's own box around each row.
  const page = readFileSync(new URL("../src/views/anime.tsx", import.meta.url), "utf8");
  assert.match(page, /data-scroll-anchor=\{`row:\$\{d\.key\}`\}\s+className="gap-\[inherit\] empty:hidden"/);
});

test("without lists nothing is left standing between the page's rows", async () => {
  const close = await draw(
    <div id="place">
      <AnilistRows />
      <MalRows />
    </div>,
  );
  try {
    assert.equal(document.getElementById("place")!.childElementCount, 0);
  } finally {
    await close();
  }
});
