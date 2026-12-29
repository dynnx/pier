// The X on a joined card of Continue Reading takes every copy off, and nothing else (BUG 992).
import assert from "node:assert/strict";
import test from "node:test";
import "./helpers/picker-dom.tsx";
import * as React from "react";

const { createRoot } = await import("react-dom/client");
const { SettingsProvider } = await import("../src/lib/settings.tsx");
const { ProfilesProvider, useProfiles } = await import("../src/lib/profiles.tsx");
const { ContextMenuProvider } = await import("../src/lib/context-menu.tsx");
const { ViewProvider } = await import("../src/lib/view.tsx");
const { AuthProvider } = await import("../src/lib/auth.tsx");
const { AnilistProvider } = await import("../src/lib/anilist/provider.tsx");
const { MangaFavoritesProvider } = await import("../src/lib/manga-favorites.tsx");
const { TogetherProvider } = await import("../src/lib/together/provider.tsx");
const { MangaContinue } = await import("../src/views/manga/manga-continue.tsx");
const { StudioContinueReading } =
  await import("../src/views/home/studio/studio-continue-reading.tsx");
const progress = await import("../src/lib/manga-progress.ts");
const { linkListing } = await import("../src/lib/manga/reading-links.ts");

Object.assign(globalThis, {
  // Everything is on screen.
  IntersectionObserver: class {
    tell: (entries: unknown[], self: unknown) => void;
    constructor(tell: (entries: unknown[], self: unknown) => void) {
      this.tell = tell;
    }
    observe(target: Element) {
      const rect = { width: 300, height: 200, top: 0, left: 0, right: 300, bottom: 200 };
      queueMicrotask(() =>
        this.tell(
          [{ target, isIntersecting: true, intersectionRatio: 1, boundingClientRect: rect }],
          this,
        ),
      );
    }
    unobserve() {}
    disconnect() {}
  },
  ResizeObserver: class {
    observe() {}
    unobserve() {}
    disconnect() {}
  },
});
globalThis.fetch = async () => {
  throw new TypeError("no internet");
};

for (const look of ["classic", "studio"] as const)
  test(`${look}: one card for both copies, and the X takes both off`, async () => {
    let pid = "default";
    const resumed: string[] = [];
    const Row = () => {
      pid = useProfiles().activeId ?? "default";
      const props = {
        title: "Continue Reading",
        onResume: (entry: { id: string }) => void resumed.push(entry.id),
        onOpen: () => {},
      };
      return look === "classic" ? (
        <MangaContinue {...props} />
      ) : (
        <StudioContinueReading {...props} />
      );
    };
    const box = document.getElementById("root")!.appendChild(document.createElement("div"));
    const root = createRoot(box);
    await React.act(async () =>
      root.render(
        <SettingsProvider>
          <ProfilesProvider>
            <AuthProvider>
              <TogetherProvider>
                <ViewProvider>
                  <ContextMenuProvider>
                    <AnilistProvider>
                      <MangaFavoritesProvider>
                        <Row />
                      </MangaFavoritesProvider>
                    </AnilistProvider>
                  </ContextMenuProvider>
                </ViewProvider>
              </TogetherProvider>
            </AuthProvider>
          </ProfilesProvider>
        </SettingsProvider>,
      ),
    );
    const now = Date.now();
    const save = (id: string, title: string, chapter: string, updatedAt: number) =>
      progress.recordMangaProgress(pid, {
        id,
        title,
        chapterId: `${id}-c`,
        chapterNumber: chapter,
        chapterLabel: `Chapter ${chapter}`,
        page: 2,
        totalPages: 20,
        updatedAt,
      });
    linkListing("one::7", { key: "a:5", id: 5, title: "Made Up Oni", altTitles: [], genres: [] });
    try {
      await React.act(async () => {
        save("one::7", "Made Up Oni", "151", now - 3000);
        save("s::x", "Another", "34", now - 2000);
        save("two::9", "Made Up Oni", "158", now - 1000);
        progress.recordMangaChapterRead(pid, "one::7", "c150");
      });
      await React.act(async () => new Promise((done) => setTimeout(done, 200)));
      const off = () => [
        ...document.querySelectorAll<HTMLButtonElement>(
          'button[aria-label="Remove from continue reading"]',
        ),
      ];
      const text = () => document.getElementById("root")!.textContent ?? "";
      assert.equal(off().length, 2);
      assert.match(text(), /Chapter 158/);
      assert.doesNotMatch(text(), /Chapter 151/);
      const card = off()[0].parentElement!.querySelector("button")!;
      await React.act(async () => card.click());
      assert.deepEqual(resumed, ["two::9"]);
      await React.act(async () => off()[0].click());
      assert.equal(off().length, 1);
      assert.deepEqual(
        progress.listMangaProgress(pid).map((entry) => entry.id),
        ["s::x"],
      );
      assert.deepEqual(progress.listReadMangaChapters(pid, "one::7"), ["c150"]);
    } finally {
      await React.act(async () => root.unmount());
      progress.removeMangaProgress(pid);
    }
  });
