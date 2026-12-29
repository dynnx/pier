import "./_localstorage-stub";
import assert from "node:assert/strict";
import test from "node:test";
import type { IptvChannel } from "../src/lib/iptv/types";
import type { SportsGame } from "../src/lib/sports/espn-types";
import type { MatchMoment, MomentKind } from "../src/lib/sports/match-moments";
import {
  forgetVideoSync,
  isNearStart,
  rereadVideoSync,
  savedSync,
  secondOf,
  setVideoSync,
  startToSet,
  videoClock,
  videoKey,
  videoMarks,
} from "../src/lib/sports/match-video";
import {
  clipOf,
  nextStop,
  recordingsOf,
  recordingSource,
  replaySource,
  rewindMs,
  tourPlan,
  worthCatchingUp,
} from "../src/lib/sports/match-rewind";
import { findMatch } from "../src/lib/sports/find-match";
import { isDurableKey } from "../src/lib/durable-store";

const T0 = Date.UTC(2026, 11, 19, 12, 30, 7);
const MIN = 60_000;
const moment = (id: string, kind: MomentKind, min: number | null, weight = 20): MatchMoment => ({
  id,
  kind,
  atMs: min === null ? null : T0 + min * MIN,
  time: "",
  text: id,
  side: null,
  period: kind === "period" ? 2 : 1,
  unit: "half",
  extra: false,
  weight,
});
const list = [
  moment("ko", "start", 0, 0),
  moment("g1", "goal", 10),
  moment("ht", "period", 65, 0),
  moment("g2", "goal", 70),
];
const side = (name: string) => ({ id: name, name, abbr: "", logo: "", score: "0", winner: false });
const game: SportsGame = {
  id: "7",
  league: "EPL",
  state: "in",
  detail: "",
  startMs: T0 - 7000,
  home: side("Harbour Town"),
  away: side("Mill Rovers"),
};
const channel = (more: Partial<IptvChannel> = {}): IptvChannel => ({
  id: "p::1",
  tvgId: null,
  name: "Test Sport 1",
  logo: null,
  group: null,
  url: "http://tv.example/live/u/p/9.ts",
  catchupSource: null,
  durationSec: null,
  attrs: { catchup: "xtream", "catchup-days": "3" },
  ...more,
});

test("without a press nothing is exact and the bar gets no marks", () => {
  const unknown = videoClock(null, undefined);
  assert.deepEqual(unknown, { zeroMs: null, exact: false });
  assert.equal(secondOf(list[1], unknown), null);
  const rough = videoClock(T0 - 5 * MIN, undefined);
  assert.equal(rough.exact, false);
  assert.equal(secondOf(list[1], rough), 15 * 60);
  assert.deepEqual(videoMarks(list, rough, 9000), []);
});

test("one press on kick-off places everything, and is kept for that video only", () => {
  setVideoSync("recording:a", T0 - 5 * MIN, T0, 340);
  setVideoSync("file:b", null, T0, 100);
  rereadVideoSync();
  const a = videoClock(T0 - 5 * MIN, savedSync("recording:a"));
  assert.equal(a.exact, true);
  assert.equal(secondOf(list[1], a), 940);
  const b = videoClock(null, savedSync("file:b"));
  assert.equal(secondOf(list[1], b), 700);
  assert.equal(savedSync("recording:c"), undefined);
  assert.equal(isDurableKey("harbor.sports.video-sync.v1"), true);
  assert.deepEqual(
    videoMarks(list, a, 1200).map((one) => [one.moment.id, one.startSec]),
    [
      ["ko", 340],
      ["g1", 930],
    ],
  );
  forgetVideoSync("recording:a");
  assert.equal(videoClock(T0, savedSync("recording:a")).exact, false);
});

test("a press half an hour from any start is not taken for one", () => {
  const clock = videoClock(T0 - MIN, undefined);
  assert.equal(isNearStart(list[0], clock, 60 + 9 * 60), true);
  assert.equal(isNearStart(list[0], clock, 60 + 29 * 60), false);
  assert.equal(isNearStart(list[0], videoClock(null, undefined), 60 + 29 * 60), true);
});

test("the delay of a channel still counts when it opens at another time", () => {
  setVideoSync("catchup:x", T0 - 10 * MIN, T0, 640);
  const later = videoClock(T0 + 60 * MIN, savedSync("catchup:x"));
  assert.equal(secondOf(list[3], later), 10 * 60 + 40);
});

test("saved values that are damaged or of another kind count as not set", () => {
  localStorage.setItem(
    "harbor.sports.video-sync.v1",
    JSON.stringify({ a: null, b: { lagMs: "x" }, c: { zeroMs: 5 }, d: [] }),
  );
  rereadVideoSync();
  assert.equal(savedSync("a"), undefined);
  assert.equal(savedSync("b"), undefined);
  // Set when the start was unknown: it says nothing once the start is known.
  assert.equal(videoClock(T0, savedSync("c")).exact, false);
  localStorage.setItem("harbor.sports.video-sync.v1", "not json");
  rereadVideoSync();
  assert.equal(savedSync("c"), undefined);
});

test("a video that began after kick-off is set by the start that is near", () => {
  const rough = videoClock(T0 + 30 * MIN, undefined);
  assert.equal(startToSet(list, rough, 34 * 60)?.id, "ht");
  assert.equal(startToSet(list, videoClock(null, undefined), 34 * 60)?.id, "ko");
  assert.equal(startToSet([moment("x", "goal", 1)], rough, 0), null);
});

