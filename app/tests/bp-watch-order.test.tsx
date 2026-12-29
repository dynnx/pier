// On the TV: the watch order on a title's page, walked with the remote.
import assert from "node:assert/strict";
import test from "node:test";
import { act, mount, open, twoPeople, wait } from "./helpers/two-people.tsx";

const { BpWatchOrderRow, useBpWatchOrder } =
  await import("../src/views/big-picture/detail/bp-watch-order-row.tsx");
const { bpRailStep, setBpRailRoute } = await import("../src/views/big-picture/bp-focus-core.ts");
const { setManualWatchedMany, resetManualWatchedCache } =
  await import("../src/lib/manual-watched.ts");

const step = (id: number, more: object = {}) => ({
  meta: { id: `kitsu:${id}`, type: "series", name: `Part ${id}` },
  kind: "season",
  year: 2000 + id,
  episodes: 2,
  here: false,
  upcoming: false,
  ...more,
});
const steps = [step(1), step(2), step(3, { here: true }), step(4, { upcoming: true })] as never;
const cards = () => [...document.querySelectorAll<HTMLElement>("[data-watch-step]")];
const picture = (at: number) => cards()[at].querySelector<HTMLElement>("button")!;
const names = () => cards().map((el) => el.querySelector("[dir=auto]:not(button *)")?.textContent);

let opened: string[] = [];
const row = (story: string[] | null) => (
  <div data-bp-root>
    <div data-bp-rail-row={0}>
      <button data-bp-focusable data-bp-autofocus="true">
        Play
      </button>
    </div>
    <div data-bp-rail-row={1}>
      <BpWatchOrderRow
        title="Watch order"
        steps={steps}
        story={story}
        otherIds={[]}
        onSelect={(meta) => opened.push(meta.id)}
      />
    </div>
  </div>
);
const shown = async (story: string[] | null, body: () => Promise<void>) => {
  opened = [];
  twoPeople("Pier");
  resetManualWatchedCache();
  setBpRailRoute("watch-order-test");
  const real = HTMLElement.prototype.getBoundingClientRect;
  // The stand-in page has no sizes, and what has none can't take the ring.
  HTMLElement.prototype.getBoundingClientRect = () =>
    ({ left: 0, top: 0, right: 90, bottom: 90, width: 90, height: 90 }) as DOMRect;
  const close = await mount(row(story));
  try {
    await body();
  } finally {
    await close();
    HTMLElement.prototype.getBoundingClientRect = real;
  }
};

test("numbered by release, ticked at once, and Down lands on the open part", () =>
  shown(null, async () => {
    assert.deepEqual(names(), ["1Part 1", "2Part 2", "3Part 3", "4Part 4"]);
    assert.match(cards()[2].textContent!, /You are here/);
    assert.match(cards()[3].textContent!, /Not out yet/);
    assert.ok(!document.querySelector("[role=tab]"), "no story, no choice");
    const play = document.querySelector<HTMLElement>("[data-bp-autofocus]")!;
    assert.equal(bpRailStep(play, "down")?.el, picture(2));
    await act(async () =>
      setManualWatchedMany(
        "kitsu:1",
        [1, 2].map((episode) => ({ season: 1, episode })),
        true,
      ),
    );
    assert.ok(cards()[0].querySelector("[aria-label=Watched]"));
    assert.ok(!cards()[1].querySelector("[aria-label=Watched]"));
  }));

test("a part opens its page, the open one leads up to its buttons", () =>
  shown(null, async () => {
    await act(async () => picture(0).click());
    assert.deepEqual(opened, ["kitsu:1"]);
    await act(async () => picture(2).click());
    assert.deepEqual(opened, ["kitsu:1"]);
    assert.equal(document.querySelector("[data-bp-focus=true]")?.textContent, "Play");
  }));

test("the order of the story is a choice above the row, reached with Up", () =>
  shown(["kitsu:3", "kitsu:1"], async () => {
    assert.equal(names()[0], "1Part 1", "release comes first");
    const tab = bpRailStep(picture(0), "up")!.el;
    assert.equal(tab.textContent, "Release order");
    await act(async () => (tab.nextElementSibling as HTMLElement).click());
    assert.deepEqual(names(), ["1Part 3", "2Part 1", "Part 2", "Part 4"]);
    assert.match(document.body.textContent!, /No fixed place in the story/);
  }));

test("a child isn't shown a part nobody knows the age for", async () => {
  twoPeople("Pier");
  let seen: string[] = [];
  const franchise = [1, 2].map((id) => ({
    meta: { id: `kitsu:99${id}`, type: "series", name: `Part ${id}` },
    isCurrent: id === 1,
    startDate: `200${id}-01-01`,
  })) as never;
  function Page() {
    seen = useBpWatchOrder({ franchise, currentId: "kitsu:991", parts: [], ids: [] }).steps.map(
      (one) => one.meta.id,
    );
    return null;
  }
  const close = await mount(<Page />);
  try {
    await wait();
    assert.deepEqual(seen, ["kitsu:991", "kitsu:992"]);
    await open("Sam");
    await wait(60);
    assert.deepEqual(seen, []);
  } finally {
    await close();
  }
});
