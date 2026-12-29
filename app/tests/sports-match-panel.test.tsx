import "./_localstorage-stub";
import assert from "node:assert/strict";
import test from "node:test";
import * as React from "react";
import { JSDOM } from "jsdom";
import { MatchMomentsPanel } from "@/components/player/match-moments-panel";
import type { MatchMoment } from "@/lib/sports/match-moments";
import type { MatchMomentsControl } from "@/views/player/hooks/use-match-moments";

const T0 = Date.UTC(2026, 11, 19, 12, 30);
const side = (name: string) => ({ id: name, name, abbr: "", logo: "", score: "0", winner: false });
const moment = (id: string, over: Partial<MatchMoment>): MatchMoment => ({
  id,
  kind: "goal",
  atMs: T0,
  time: "",
  text: "",
  side: null,
  period: 1,
  unit: "half",
  extra: false,
  weight: 1,
  ...over,
});
const start = moment("start:1", { kind: "start" });
const goal = moment("g", { atMs: T0 + 600_000, time: "10'", text: "Goal by Nine", side: "home" });

async function open(over: Partial<MatchMomentsControl>) {
  const dom = new JSDOM("<div id='root'></div>", { url: "https://fixture.invalid" });
  Object.assign(globalThis, {
    window: dom.window,
    document: dom.window.document,
    HTMLElement: dom.window.HTMLElement,
    IS_REACT_ACT_ENVIRONMENT: true,
  });
  const calls: string[] = [];
  const control: MatchMomentsControl = {
    game: {
      id: "1",
      league: "EPL",
      state: "post",
      detail: "",
      startMs: T0,
      home: side("Harbour Town"),
      away: side("Mill Rovers"),
    },
    moments: [start, goal],
    clock: { zeroMs: T0 - 60_000, exact: false },
    durationSec: 7200,
    covered: false,
    setCovered: (covered) => calls.push(`cover ${covered}`),
    reachable: () => true,
    jump: (one) => calls.push(`jump ${one.id}`),
    nextStart: () => start,
    tour: null,
    startIsNear: () => true,
    setStart: () => calls.push("set"),
    forgetStart: () => calls.push("forget"),
    ...over,
  };
  const { createRoot } = await import("react-dom/client");
  const root = createRoot(dom.window.document.getElementById("root")!);
  const menu: boolean[] = [];
  await React.act(async () =>
    root.render(
      <MatchMomentsPanel control={control} visible onOpenChange={(value) => menu.push(value)} />,
    ),
  );
  const text = () => dom.window.document.body.textContent ?? "";
  const press = (label: string) =>
    React.act(async () => {
      const button = [...dom.window.document.querySelectorAll("button")].find((one) =>
        (one.textContent || one.getAttribute("aria-label") || "").includes(label),
      );
      assert.ok(button, `no button "${label}" in ${text()}`);
      button.click();
    });
  await press("Key moments");
  return { dom, root, calls, menu, text, press };
}

test("until kick-off is set the times are called a guess, and one press sets it", async () => {
  const it = await open({});
  assert.match(it.text(), /a guess until you set/);
  assert.match(it.text(), /about 11:00/);
  await it.press("Start of the game is right now");
  await it.press("Goal by Nine");
  assert.deepEqual(it.calls, ["set", "jump g"]);
  await React.act(async () => it.root.unmount());
  assert.deepEqual(it.menu, [true, false], "the controls may hide again");
});

test("a video nobody knows the time of shows no times at all", async () => {
  const it = await open({ clock: { zeroMs: null, exact: false }, reachable: () => false });
  assert.match(it.text(), /does not know yet/);
  assert.doesNotMatch(it.text(), /about|\d:\d\d/);
  await it.press("Goal by Nine");
  assert.deepEqual(it.calls, []);
  await React.act(async () => it.root.unmount());
});

test("once it is set the times are plain and the start can be set again", async () => {
  const it = await open({ clock: { zeroMs: T0 - 60_000, exact: true } });
  assert.match(it.text(), /11:00/);
  assert.doesNotMatch(it.text(), /about|guess|right now/);
  await it.press("Set the start again");
  await it.press("Hide scores");
  assert.deepEqual(it.calls, ["forget", "cover true"]);
  await React.act(async () => it.root.unmount());
});

test("Escape closes the list and nothing behind it", async () => {
  const it = await open({});
  let behind = 0;
  it.dom.window.addEventListener("keydown", () => behind++);
  await React.act(async () => {
    it.dom.window.document.body.dispatchEvent(
      new it.dom.window.KeyboardEvent("keydown", { key: "Escape", bubbles: true }),
    );
  });
  assert.equal(it.dom.window.document.querySelector("[role=dialog]"), null);
  assert.equal(behind, 0);
  await React.act(async () => it.root.unmount());
});

test("far from any start the start has to be found before it can be set", async () => {
  const it = await open({ startIsNear: () => false });
  assert.doesNotMatch(it.text(), /right now/);
  await it.press("Find the start of the game");
  assert.deepEqual(it.calls, ["jump start:1"]);
  await React.act(async () => it.root.unmount());
});

test("on the way to live the moment is named, and never while scores are covered", async () => {
  const live: string[] = [];
  const tour = {
    moment: goal,
    step: 2,
    total: 5,
    waiting: false,
    next: () => live.push("next"),
    live: () => live.push("live"),
  };
  const it = await open({ tour });
  assert.match(it.text(), /Goal by Nine · 10' · Goal · 2 of 5/);
  await it.press("Next moment");
  await it.press("Go to live");
  assert.deepEqual(live, ["next", "live"]);
  await React.act(async () => it.root.unmount());
  const hidden = await open({ tour, covered: true, moments: [start] });
  assert.match(hidden.text(), /Go to live/);
  assert.doesNotMatch(hidden.text(), /Nine|Goal|of 5/, "not even how many there are");
  await React.act(async () => hidden.root.unmount());
});
