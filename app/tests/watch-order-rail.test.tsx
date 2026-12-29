// The watch order on the page: numbered, ticked, with "you are here", and the story only as a choice.
import assert from "node:assert/strict";
import test from "node:test";
import { act, click, find, openFirstRun } from "./helpers/first-run-dom.tsx";

const { createElement } = await import("react");
const { WatchOrder } = await import("../src/views/detail/watch-order-rail.tsx");
const { useView } = await import("../src/lib/view.tsx");
const { setManualWatchedMany } = await import("../src/lib/manual-watched.ts");

const step = (id: number, more: object = {}) => ({
  meta: { id: `kitsu:${id}`, type: "series", name: `Part ${id}` },
  kind: "season",
  year: 2000 + id,
  episodes: 2,
  here: false,
  upcoming: false,
  ...more,
});
const steps = [step(1), step(2, { here: true }), step(3), step(4, { upcoming: true })] as never;
const names = () =>
  [...document.querySelectorAll("[data-watch-order] button:not([aria-pressed]) .line-clamp-2")].map(
    (el) => el.textContent,
  );
const card = (name: string) =>
  [...document.querySelectorAll<HTMLElement>("[data-watch-order] button")].find((b) =>
    b.textContent?.includes(name),
  );

let opened: string | undefined;
const shown = async (story: string[] | null, body: () => Promise<void>) => {
  const Page = () => {
    opened = useView().meta?.id;
    return createElement(WatchOrder, { steps, story, otherIds: [] });
  };
  const { unmount } = await openFirstRun({}, {}, { setup: Page });
  try {
    await body();
  } finally {
    await unmount();
  }
};

test("numbered by release, and the tick comes the moment the last episode is ticked", () =>
  shown(null, async () => {
    assert.deepEqual(names(), ["1Part 1", "2Part 2", "3Part 3", "4Part 4"]);
    assert.match(find("[aria-current=step]")!.textContent!, /Part 2.*You are here/);
    assert.ok(!find("[aria-pressed]"), "no story, no choice");
    await act(() => setManualWatchedMany("kitsu:1", [{ season: 1, episode: 1 }], true));
    assert.match(card("Part 1")!.textContent!, /1 of 2 seen/);
    await act(() => setManualWatchedMany("kitsu:1", [{ season: 1, episode: 2 }], true));
    assert.ok(card("Part 1")!.querySelector("[aria-label=Watched]"));
    assert.ok(!card("Part 3")!.querySelector("[aria-label=Watched]"));
    await act(() => setManualWatchedMany("kitsu:1", [{ season: 1, episode: 2 }], false));
    assert.ok(!card("Part 1")!.querySelector("[aria-label=Watched]"));
  }));

test("a part opens its page, the open one doesn't open again", () =>
  shown(null, async () => {
    await click(find("[aria-current=step]"));
    assert.equal(opened, undefined);
    await click(card("Part 3"));
    assert.equal(opened, "kitsu:3");
  }));

test("the story is a choice, and what has no place in it stands apart without a number", () =>
  shown(["kitsu:3", "kitsu:1", "kitsu:2"], async () => {
    assert.deepEqual(names(), ["1Part 1", "2Part 2", "3Part 3", "4Part 4"], "release first");
    await click(document.querySelectorAll<HTMLElement>("[aria-pressed]")[1]);
    assert.deepEqual(names(), ["1Part 3", "2Part 1", "3Part 2", "Part 4"]);
    await click(document.querySelectorAll<HTMLElement>("[aria-pressed]")[0]);
    assert.deepEqual(names(), ["1Part 1", "2Part 2", "3Part 3", "4Part 4"]);
  }));

test("a story of parts that aren't on the list is no choice", () =>
  shown(["kitsu:81", "kitsu:1"], async () => assert.ok(!find("[aria-pressed]"))));
