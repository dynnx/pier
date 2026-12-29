import assert from "node:assert/strict";
import test from "node:test";
import { ESPORTS_GAMES } from "../src/lib/sports/esports-catalog.ts";
import { HUB_LEAGUES } from "../src/lib/sports/hub-data.ts";
import type { SportsGame } from "../src/lib/sports/espn-types.ts";
import { calendarEvents, calendarGame } from "../src/lib/sports/calendar-sports.ts";
import { contrast, splitPaint, tooClose } from "../src/lib/sports/team-colors.ts";
import { ESPORTS_TEAMS, F1_TEAMS, f1Color, sportColors } from "../src/lib/sports/known-colors.ts";
import {
  countdown,
  duelPaint,
  foldDay,
  labelOf,
  rowPaint,
  scoreSize,
  seamPush,
  weekDays,
} from "../src/lib/sports/match-night.ts";

const HOUR = 3_600_000;
const NOW = new Date(2027, 0, 4, 15, 0).getTime();
const side = (name: string, score = "", extra = {}) =>
  ({ id: name, name, abbr: name.slice(0, 3).toUpperCase(), logo: "", score, winner: false, ...extra });
const game = (id: string, hours: number, extra = {}) =>
  ({
    id,
    league: "NBA",
    source: "espn",
    state: "pre",
    detail: "",
    startMs: NOW + hours * HOUR,
    away: side(`Herons ${id}`),
    home: side(`Foxes ${id}`),
    ...extra,
  }) as SportsGame;

/** Two halves one can tell apart, each with text one can read. */
const good = (pair: ReturnType<typeof splitPaint>, what: string) => {
  assert.ok(!tooClose(pair.away.color, pair.home.color), `${what}: ${pair.away.color} ${pair.home.color}`);
  for (const half of [pair.away, pair.home]) {
    assert.ok(contrast(half.color, half.ink) >= 4.5, `${what}: ${half.color} ${half.ink}`);
    assert.notEqual(half.color, "#000000");
    assert.notEqual(half.color, "#ffffff");
  }
};

const FALLBACK: [string, string] = ["#2456d6", "#101c3c"];
// Published colours of real teams, with every awkward one: black, white, grey, twins.
const REAL = [
  "000000", "ffffff", "a5acaf", "c4ced4", "552583", "fdb927", "007a33", "ce1141", "c8102e", "e03a3e",
  "0c2340", "0a2342", "002b5c", "1d428a", "006bb6", "00538c", "5d76a9", "98002e", "860038", "f9a01b",
  "ffc72c", "fec524", "ef3b24", "f58426", "00471b", "e56020", "63727a", "203731", "ffb612", "0076b6",
  "4f2683", "ff3c00", "125740", "003594", "a71930", "d3bc8d", "6cabdd", "da291c", "132257", "034694",
];

test("two halves differ and can be read, over every pair of colours", () => {
  const known = [
    ...REAL,
    ...Object.values(ESPORTS_TEAMS).flat(),
    ...F1_TEAMS.map(([, color]) => color),
    ...ESPORTS_GAMES.map((item) => item.accent),
  ];
  for (const a of known) for (const b of known) good(splitPaint([a], [b], FALLBACK), `${a} ${b}`);
  const steps = [0, 51, 102, 153, 204, 255].map((v) => v.toString(16).padStart(2, "0"));
  const cube = steps.flatMap((r) => steps.flatMap((g) => steps.map((b) => r + g + b)));
  for (const a of cube) for (const b of cube) good(splitPaint([a], [b], FALLBACK), `${a} ${b}`);
});

test("missing colours still give two halves, in every sport the app has", () => {
  for (const league of HUB_LEAGUES) {
    const bare = game("1", 1, { league: league.key });
    good(duelPaint(bare), league.key);
    for (const color of REAL) {
      good(duelPaint({ ...bare, home: { ...bare.home, color } }), `${league.key} ${color}`);
      good(duelPaint({ ...bare, away: { ...bare.away, color } }), `${league.key} ${color}`);
    }
    assert.equal(sportColors(bare).length, 2);
  }
});

test("a team keeps its own colour, and the other one gives way", () => {
  const pair = splitPaint(["ce1141", "000000"], ["c8102e", "ffb612"], FALLBACK);
  assert.equal(pair.home.color, "#c8102e");
  assert.notEqual(pair.away.color, "#ce1141");
  assert.equal(splitPaint(["552583"], ["007a33"], FALLBACK).away.color, "#552583");
  const esports = game("e", 0, {
    league: "LOL",
    source: "esports-arena",
    home: side("T1", "2", { abbr: "T1" }),
    away: side("Gen.G", "1", { abbr: "GEN" }),
  });
  assert.equal(duelPaint(esports).home.color, `#${ESPORTS_TEAMS.t1[0]}`);
  assert.ok(f1Color("Scuderia Ferrari"));
  assert.equal(f1Color("Made Up Racing"), undefined);
});

