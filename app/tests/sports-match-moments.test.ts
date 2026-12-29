import "./_localstorage-stub";
import assert from "node:assert/strict";
import test from "node:test";
import {
  coverMoments,
  eventMoments,
  parseMoments,
  topMoments,
} from "../src/lib/sports/match-moments";
import { parseTeamSummary } from "../src/lib/sports/espn-summary";
import { leagueByTag } from "../src/lib/sports/espn-leagues";

const teams = { homeId: "1", awayId: "2" };
const at = (clock: string) => `2026-12-19T${clock}Z`;
const play = (id: string, type: string, period: number, wall: string | null, more = {}) => ({
  id,
  type: { text: type },
  period: { number: period },
  ...(wall ? { wallclock: at(wall) } : {}),
  ...more,
});

const soccer = {
  keyEvents: [
    play("k", "Kickoff", 1, "12:30:07"),
    play("g1", "Goal", 1, "12:34:04", {
      shortText: "Ana Reed Goal",
      clock: { displayValue: "4'" },
      team: { id: "1" },
    }),
    play("d", "Start Delay", 1, "12:35:00", { team: { id: "1" } }),
    play("s", "Substitution", 1, "12:36:00", { shortText: "Sub" }),
    play("sh", "Penalty - Scored", 5, "15:20:00", { shortText: "Kick Penalty", shootout: true }),
    play("r", "Red Card", 1, "13:00:20", { shortText: "Bo Lund Red Card", team: { id: "2" } }),
    play("x", "Goal - Disallowed", 1, "13:02:20", { shortText: "No goal", team: { id: "2" } }),
    play("h", "Halftime", 1, "13:20:11"),
    play("k2", "Start 2nd Half", 2, "13:35:16"),
    play("p", "Penalty - Missed", 2, "13:40:16", { text: "Missed", team: { id: "2" } }),
    play("e", "Start Extra Time", 3, "14:40:16"),
    play("g2", "Own Goal", 3, "14:45:16", { shortText: "Own goal", team: { id: "2" } }),
  ],
};

test("soccer: goals, cards, missed penalties and the starts, nothing else", () => {
  const list = parseMoments(soccer, "soccer", teams);
  assert.deepEqual(
    list.map((one) => [one.kind, one.id, one.side]),
    [
      ["start", "start:1", null],
      ["goal", "g1", "home"],
      ["red", "r", "away"],
      ["period", "period:2", null],
      ["big", "p", "away"],
      ["period", "period:3", null],
      ["goal", "g2", "away"],
    ],
  );
  assert.equal(list[1].atMs, Date.parse(at("12:34:04")));
  assert.equal(list[1].time, "4'");
  assert.equal(list[3].unit, "half");
});

test("football: scores, turnovers and quarters, in the order they happened", () => {
  const data = {
    drives: {
      previous: [
        {
          plays: [
            play("1", "Kickoff", 1, "18:03:21", { text: "Kick" }),
            play("2", "Pass Interception Return", 1, "18:10:00", { text: "(Shotgun) Picked off" }),
            play("3", "End Period", 1, "18:36:15", { text: "END QUARTER 1" }),
          ],
        },
        {
          plays: [
            play("4", "Rush", 2, "18:40:00", { text: "No gain" }),
            play("5", "Rushing Touchdown", 2, "18:43:18", {
              text: "TD. ** Injury",
              scoringPlay: true,
            }),
          ],
        },
      ],
    },
  };
  const list = parseMoments(data, "football", teams);
  assert.deepEqual(
    list.map((one) => [one.kind, one.text]),
    [
      ["start", ""],
      ["big", "Picked off"],
      ["period", ""],
      ["score", "TD."],
    ],
  );
});

