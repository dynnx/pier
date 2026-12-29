// Right-click on the cards that stood for a title without having Pier's own menu.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { JSDOM } from "jsdom";
import * as React from "react";
import { act } from "react";
import { createRoot } from "react-dom/client";

const dom = new JSDOM('<div id="root"></div>', { url: "https://fixture.invalid" });
for (const key of [
  "window",
  "document",
  "HTMLElement",
  "Element",
  "Node",
  "localStorage",
  "MouseEvent",
  "KeyboardEvent",
  "CustomEvent",
  "MutationObserver",
])
  (globalThis as any)[key] = key === "window" ? dom.window : (dom.window as any)[key];
(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

const { episodeMenuTarget, newEpisodeMeta, newEpisodePlay } =
  await import("../src/components/context-menu/episode-target.tsx");
const { ContextMenuProvider, useCardMenu, useContextMenu } =
  await import("../src/lib/context-menu.tsx");
const { calendarEpisodeExact, calendarItemOut } = await import("../src/views/calendar/use-calendar-menu.ts");

const EP = {
  key: "tt9100001:2:5",
  seriesId: "tt9100001",
  seriesName: "Lantern Bay",
  season: 2,
  episode: 5,
  title: "Fog Signal",
  still: null,
  poster: "https://pics.example/p.jpg",
  released: 1,
};
const target = (over: any = {}, play: any = () => {}) =>
  episodeMenuTarget(
    {
      meta: newEpisodeMeta(EP as any),
      episode: newEpisodePlay(EP as any),
      out: true,
      openDetails: () => {},
      ...over,
    },
    (key: string) => key,
    play,
  );

test("an episode that is out plays, marks and clears that very episode", async () => {
  const played: unknown[] = [];
  let gone = 0;
  const made = target({ onDismiss: () => gone++ }, (meta: any, ep: any) =>
    void played.push([meta.id, ep.season, ep.episode]),
  );
  assert.equal(made.meta.id, "tt9100001");
  assert.equal(made.meta.type, "series");
  assert.equal(made.watchScope, "episode");
  assert.deepEqual([made.episode!.season, made.episode!.episode], [2, 5]);
  const [play] = made.primary!.actions();
  assert.equal(play.label, "Play episode");
  await play.run!();
  assert.deepEqual(played, [["tt9100001", 2, 5]]);
  const extra = made.extra!.actions();
  assert.deepEqual(
    extra.map((a) => a.label),
    ["Share as link", "Dismiss"],
  );
  await extra[1].run!();
  assert.equal(gone, 1);
});

test("an episode that is not out yet offers no play and no episode mark", () => {
  const made = target({ out: false });
  assert.equal(made.primary, undefined);
  assert.equal(made.episode, undefined);
  assert.equal(made.watchScope, undefined);
  assert.equal(typeof made.openDetails, "function");
  assert.deepEqual(
    made.extra!.actions().map((a) => a.label),
    ["Share as link"],
  );
});

test("a window closes before its episode plays", async () => {
  const order: string[] = [];
  const made = target({ beforePlay: () => order.push("close") }, () => void order.push("play"));
  await made.primary!.actions()[0].run!();
  assert.deepEqual(order, ["close", "play"]);
});

test("a calendar entry counts as out by its time, else by its day", () => {
  const item = { releaseDate: "2020-01-01" } as any;
  assert.equal(calendarItemOut(item), true);
  assert.equal(calendarItemOut({ ...item, releaseDate: "2999-01-01" }), false);
  assert.equal(calendarItemOut({ ...item, releaseAtMs: 10 }, 9), false);
  assert.equal(calendarItemOut({ ...item, releaseAtMs: 10 }, 10), true);
});

test("a sequel anime counted as season 1 of its own entry is never played from the calendar", () => {
  assert.equal(calendarEpisodeExact({ id: "mal:9100200:1:5" } as any), false);
  assert.equal(calendarEpisodeExact({ id: "tt9100001:2:5" } as any), true);
  assert.equal(calendarEpisodeExact({ id: "tmdb:tv:91000:2:5" } as any), true);
});

test("a card opens the menu from anywhere on it and the menu outlives the card", async () => {
  let shown: any = null;
  let hide!: () => void;
  function Card() {
    const menu = useCardMenu();
    return (
      <div onContextMenu={menu(() => target())}>
        <button id="card">Lantern Bay</button>
        <button id="x">x</button>
      </div>
    );
  }
  function App() {
    const [on, setOn] = React.useState(true);
    hide = () => setOn(false);
    shown = useContextMenu().state;
    return on ? <Card /> : null;
  }
  const root = createRoot(document.getElementById("root")!);
  await act(async () => root.render(<ContextMenuProvider children={<App />} />));
  for (const id of ["card", "x"]) {
    const event = new dom.window.MouseEvent("contextmenu", {
      bubbles: true,
      cancelable: true,
      clientX: 5,
      clientY: 5,
    });
    await act(async () => void document.getElementById(id)!.dispatchEvent(event));
    assert.equal(event.defaultPrevented, true, "no browser menu");
    assert.equal(shown.target.meta.id, "tt9100001");
    assert.equal(shown.phase, "open");
  }
  await act(async () => hide());
  await act(async () => new Promise((done) => setTimeout(done, 400)));
  assert.equal(shown.phase, "open");
  assert.equal(shown.target.primary.actions()[0].label, "Play episode");
  await act(async () => root.unmount());
});

test("every card that shows a title asks for the menu", () => {
  for (const file of [
    "views/home/studio/studio-episode-card.tsx",
    "views/home/new-episodes-section.tsx",
    "views/home/episode-rows.tsx",
    "views/home/studio/studio-live-card.tsx",
    "views/calendar/calendar-chip.tsx",
    "views/calendar/studio-calendar.tsx",
    "views/calendar/day-modal.tsx",
    "chrome/studio/rail-titles.tsx",
    "views/library/anilist-entry-card.tsx",
    "views/library/mal-entry-card.tsx",
    "views/kids/kids-hero.tsx",
    "views/christmas/christmas-pick.tsx",
    "views/christmas/christmas-festival.tsx",
    "views/detail/watch-order-rail.tsx",
    "views/curated-list/registry-entry.tsx",
    "components/bookmarks-popover.tsx",
    "components/shared-title-card.tsx",
    "views/feed.tsx",
    "views/wrapped/cards.tsx",
    "views/profile/watch-now-card.tsx",
  ]) {
    const source = readFileSync(new URL(`../src/${file}`, import.meta.url), "utf8");
    assert.match(source, /onContextMenu=\{/, file);
  }
});

test("View details follows the card's own way of opening", () => {
  const menu = readFileSync(new URL("../src/components/context-menu.tsx", import.meta.url), "utf8");
  assert.match(menu, /if \(openDetails\) openDetails\(\);/);
});