test("three places next to each other never share a colour", () => {
  for (const color of [...REAL, undefined])
    for (const base of ["#e10600", "#1d6fd0"]) {
      const row = rowPaint([color, color, color], base);
      assert.equal(row.length, 3);
      for (const at of [1, 2]) assert.ok(!tooClose(row[at - 1].color, row[at].color), `${color} ${base}`);
      for (const paint of row) assert.ok(contrast(paint.color, paint.ink) >= 4.5);
    }
});

test("places without a colour of their own go from strong to deep", () => {
  const [first, second, third] = rowPaint([undefined, undefined, undefined], "#e10600").map(({ color }) => color);
  assert.equal(first, "#e10600");
  assert.ok(contrast(first, "#000000") > contrast(second, "#000000") && contrast(second, "#000000") > contrast(third, "#000000"));
});

test("the seam never tells a covered score, and moves little with a known one", () => {
  assert.equal(seamPush("•", "•"), 0);
  assert.equal(seamPush("", "3"), 0);
  assert.equal(seamPush("6-4 3-2", "4-6 2-3"), 0);
  assert.ok(seamPush("2", "1") > 0 && seamPush("0", "5") < 0);
  for (const [a, b] of [["0", "9"], ["131", "2"], ["99", "0"]]) assert.ok(Math.abs(seamPush(a, b)) <= 6);
});

test("long names step down in size and are never cut, scores shrink before they collide", () => {
  assert.deepEqual(labelOf(side("Los Angeles Lakers", "", { abbr: "LAL", shortName: "Lakers" })), {
    text: "LAL",
    size: "xl",
    full: "Los Angeles Lakers",
  });
  const long = labelOf(side("Borussia Mönchengladbach Reserves", "", { abbr: "Borussia Mönchengladbach Reserves" }));
  assert.equal(long.text, "Borussia Mönchengladbach Reserves");
  assert.equal(long.size, "xs");
  assert.equal(long.full, undefined);
  assert.equal(labelOf(side("Ilia Topuria", "", { abbr: "" }), true).text, "Topuria");
  assert.deepEqual(["1", "21", "121", "245/6", "310 & 122/3"].map((s) => scoreSize(s, "0")), ["xl", "l", "m", "s", "xs"]);
  assert.equal(scoreSize("•", "•"), "xl");
});

test("a countdown counts days by the calendar and has no seconds", () => {
  const at = (...parts: [number, number, number, number, number]) => new Date(...parts).getTime();
  const now = at(2027, 0, 4, 23, 30);
  assert.deepEqual(countdown(at(2027, 0, 5, 1, 0), now), [{ n: 1, unit: "hour" }, { n: 30, unit: "minute" }]);
  assert.deepEqual(countdown(at(2027, 0, 4, 23, 42), now), [{ n: 12, unit: "minute" }]);
  assert.deepEqual(countdown(at(2027, 0, 5, 1, 30), now), [{ n: 2, unit: "hour" }]);
  assert.deepEqual(countdown(at(2027, 0, 7, 9, 0), now), [{ n: 3, unit: "day" }]);
  assert.deepEqual(countdown(now + 10_000, now), [{ n: 1, unit: "minute" }]);
  // The night the clocks change: still the calendar day, whatever the zone of this computer.
  assert.deepEqual(countdown(at(2027, 2, 15, 9, 0), at(2027, 2, 13, 8, 0)), [{ n: 2, unit: "day" }]);
});

test("the week is seven days from today, and an event of three days stands on each of them", () => {
  const events = calendarEvents("speed")
    .map((event) => calendarGame(event, "2027-01-04"))
    .filter((item) => item.startMs > NOW - 5 * 24 * HOUR);
  const week = weekDays([game("a", 1), game("b", 25), ...events], NOW);
  assert.equal(week.length, 7);
  assert.equal(week[0].day, "2027-01-04");
  assert.deepEqual(week[0].games.map((item) => item.id), ["a"]);
  assert.ok(week[1].games.some((item) => item.id === "b"));
  const first = events.find((item) => week.some(({ games }) => games.includes(item)));
  assert.ok(first && week.filter(({ games }) => games.includes(first)).length > 1);
  assert.equal(weekDays([], NOW).every(({ games }) => !games.length), true);
});

test("a hundred games fold by league, a followed team's game and the first ones stay out", () => {
  const many = Array.from({ length: 100 }, (_, i) => game(`${i}`, 1 + i / 60, { league: i % 3 ? "NBA" : "NHL" }));
  const mine = (item: SportsGame) => item.id === "88";
  const { open, folded } = foldDay(many, mine);
  assert.ok(open.length <= 9 && open.some((item) => item.id === "88"));
  assert.equal(open.length + folded.reduce((sum, item) => sum + item.games.length, 0), 100);
  assert.deepEqual(folded.map((item) => item.league), ["NHL", "NBA"].sort((a, b) =>
    folded.findIndex((f) => f.league === a) - folded.findIndex((f) => f.league === b)));
  assert.equal(folded.length, 2);
  assert.deepEqual(foldDay(many.slice(0, 12), mine), { open: many.slice(0, 12), folded: [] });
});
