// A long season drawn bit by bit: the list goes on to its last episode, also after it was shown as numbers.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { after, test } from "node:test";
import { act, find, openFirstRun } from "./helpers/first-run-dom.tsx";

const { createElement, useCallback, useRef, useState } = await import("react");
const { EpisodePlace } = await import("../src/views/detail/anime-source/episode-place.tsx");
const { ListEnd } = await import("../src/views/detail/anime-episodes/list-end.tsx");
Object.assign(window.HTMLElement.prototype, { scrollIntoView() {} });
const watching = new Map<Element, (seen: { isIntersecting: boolean }[]) => void>();
class Watcher {
  mine: Element[] = [];
  constructor(readonly tell: (seen: { isIntersecting: boolean }[]) => void) {}
  observe(el: Element) {
    this.mine.push(el);
    watching.set(el, this.tell);
  }
  unobserve() {}
  disconnect() {
    for (const el of this.mine) if (watching.get(el) === this.tell) watching.delete(el);
  }
}
Object.assign(globalThis, { ResizeObserver: Watcher, IntersectionObserver: Watcher });
Object.assign(window, { ResizeObserver: Watcher, IntersectionObserver: Watcher });
after(() => setTimeout(() => process.exit(), 100));

const TOTAL = 170;
const episodes = Array.from({ length: TOTAL }, (_, i) => ({ id: i + 1, number: i + 1, title: "" }));

test("170 episodes: numbers and back, and the list still reaches the last one", async () => {
  const Page = () => {
    const root = useRef<HTMLElement | null>(null);
    const [count, setCount] = useState(20);
    const grow = useCallback(() => setCount((c) => Math.min(TOTAL, c + 20)), []);
    return createElement(
      EpisodePlace,
      {
        kind: "all",
        order: ["online"],
        season: "1",
        meta: { id: "kitsu:1", type: "series", name: "Long" },
        episodes,
        audio: null,
        pick: null,
        onPick() {},
        filesOf: () => [],
        progressFor: () => ({ ratio: 0, watched: false }),
      } as never,
      createElement(
        "div",
        null,
        episodes.slice(0, count).map((e) => createElement("p", { key: e.id, "data-row": e.number })),
        count < TOTAL && createElement(ListEnd, { root, margin: "0px", count, onNear: grow }),
      ),
    );
  };
  const { unmount } = await openFirstRun({}, {}, { setup: Page as never });
  const rows = () => document.querySelectorAll("[data-row]").length;
  const scrollDown = () =>
    act(() => {
      const end = find("[data-list-end]");
      if (end) watching.get(end)?.([{ isIntersecting: true }]);
    });
  try {
    await act(() => find('button[data-list="numbers"]')!.click());
    assert.equal(rows(), 0);
    assert.equal(document.querySelectorAll("[data-ep]").length, TOTAL);
    await act(() => find('button[data-list="pictures"]')!.click());
    assert.equal(rows(), 20);
    for (let i = 0; i < 8; i++) await scrollDown();
    assert.equal(rows(), TOTAL);
    assert.equal(find("[data-list-end]"), null);
  } finally {
    await unmount();
  }
});

test("the anime page's lists end in the part that watches itself, and mark filler", () => {
  const page = readFileSync(new URL("../src/views/detail/anime-episodes.tsx", import.meta.url), "utf8");
  assert.equal(page.match(/<ListEnd\b/g)?.length, 2);
  assert.doesNotMatch(page, /new IntersectionObserver/);
  const row = readFileSync(
    new URL("../src/views/detail/anime-episodes/episode-row.tsx", import.meta.url),
    "utf8",
  );
  assert.match(row, /<FillerBadge/);
});