test("only a channel that says so can be wound back, and no further than it keeps", () => {
  assert.equal(rewindMs(channel()), 3 * 24 * 60 * MIN);
  assert.equal(rewindMs(channel({ attrs: {} })), 0);
  assert.equal(rewindMs(channel({ attrs: { catchup: "0" } })), 0);
  assert.equal(rewindMs(channel({ attrs: { catchup: "xtream", "catchup-days": "0" } })), 0);
  const now = T0 + 80 * MIN;
  const words = { title: "A", subtitle: "B" };
  const src = replaySource(channel(), game, T0 + 9.5 * MIN, words, {}, now)!;
  assert.match(src.url, /\/timeshift\/u\/p\/\d+\/2026-12-19:12-39\/9\.ts$/);
  assert.equal(src.match?.startMs, Date.UTC(2026, 11, 19, 12, 39));
  assert.equal(src.isReplay, true);
  assert.ok(!src.match!.key.includes("http"));
  assert.equal(replaySource(channel(), game, T0, words, {}, T0 + 4 * 24 * 60 * MIN), null);
  assert.equal(replaySource(channel({ attrs: {} }), game, T0, words, {}, now), null);
  assert.equal(replaySource(channel(), game, now + 5 * MIN, words, {}, now), null);
  assert.notEqual(videoKey(src.match!, game), videoKey(src.match!, { ...game, id: "8" }));
});

test("a recording belongs to a game by both names and the time it was made", () => {
  const rec = (title: string, min: number, seconds = 7200) => ({
    path: `/r/${title}.ts`,
    title,
    channel: "Test Sport 1",
    startedAtMs: T0 + min * MIN,
    seconds,
    bytes: 1,
  });
  const good = rec("Harbour Town v Mill Rovers", -5);
  const found = recordingsOf(game, [
    good,
    rec("Harbour Town v Lake City", -5),
    rec("Harbour Town v Mill Rovers", -3000),
    rec("Harbour Town v Mill Rovers", 0, 60),
    // The second game of the same day between the two.
    rec("Harbour Town v Mill Rovers", 200),
    rec("Classic: Harbour Town v Mill Rovers", -5),
  ]);
  assert.deepEqual(found, [good]);
  assert.equal(recordingSource(good, game).match?.startMs, good.startedAtMs);
});

test("a title is looked up only when it names two sides, and only a clear answer counts", async () => {
  const asked: string[] = [];
  const slice = async (key: string) => {
    asked.push(key);
    return key.startsWith("SOCCER_ALL") ? [game, { ...game, id: "9", home: side("Else") }] : [];
  };
  const when = { startMs: T0 - 5 * MIN, endMs: T0 + 120 * MIN };
  assert.equal(await findMatch({ title: "Evening news", ...when }, slice), null);
  assert.equal(
    await findMatch({ title: "Evening News - Local: at six", ...when }, async () => []),
    null,
  );
  assert.equal(asked.length, 0);
  const title = "Harbour Town - Mill Rovers";
  assert.equal((await findMatch({ title, ...when }, slice))?.id, "7");
  const before = asked.length;
  await findMatch({ title, ...when }, slice);
  await findMatch({ title: `${title} (repeat)`, ...when }, slice);
  assert.equal(asked.length, before, "another title of that day asks nothing again");
  assert.equal(await findMatch({ title: "Nobody v Noone", ...when }, slice), null);
  assert.ok(asked.length <= 20);
  const twice = async () => [game, { ...game, id: "77" }];
  assert.equal(await findMatch({ title: `${title} 2`, ...when }, twice), null);
  const broken = async () => {
    throw new Error("offline");
  };
  await assert.rejects(findMatch({ title: `${title} 3`, ...when }, broken));
  assert.equal((await findMatch({ title: `${title} 3`, ...when }, slice))?.id, "7");
});

test("catching up: kick-off, then what mattered, never what is happening right now", () => {
  const now = T0 + 71 * MIN;
  const plan = tourPlan([...list, moment("y", "yellow", 20), moment("z", "goal", null)], now);
  assert.deepEqual(
    plan.map((one) => one.id),
    ["ko", "g1"],
  );
  const calm = tourPlan([list[0], list[2]], now);
  assert.deepEqual(calm, [list[0]]);
  assert.equal(worthCatchingUp(calm), false);
  assert.equal(worthCatchingUp(plan), true);
  assert.equal(nextStop(plan, list[0], 11 * 60), null, "what was on the screen is not shown again");
  const many = Array.from({ length: 60 }, (_, i) => moment(`m${i}`, "goal", i, i));
  assert.equal(tourPlan([list[0], ...many], now).length, 11);
  assert.equal(nextStop(plan, null)?.id, "ko");
  assert.equal(nextStop(plan, plan[0])?.id, "g1");
  assert.equal(nextStop(plan, plan[1]), null);
  // A goal came in while the last one was being shown.
  assert.equal(nextStop(tourPlan(list, now + 5 * MIN), plan[1])?.id, "g2");
  // The one on screen is not in the plan any more.
  assert.equal(nextStop(plan, moment("gone", "goal", 5))?.id, "g1");
});

test("a piece is longer while kick-off is not set, so that it still holds the moment", () => {
  const start = T0 + 9 * MIN;
  const rough = clipOf(list[1], videoClock(start, undefined))!;
  assert.deepEqual(rough, { from: 50, to: 135 });
  setVideoSync("catchup:z", start, T0 + 10 * MIN, 100);
  assert.deepEqual(clipOf(list[1], videoClock(start, savedSync("catchup:z"))), {
    from: 90,
    to: 115,
  });
  assert.equal(clipOf(moment("n", "goal", null), rough as never), null);
});
