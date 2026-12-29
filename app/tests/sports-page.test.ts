import "./_localstorage-stub.ts";
// @ts-expect-error Node test types are intentionally outside the browser-only tsconfig.
import assert from "node:assert/strict";
// @ts-expect-error Node test types are intentionally outside the browser-only tsconfig.
import { existsSync } from "node:fs";
// @ts-expect-error Node test types are intentionally outside the browser-only tsconfig.
import test from "node:test";
import { CALENDAR_ROWS } from "../src/lib/sports/calendar-sports-data.ts";
import { calendarEvents, calendarGame } from "../src/lib/sports/calendar-sports.ts";
import { parseEvents } from "../src/lib/sports/espn-parse.ts";
import type { SportsGame } from "../src/lib/sports/espn-types.ts";
import { f1Circuit } from "../src/lib/sports/f1-circuit.ts";
import { dayTimeline } from "../src/lib/sports/front-page.ts";
import { coverScore } from "../src/lib/sports/hide-scores.ts";
import { reconcileSportsGames } from "../src/lib/sports/hub-cache.ts";
import { hubLeague } from "../src/lib/sports/hub-data.ts";
import { rinkArt } from "../src/lib/sports/rink-art.ts";
import { readSportsSlice, saveSportsSlice } from "../src/lib/sports/slice-storage.ts";
import {
  comingUp,
  eventDays,
  leaders,
  pickBigPicture,
} from "../src/lib/sports/sports-page.ts";
import {
  contrast,
  inkOn,
  pairPaint,
  photoTone,
  teamPaint,
  tooClose,
} from "../src/lib/sports/team-colors.ts";
import { parseCatalogTeams } from "../src/lib/sports/team-catalog.ts";
import { parseTeamSummaryLine } from "../src/lib/sports/team-summary-line.ts";

