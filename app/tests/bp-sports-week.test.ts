import "./_localstorage-stub.ts";
// @ts-expect-error Node test types are intentionally outside the browser-only tsconfig.
import assert from "node:assert/strict";
// @ts-expect-error Node test types are intentionally outside the browser-only tsconfig.
import test from "node:test";
import type { SportsGame } from "../src/lib/sports/espn-types.ts";
import { gameDay } from "../src/views/big-picture/calendar/bp-calendar-days.ts";
import { stripPage, weekGames } from "../src/views/big-picture/sports/bp-sports-followed.ts";
import { bpSportsFront } from "../src/views/big-picture/sports/bp-sports-rows.ts";

const HOUR = 3_600_000;
const NOW = new Date(2026, 11, 19, 15, 0).getTime();
const side = (id: string) => ({
  id,
  name: `Team ${id}`,
  abbr: id,
  logo: "",
  score: "1",
  winner: false,
});
const game = (id: string, state: string, hours: number, extra = {}) =>
  ({
    id,
    league: "NBA",
    state,
    detail: "",
    startMs: NOW + hours * HOUR,
    away: side(`a${id}`),
    home: side(`h${id}`),
    ...extra,
  }) as SportsGame;
const follow = (id: string) => ({
  id,
  leagueKey: "NBA",
  group: "basketball",
  name: `Team ${id}`,
  abbr: id,
  logo: "",
});
const ids = (games: SportsGame[]) => games.map((item) => item.id);

test("the week's games leave out what is over and what is further away", () => {
  const games = [
    game("far", "pre", 24 * 8),
    game("done", "post", -4),
    game("tonight", "pre", 5),
    game("mine", "pre", 7),
    game("tomorrow", "pre", 20),
    game("live", "in", -1),
  ];
  assert.deepEqual(ids(weekGames(games, [follow("hmine")], NOW)), [
    "mine",
    "live",
    "tonight",
    "tomorrow",
  ]);
  assert.equal(
    weekGames(
      Array.from({ length: 200 }, (_, i) => game(`${i}`, "pre", 1)),
      [],
      NOW,
    ).length,
    24,
  );
});

test("the strip turns pages and starts over", () => {
  const list = [1, 2, 3, 4, 5];
  assert.deepEqual(
    [0, 1, 2].map((turn) => stripPage(list, 3, turn)),
    [
      [1, 2, 3],
      [4, 5],
      [1, 2, 3],
    ],
  );
  assert.deepEqual(stripPage([], 3, 4), []);
});

test("a game stands on its own day", () => {
  assert.equal(gameDay({ startMs: NOW }), "2026-12-19");
  assert.equal(gameDay({ startMs: NOW, dateOnly: "2026-12-20" }), "2026-12-20");
});

const front = (games: SportsGame[], extra = {}) =>
  bpSportsFront({
    t: (key) => key,
    games,
    coming: games.filter((item) => item.state === "pre"),
    fights: [],
    pitchGame: null,
    teams: [],
    now: NOW,
    group: "all",
    busy: false,
    ...extra,
  });
const row = (page: ReturnType<typeof front>, key: string) =>
  page.rows.find((item) => item.key === key);

test("today on the Sports page runs by time, with finished games apart", () => {
  const page = front([
    game("late", "pre", 5),
    game("first", "post", -6),
    game("last", "post", -3),
    game("soon", "pre", 1),
    game("live", "in", -1),
    game("delayed", "pre", -0.5),
  ]);
  assert.equal(page.lead?.id, "live");
  assert.deepEqual(ids(row(page, "later")!.games), ["delayed", "soon", "late"]);
  assert.deepEqual(
    row(page, "later")!.weeks!.map((week) => [week.title, ids(week.games)]),
    [["NBA", ["soon", "late"]]],
  );
  assert.deepEqual(ids(row(page, "missed")!.games), ["last", "first"]);
  assert.deepEqual(ids(row(page, "later")!.finished!), ["last", "first"]);
  assert.equal(row(page, "live"), undefined, "the only live game is already on top");
  assert.equal(page.quiet, false);
  assert.equal(row(page, "explore"), undefined);
});

test("the Sports page puts your team on top and shows a game once", () => {
  const games = [
    game("a", "in", -1),
    game("mine", "in", -1),
    game("next", "pre", 30),
    game("mine-next", "pre", 40),
  ];
  const page = front(games, { teams: [follow("hmine"), follow("hmine-next")] });
  assert.equal(page.lead?.id, "mine");
  assert.deepEqual(
    page.rows.map((item) => [item.key, ids(item.games)]),
    [
      ["live", ["a"]],
      ["later", []],
      ["team-cards", []],
      ["your-teams", ["mine-next"]],
      ["coming", ["next"]],
      ["title", []],
      ["who", []],
    ],
  );
});

test("a day without games offers what comes next, teams to follow and other sports", () => {
  const page = front([game("next", "pre", 60), game("after", "pre", 90)]);
  assert.equal(page.lead?.id, "next");
  assert.deepEqual(
    page.rows.map((item) => item.key),
    ["later", "coming", "follow", "title", "who", "explore"],
  );
  // No answer yet is not an empty day.
  assert.equal(row(front([], { busy: true }), "explore"), undefined);
  assert.equal(front([]).lead, undefined);
  assert.deepEqual(
    front([]).rows.map((item) => item.key),
    ["follow", "title", "who", "explore"],
  );
});

test("saved scores are not live", () => {
  const page = front([game("old", "in", -1, { savedAt: 1 })]);
  assert.equal(page.lead, undefined);
  assert.equal(row(page, "live"), undefined);
});

test("each sport has its turn when nothing is on, and rows can be switched off", () => {
  const games = [
    game("nba1", "pre", 30),
    game("nba2", "pre", 31),
    game("nhl", "pre", 50, { league: "NHL" }),
    game("lead", "pre", 20),
  ];
  const page = front(games);
  assert.equal(page.lead?.id, "lead");
  assert.deepEqual(ids(row(page, "next")!.games), ["nba1", "nhl"]);
  assert.deepEqual(ids(row(page, "coming")!.games), ["nba2"]);
  const less = front(games, { hidden: ["schedule", "coming", "teamCards"] });
  for (const key of ["later", "coming", "follow"]) assert.equal(row(less, key), undefined, key);
});

test("whoever is followed leads, and esports waits behind a game", () => {
  const match = (id: string, extra = {}) =>
    game(id, "in", -1, { league: "LOL", source: "esports-arena", ...extra });
  const games = [match("lol"), game("nba", "in", -1)];
  assert.equal(front(games).lead?.id, "nba");
  assert.equal(front(games, { mine: (item: SportsGame) => item.id === "lol" }).lead?.id, "lol");
  assert.equal(front([match("lol")]).lead?.id, "lol");
});

test("no team to follow is offered to someone who chose none of the team sports", () => {
  assert.equal(row(front([], { teamSport: false }), "follow"), undefined);
  assert.equal(front([], { asks: true }).rows[0].key, "ask");
});
