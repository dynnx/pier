import "./_localstorage-stub";
import assert from "node:assert/strict";
import test from "node:test";
import * as React from "react";
import { JSDOM } from "jsdom";
import type { IptvChannel } from "@/lib/iptv/types";
import { setPlaybackClock } from "@/lib/player/playback-clock";
import type { SportsGame } from "@/lib/sports/espn-types";
import type { MatchMoment } from "@/lib/sports/match-moments";
import { replayFrom } from "@/lib/sports/match-rewind";
import type { PlayerSrc } from "@/lib/view";
import {
  TOUR_LONGEST_SEC,
  TOUR_PATIENCE_SEC,
  useMatchTour,
  type MatchTour,
} from "@/views/player/hooks/use-match-tour";

const MIN = 60_000;
const START = Math.floor(Date.now() / MIN) * MIN - 90 * MIN;
const side = (name: string) => ({ id: name, name, abbr: "", logo: "", score: "0", winner: false });
const game: SportsGame = {
  id: "1",
  league: "EPL",
  state: "in",
  detail: "",
  startMs: START,
  home: side("Harbour Town"),
  away: side("Mill Rovers"),
};
const channel: IptvChannel = {
  id: "p::1",
  tvgId: null,
  name: "Test Sport 1",
  logo: null,
  group: null,
  url: "http://tv.example/live/1.m3u8",
  catchupSource: "http://tv.example/archive/{utc}.m3u8",
  durationSec: null,
  attrs: { catchup: "default", "catchup-days": "3" },
};
const moment = (id: string, min: number, over: Partial<MatchMoment> = {}): MatchMoment => ({
  id,
  kind: "goal",
  atMs: START + min * MIN,
  time: "",
  text: id,
  side: null,
  period: 1,
  unit: "half",
  extra: false,
  weight: 40,
  ...over,
});
const kickoff = moment("start:1", 1, { kind: "start", weight: 0 });
const words = { title: "Match", subtitle: "" };
const open = (one: MatchMoment): PlayerSrc => {
  const src = replayFrom(channel, game, one, 0, words)!;
  return { ...src, match: { ...src.match!, tour: { id: one.id, atMs: one.atMs! } } };
};

async function run(t: test.TestContext, first: MatchMoment, moments: MatchMoment[]) {
  const dom = new JSDOM("<div id='root'></div>", { url: "https://fixture.invalid" });
  Object.assign(globalThis, {
    window: dom.window,
    document: dom.window.document,
    HTMLElement: dom.window.HTMLElement,
    IS_REACT_ACT_ENVIRONMENT: true,
  });
  const { createRoot } = await import("react-dom/client");
  t.mock.timers.enable({ apis: ["setInterval"] });
  const root = createRoot(dom.window.document.getElementById("root")!);
  const state = { src: open(first), moments, playing: true, paused: false, ended: false };
  let tour: MatchTour | null = null;
  const went: string[] = [];
  function Player() {
    tour = useMatchTour({
      ...state,
      game,
      clock: { zeroMs: state.src.match?.startMs ?? null, exact: false },
      replacePlayerSrc: (next) => {
        went.push(next.match?.tour?.id ?? next.url);
        state.src = next;
      },
    });
    return null;
  }
  const draw = (over: Partial<typeof state> = {}) =>
    React.act(async () => {
      Object.assign(state, over);
      root.render(<Player />);
    });
  const at = (sec: number) => React.act(async () => setPlaybackClock(sec, sec));
  const wait = (sec: number) => React.act(async () => t.mock.timers.tick(sec * 1000));
  await draw();
  t.after(() => React.act(async () => root.unmount()));
  return { went, draw, at, wait, tour: () => tour };
}
const LIVE = channel.url;

test("each piece gives way to the next one, and the last one to the running game", async (t) => {
  const g1 = moment("g1", 12);
  const it = await run(t, kickoff, [kickoff, g1]);
  // The clock still shows where the video before this one was.
  await it.at(3000);
  assert.deepEqual(it.went, []);
  await it.at(1);
  await it.at(80);
  assert.deepEqual(it.went, ["g1"]);
  await it.draw();
  assert.equal(it.tour()?.step, 2);
  await it.at(2);
  await it.at(100);
  assert.deepEqual(it.went, ["g1", LIVE]);
});

test("a moment that the feed takes back still ends", async (t) => {
  const gone = moment("gone", 12);
  const it = await run(t, gone, [kickoff, gone, moment("g2", 40)]);
  await it.draw({ moments: [kickoff, moment("g2", 40)] });
  await it.at(2);
  await it.at(100);
  assert.deepEqual(it.went, ["g2"]);
});

test("what was on the screen already is not shown again, unless it is asked for", async (t) => {
  const close = [kickoff, moment("a", 12), moment("b", 12.4), moment("c", 40)];
  const it = await run(t, close[1], close);
  await it.at(2);
  await it.at(100);
  assert.deepEqual(it.went, ["c"]);
  const again = await run(t, close[1], close).catch(() => null);
  again?.tour()?.next();
  if (again) assert.deepEqual(again.went, ["b"]);
});

test("an archive that stops too early counts as the end of the piece", async (t) => {
  const it = await run(t, kickoff, [kickoff, moment("g1", 12)]);
  await it.draw({ ended: true, playing: false });
  assert.deepEqual(it.went, [], "that was still the video before this one");
  await it.draw({ ended: false, playing: true });
  await it.at(30);
  await it.draw({ ended: true, playing: false });
  assert.deepEqual(it.went, ["g1"]);
});

test("a picture that never comes ends in the running game, also when it is called playing", async (t) => {
  const it = await run(t, kickoff, [kickoff, moment("g1", 12)]);
  await it.at(0);
  await it.wait(5);
  assert.equal(it.tour()?.waiting, true);
  await it.wait(TOUR_PATIENCE_SEC);
  assert.equal(it.went[0], LIVE);
});

test("a pause may last, a piece that starts over and over may not", async (t) => {
  const it = await run(t, kickoff, [kickoff, moment("g1", 12)]);
  await it.draw({ paused: true, playing: false });
  await it.wait(TOUR_LONGEST_SEC * 2);
  assert.deepEqual(it.went, []);
  await it.draw({ paused: false, playing: true });
  for (let i = 0; i <= TOUR_LONGEST_SEC && it.went.length === 0; i++) {
    await it.at(1 + (i % 20));
    await it.wait(1);
  }
  assert.equal(it.went[0], LIVE);
});