const HOUR = 3_600_000;
const NOW = new Date(2027, 0, 4, 15, 0).getTime();
const side = (id: string, extra = {}) => ({
  id,
  name: `Team ${id}`,
  abbr: id,
  logo: "",
  score: "1",
  winner: false,
  ...extra,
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

const espnTeam = (homeAway: string, name: string, color?: string, alternateColor?: string) => ({
  id: name,
  homeAway,
  score: "3",
  team: {
    id: name,
    displayName: `Made Up ${name}`,
    shortDisplayName: name,
    abbreviation: name.slice(0, 3),
    color,
    alternateColor,
  },
});
const parsed = (away: object, home: object) =>
  parseEvents(
    [
      {
        id: "1",
        date: "2027-01-04T20:00Z",
        competitions: [
          { competitors: [home, away], status: { type: { state: "in", shortDetail: "2nd" } } },
        ],
      },
    ],
    hubLeague("NBA")!,
  )[0];

test("a game keeps both teams' colors and short names, through the app's own save and load", () => {
  const read = parsed(
    espnTeam("away", "Herons", "000000", "ffb612"),
    espnTeam("home", "Foxes", "552583", "fdb927"),
  );
  saveSportsSlice("NBA@20270104@day", { at: Date.now(), games: [read] });
  const kept = readSportsSlice("NBA@20270104@day")!.games[0];
  const loaded = JSON.parse(JSON.stringify(kept)) as SportsGame;
  assert.deepEqual([loaded.away.color, loaded.away.altColor], ["000000", "ffb612"]);
  assert.equal(loaded.home.color, "552583");
  assert.equal(loaded.home.shortName, "Foxes");
  assert.equal(pairPaint(loaded)?.away.color, "#ffb612");
});

test("games saved before colors were kept, and made-up color values, still draw", () => {
  assert.equal(pairPaint(game("old", "in", -1)), null);
  const odd = parsed(espnTeam("away", "A", "url(x)"), espnTeam("home", "B"));
  assert.equal(pairPaint(odd), null);
  assert.equal("color" in odd.home, false);
});

test("text can be read on every team color, and white text on every printed photo", () => {
  for (let i = 0; i < 4096; i += 1) {
    const hex = `#${[i >> 8, (i >> 4) & 15, i & 15].map((n) => (n * 17).toString(16).padStart(2, "0")).join("")}`;
    assert.ok(contrast(hex, inkOn(hex)) >= 4.5, hex);
    assert.ok(contrast(photoTone(hex), "#ffffff") >= 4.5, hex);
  }
  assert.equal(inkOn("#ffb81c"), "#000000");
  assert.equal(inkOn("#552583"), "#ffffff");
  assert.equal(photoTone("#552583"), "#552583");
});

test("black, white and gray give way to the second color, else the tile stays neutral", () => {
  assert.equal(teamPaint("000000", "FB4F14")?.color, "#fb4f14");
  assert.equal(teamPaint("ffffff", "c4ced4"), null);
  const one = pairPaint(
    game("x", "in", -1, {
      away: side("a", { color: "000000" }),
      home: side("h", { color: "008348" }),
    }),
  )!;
  assert.equal(one.home.color, "#008348");
  assert.equal(one.away.neutral, true);
});

test("two teams in nearly the same color: the visitors wear their second one", () => {
  const pair = (away: string, second: string, home: string) =>
    pairPaint(
      game("x", "in", -1, {
        away: side("a", { color: away, altColor: second }),
        home: side("h", { color: home }),
      }),
    )!;
  assert.ok(tooClose("#e20520", "#d11317"));
  assert.ok(!tooClose("#008348", "#552583"));
  assert.equal(pair("e20520", "003399", "d11317").away.color, "#003399");
  assert.equal(pair("e20520", "ffffff", "d11317").away.neutral, true);
  assert.equal(pair("e20520", "d2101f", "d11317").away.neutral, true);
  assert.equal(pair("008348", "ffffff", "552583").away.color, "#008348");
});

test("coming up runs by date, whatever comes first in each sport", () => {
  const list = [
    game("nba1", "pre", 30),
    game("nba2", "pre", 31),
    game("f1", "pre", 24 * 69, { league: "F1" }),
    game("ice1", "pre", 24 * 18, { league: "Short track" }),
    game("ice2", "pre", 24 * 25, { league: "Short track" }),
  ];
  assert.deepEqual(ids(comingUp(list)), ["nba1", "nba2", "ice1", "ice2", "f1"]);
  // A daily league still can't push the other sports out.
  const daily = Array.from({ length: 40 }, (_, i) => game(`d${i}`, "pre", 30 + i));
  const cut = comingUp([...daily, list[2], list[3]]);
  assert.equal(cut.length, 18);
  assert.deepEqual(ids(cut).slice(-2), ["ice1", "f1"]);
});

const skating = (start: string) =>
  calendarGame(
    calendarEvents("speed").find((event) => event.start === start)!,
    "2027-01-04",
  );
const [, first, second] = CALENDAR_ROWS.speed
  .map((row) => row[0])
  .filter((day) => day > "2026-12-10");

test("the big picture is the next event in time, not the most famous", () => {
  const near = game("near", "pre", 40);
  const famous = game("ufc", "pre", 400, {
    league: "UFC",
    context: { id: "u", name: "UFC 400", round: "", draw: "", venue: "", major: true },
  });
  assert.equal(pickBigPicture([famous, near], [], NOW)?.id, "near");
  assert.equal(pickBigPicture([famous, near, game("l", "in", -1)], [], NOW)?.id, "l");
  const mine = game("m", "in", -1);
  assert.equal(pickBigPicture([game("l", "in", -2), mine], [follow("hm")], NOW)?.id, "m");
  // Saved games are not live, and called off ones never lead.
  assert.equal(pickBigPicture([game("s", "in", -1, { savedAt: 1 }), near], [], NOW)?.id, "near");
  assert.equal(pickBigPicture([], [], NOW), undefined);
});

test("an event that lasts days stays on top and on today's list until it is over", () => {
  const event = calendarEvents("speed").find((item) => item.start === first)!;
  const running = calendarGame(event, event.end);
  const lastDay = new Date(`${event.end}T21:00:00`).getTime();
  const next = game("next", "pre", 0, { startMs: lastDay + 30 * HOUR });
  assert.equal(pickBigPicture([running, next], [], lastDay)?.id, running.id);
  assert.deepEqual(ids(dayTimeline([running], [], lastDay).anytime), [running.id]);
  assert.equal(pickBigPicture([running, next], [], lastDay + 24 * HOUR)?.id, "next");
  assert.deepEqual(dayTimeline([running], [], lastDay + 24 * HOUR).anytime, []);
});

test("days of an event are the host's own, wherever the reader is", () => {
  const event = calendarEvents("speed").find((item) => item.start === second)!;
  const days = eventDays(skating(second), "en");
  assert.equal(days.days, `${+event.start.slice(8)}–${+event.end.slice(8)}`);
  const over = eventDays(
    { ...game("x", "pre", 0), dateOnly: "2027-01-30" } as SportsGame,
    "en",
    "2027-02-02",
  );
  assert.deepEqual([over.month, over.days], ["January – February", "30–2"]);
  assert.equal(eventDays(game("t", "pre", 0), "en").days, "4");
});

test("a hidden race order names nobody", () => {
  const race = game("r", "in", -1, {
    league: "NASCAR",
    field: ["One", "Two", "Three", "Four"].map((name) => side(name, { name })),
  });
  assert.deepEqual(leaders(race), ["One", "Two", "Three"]);
  assert.deepEqual(leaders(coverScore(race)), []);
});

test("every Formula 1 track of the season has its outline, and nothing else gets one", () => {
  const at = (venue: string, league = "F1") =>
    f1Circuit(game("f", "pre", 9, { league, context: { venue, name: "" } }))?.id;
  assert.equal(at("Bahrain International Circuit"), "bh-2002");
  assert.equal(at("Madring"), "es-2026");
  assert.equal(at("Autodromo Jose Carlos Pace"), "br-1940");
  assert.equal(at("Miami International Autodrome"), "us-2022");
  assert.equal(at("Miami International Autodrome", "NASCAR"), undefined);
  assert.equal(at("A road nobody knows"), undefined);
  assert.equal(at(""), undefined);
  const [race] = parseEvents(
    [
      {
        id: "9",
        date: "2027-03-12T11:30Z",
        name: "Made up Grand Prix",
        circuit: { fullName: "Bahrain International Circuit" },
        competitions: [{ date: "2027-03-14T15:00Z", type: { abbreviation: "Race" } }],
      },
    ],
    hubLeague("F1")!,
  );
  assert.equal(f1Circuit(race)?.id, "bh-2002");
});

test("every skating event of the calendar has a picture and a color for its boards", () => {
  for (const discipline of ["speed", "shortTrack", "figure"] as const)
    for (const event of calendarEvents(discipline)) {
      const art = rinkArt(calendarGame(event, event.start))!;
      assert.match(art.boards, /^#[\da-f]{6}$/, event.country);
      for (const file of [art.src, art.mask]) assert.ok(existsSync(`public${file.split("?")[0]}`));
    }
  assert.equal(rinkArt(calendarGame(calendarEvents("alpine")[0], "2027-01-04")), undefined);
  assert.equal(rinkArt(game("x", "pre", 1)), undefined);
});

test("team lists and team pages hand their colors on, old saved ones without still load", () => {
  const league = { key: "NBA", path: "basketball/nba", group: "basketball" };
  const team = { id: "1", displayName: "Made Up Foxes", color: "552583", alternateColor: "fdb927" };
  const [listed] = parseCatalogTeams({ sports: [{ leagues: [{ teams: [{ team }] }] }] }, league);
  assert.equal(listed.color, "552583");
  assert.equal(parseTeamSummaryLine({ team }).color, "552583");
  assert.equal("color" in parseTeamSummaryLine({ team: {} }), false);
});

test("winter events next to each other get different pictures, and each keeps its own", async () => {
  const { snowArt } = await import("../src/lib/sports/snow-art.ts");
  for (const discipline of ["alpine", "biathlon", "snowboard"] as const) {
    const all = calendarEvents(discipline).map((event) => calendarGame(event, "2026-08-01"));
    const seen = new Set<string>();
    // From any day of the season on, as past events drop off the front of the list.
    for (let from = 0; from < all.length; from++) {
      const pictures = comingUp(all.slice(from)).map((item) => snowArt(item) ?? "photo");
      assert.ok(
        pictures.every((picture, i) => picture !== pictures[i + 1]),
        discipline,
      );
      if (discipline === "alpine")
        assert.ok(
          pictures.every((picture, i) => picture !== pictures[i + 4]),
          "rows of four",
        );
      for (const picture of pictures) seen.add(picture);
    }
    assert.equal(seen.size, discipline === "alpine" ? 4 : 2);
    for (const picture of seen)
      if (picture !== "photo")
        assert.ok(existsSync(new URL(`../public${picture.split("?")[0]}`, import.meta.url)));
  }
  assert.equal(snowArt(calendarGame(calendarEvents("speed")[0], "2026-08-01")), undefined);
  assert.equal(snowArt(game("x", "pre", 1)), undefined);
});

test("skating events of one kind take turns facing left and right", () => {
  const turns = calendarEvents("shortTrack").map(
    (event) => rinkArt(calendarGame(event, "2026-08-01"))!.flip,
  );
  assert.ok(turns.every((flip, i) => flip !== turns[i + 1]));
});

const placed = (league: string, names: string[], extra = {}) =>
  game("r", "in", -1, {
    league,
    context: { id: "r", name: "Made Up Race", round: "", draw: "", venue: "", major: false },
    home: side(names[0], { name: names[0] }),
    away: side(names[1], { name: names[1] }),
    ...(names.length > 2 ? { field: names.map((name) => side(name, { name })) } : {}),
    ...extra,
  });

test("a hidden race or leaderboard carries no name at all, so no page can give the order away", () => {
  for (const league of ["F1", "NASCAR", "PGA"])
    for (const names of [
      ["Ann One", "Ben Two", "Cat Three"],
      ["Ann One", "Ben Two"],
    ])
      for (const state of ["in", "post"]) {
        const cover = coverScore(placed(league, names, { state }));
        assert.doesNotMatch(JSON.stringify(cover), /Ann|Ben|Cat/, `${league} ${state}`);
        assert.equal(cover.context?.name, "Made Up Race");
      }
  // Fighters and players are who meets, not how they placed.
  const fight = coverScore(placed("UFC", ["Ann One", "Ben Two"]));
  assert.deepEqual([fight.home.name, fight.away.name], ["Ann One", "Ben Two"]);
});

test("a change of third place alone reaches the page", () => {
  const before = [placed("NASCAR", ["One", "Two", "Three"])];
  const after = [placed("NASCAR", ["One", "Two", "Four"])];
  assert.deepEqual(leaders(reconcileSportsGames(before, after)[0]), ["One", "Two", "Four"]);
  assert.equal(reconcileSportsGames(before, structuredClone(before)), before);
});

test("without internet a game past its start is not still to come", () => {
  const games = [
    game("begun", "pre", -1, { savedAt: 1 }),
    game("was-live", "in", -1, { savedAt: 1 }),
    game("waiting", "pre", -0.1),
    game("next", "pre", 2, { savedAt: 1 }),
  ];
  const day = dayTimeline(games, [], NOW);
  assert.deepEqual(ids(day.later), ["next"]);
});
