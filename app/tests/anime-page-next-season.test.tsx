// The next episode belongs to the season it was started from, also while another one is looked at.
import assert from "node:assert/strict";
import { after, test } from "node:test";
import { act, find, openFirstRun, pause } from "./helpers/first-run-dom.tsx";

const { createElement } = await import("react");
const { EpisodePlace } = await import("../src/views/detail/anime-source/episode-place.tsx");
const { PLAY_HERE_EVENT } = await import("../src/lib/anime-source.ts");
Object.assign(window.HTMLElement.prototype, { scrollIntoView() {} });
class Watcher {
  observe() {}
  unobserve() {}
  disconnect() {}
}
Object.assign(globalThis, { ResizeObserver: Watcher, IntersectionObserver: Watcher });
Object.assign(window, { ResizeObserver: Watcher, IntersectionObserver: Watcher });
after(() => setTimeout(() => process.exit(), 100));

// Every season of an anime counts its episodes from 1, and is a title of its own.
const season = (n: number) => ({
  meta: { id: `kitsu:${n}`, type: "series", name: `Season ${n}` },
  episodes: [1, 2, 3].map((number) => ({ id: n * 100 + number, number, title: `S${n}` })),
});
let look: (n: number) => void = () => {};

test("another season is looked at: the next episode is not marked there, but in its own", async () => {
  const { useState } = await import("react");
  const Page = () => {
    const [n, setN] = useState(1);
    look = setN;
    const { meta, episodes } = season(n);
    return createElement(EpisodePlace, {
      kind: "all",
      order: ["online"],
      season: String(n),
      meta,
      episodes,
      audio: null,
      pick: null,
      onPick() {},
      filesOf: () => [],
      progressFor: () => ({ ratio: 0, watched: false }),
    } as never);
  };
  const { unmount } = await openFirstRun(
    {},
    {},
    { setup: Page as never },
  );
  await act(() => find('button[data-list="numbers"]')!.click());
  const marked = () => find("[data-ep][aria-current]")?.textContent ?? null;
  const play = (number: number) =>
    act(() => {
      const detail = {
        meta: season(1).meta,
        episode: { season: 1, episode: number },
        resume: false,
      };
      window.dispatchEvent(new CustomEvent(PLAY_HERE_EVENT, { detail }));
    });
  // Somebody who is asked and has not answered yet: the search goes on.
  globalThis.fetch = (() => new Promise(() => {})) as never;
  const { activeProfileId } = await import("../src/lib/addon-store.ts");
  const slow = {
    id: "test.slow",
    transportUrl: "https://slow.example.test/manifest.json",
    installedAt: 1,
    manifest: {
      id: "test.slow",
      name: "Slow",
      version: "1.0.0",
      resources: ["stream"],
      types: ["series", "anime"],
      catalogs: [],
    },
  };
  localStorage.setItem(`harbor.installed-addons.${activeProfileId()}`, JSON.stringify([slow]));
  await act(async () => void window.dispatchEvent(new window.CustomEvent("harbor:addons-changed")));
  try {
    await play(1);
    await pause(50);
    assert.equal(marked(), "1");
    await act(() => look(2));
    assert.ok(find('[data-ep="2"]'), "the other season's list is there");
    assert.equal(marked(), null);
    // What the player asks for when the episode is over.
    await play(2);
    await pause(50);
    assert.equal(marked(), null, "episode 2 of the other season does not play");
    await act(() => look(1));
    assert.equal(marked(), "2");
  } finally {
    await unmount();
  }
});