test("basketball: baskets are not moments, the plays that turned the game are", () => {
  const plays = Array.from({ length: 40 }, (_, i) =>
    play(`b${i}`, "Jump Shot", i < 20 ? 1 : 2, `17:${String(10 + i)}:00`, {
      text: `Shot ${i}`,
      scoringPlay: true,
    }),
  );
  const winprobability = plays.map((one, i) => ({
    playId: one.id,
    homeWinPercentage: i < 30 ? 0.5 : 0.8,
  }));
  const list = parseMoments({ plays, winprobability }, "basketball", teams);
  assert.deepEqual(
    list.map((one) => one.id),
    ["start:1", "period:2", "b30"],
  );
  assert.equal(list[1].unit, "quarter");
  const foul = plays.map((one) =>
    one.id === "b30" ? { ...one, text: "Al Bo shooting foul" } : one,
  );
  assert.equal(parseMoments({ plays: foul, winprobability }, "basketball", teams).length, 2);
  const college = { plays, format: { regulation: { periods: 2 } } };
  assert.equal(parseMoments(college, "basketball", teams)[1].unit, "half");
});

test("hockey and baseball starts; a sport without plays has nothing", () => {
  const hockey = parseMoments(
    {
      plays: [
        play("a", "Period Start", 1, "00:09:13", { text: "Start" }),
        play("b", "Goal", 1, "00:24:26", {
          text: "Goal words",
          scoringPlay: true,
          team: { id: "2" },
        }),
        play("c", "Period End", 1, "00:52:00", { text: "End" }),
        play("d", "Period Start", 4, "02:52:00", { text: "Start of Overtime" }),
      ],
    },
    "hockey",
    teams,
  );
  assert.deepEqual(
    hockey.map((one) => [one.id, one.extra]),
    [
      ["start:1", false],
      ["b", false],
      ["period:4", true],
    ],
  );
  assert.deepEqual(parseMoments({ plays: [] }, "rugby", teams), []);
  assert.deepEqual(parseMoments({ plays: null, drives: "no" }, "football", teams), []);
  assert.deepEqual(parseMoments({}, "", teams), []);
});

test("without a real time a moment stays in the list and never gets one", () => {
  const list = parseMoments(
    {
      plays: [
        play("a", "Goal", 1, null, { text: "Goal" }),
        play("b", "Goal", 1, null, { text: "Two" }),
      ],
    },
    "aussie",
    teams,
  );
  assert.deepEqual(
    list.map((one) => [one.kind, one.atMs]),
    [
      ["start", null],
      ["goal", null],
      ["goal", null],
    ],
  );
  const events = eventMoments(
    [
      { id: "1", time: "12'", type: "goal", text: "x", teamId: "2", participantName: "Ana" },
      { id: "2", time: "13'", type: "substitution", text: "x" },
    ],
    teams,
  );
  assert.deepEqual(
    events.map((one) => [one.text, one.side, one.atMs]),
    [["Ana", "away", null]],
  );
});

test("covered: only the planned starts are left, so extra time gives nothing away", () => {
  const covered = coverMoments(parseMoments(soccer, "soccer", teams));
  assert.deepEqual(
    covered.map((one) => one.id),
    ["start:1", "period:2"],
  );
  assert.ok(covered.every((one) => one.text === ""));
});

test("the most important ones are kept in the order they happened", () => {
  const list = parseMoments(soccer, "soccer", teams);
  assert.deepEqual(
    topMoments(list, 3).map((one) => one.id),
    ["g1", "r", "g2"],
  );
  assert.equal(topMoments(list, 50).length, 4);
});

test("the summary carries the moments, and falls back to the events of the match", () => {
  const def = leagueByTag("EPL")!;
  const header = {
    competitions: [
      {
        date: at("12:30:00"),
        status: { type: { state: "in" } },
        competitors: [
          { homeAway: "home", team: { id: "1", displayName: "Home" }, score: "1" },
          { homeAway: "away", team: { id: "2", displayName: "Away" }, score: "0" },
        ],
      },
    ],
  };
  const detail = parseTeamSummary(def, "9", { header, ...soccer })!;
  assert.equal(detail.moments?.length, 7);
  assert.equal(parseTeamSummary(def, "9", { header })!.moments?.length, 0);
});
