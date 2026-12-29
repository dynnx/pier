import assert from "node:assert/strict";
import test from "node:test";
import { samePerson } from "../src/lib/sports/person-name.ts";
import { followsDriver, parseDrivers } from "../src/lib/sports/followed-drivers.ts";
import {
  awayInDays,
  canCount,
  dayOf,
  dayWindow,
  placeLabels,
  titleRace,
  until,
} from "../src/lib/sports/today-page.ts";
import { parseEvents } from "../src/lib/sports/espn-parse.ts";
import { LEAGUES } from "../src/lib/sports/espn.ts";
import { calendarEvents, calendarGame } from "../src/lib/sports/calendar-sports.ts";
import type { SportsGame } from "../src/lib/sports/espn-types.ts";

const LAST = ["One", "Two", "Three", "Four", "Five", "Six", "Seven", "Eight", "Nine", "Ten", "Kew"];
const table = LAST.map((familyName, i) => ({
  position: String(i + 1),
  points: String(300 - i * 10),
  wins: "0",
  Driver: {
    driverId: familyName,
    givenName: i === 0 ? "Anna Kim" : "Ben",
    familyName,
    nationality: "",
  },
  Constructors: [{ constructorId: "t", name: "Tide" }],
})) as never as Parameters<typeof titleRace>[0];
const order = ["Kim One", ...LAST.slice(1, 10).map((name) => `Ben ${name}`)];

test("one driver under two spellings is one person, two drivers are not", () => {
  assert.ok(samePerson("Kim One", "Anna Kim One"));
  assert.ok(samePerson("Nico Hülkenberg", "Nico Hulkenberg"));
  assert.ok(samePerson("Rafael Câmara", "Rafael Camara"));
  assert.ok(!samePerson("Mick One", "Ralf One"));
  assert.ok(!samePerson("One", "Ben One"));
  assert.ok(!samePerson("", ""));
  assert.ok(followsDriver(["Kim One"], "Anna Kim One"));
});

test("a race under way adds its points to the right drivers", () => {
  assert.ok(canCount(table, order));
  const rows = titleRace(table, [order[1], order[0], ...order.slice(2)]);
  assert.deepEqual(
    rows.slice(0, 2).map((row) => [row.name, row.points, row.gain]),
    [
      ["Anna Kim One", 318, 18],
      ["Ben Two", 315, 25],
    ],
  );
  assert.equal(titleRace(table)[0].gain, 0);
});

test("the table is left alone when a driver in the points is not in it", () => {
  assert.ok(!canCount(table, ["Zed Unknown", ...order.slice(1)]));
  assert.ok(!canCount(table, order.slice(0, 5)));
  assert.ok(!canCount([], order));
});

test("only a race counts laps", () => {
  const def = LEAGUES.find((league) => league.key === "F1")!;
  const lap = (abbreviation: string, state: string) =>
    parseEvents(
      [
        {
          id: "1",
          name: "Grand Prix",
          competitions: [
            {
              id: "2",
              date: "2026-12-06T13:00Z",
              type: { abbreviation },
              status: { period: 34, type: { state } },
              competitors: [],
            },
          ],
        },
      ],
      def,
    )[0]?.lap;
  assert.equal(lap("Race", "in"), 34);
  assert.equal(lap("Qual", "in"), undefined);
  assert.equal(lap("Race", "post"), undefined);
  assert.equal(lap("Race", "pre"), undefined);
});

test("a long event knows its day, and never leaves its own dates", () => {
  const event = calendarEvents("speed").find((item) => item.start !== item.end)!;
  const game = calendarGame(event);
  const at = (day: string) => new Date(`${day}T12:00:00`).getTime();
  assert.equal(dayOf(game, at(event.start)).day, 1);
  const last = dayOf(game, at(event.end));
  assert.equal(last.day, last.days);
  assert.equal(dayOf(game, at("2030-01-01")).day, last.days);
});

test("labels that would touch go on another line and stay inside", () => {
  const placed = placeLabels(
    [
      { item: "a", x: 0, width: 200 },
      { item: "b", x: 100, width: 200 },
      { item: "c", x: 950, width: 200 },
    ],
    1000,
  );
  assert.deepEqual(
    placed.map(({ item, x, lane }) => [item, x, lane]),
    [
      ["a", 0, 0],
      ["b", 100, 1],
      ["c", 800, 0],
    ],
  );
});

test("the day line holds now and at least eight hours, with nothing on too", () => {
  const now = new Date("2026-12-06T23:40:00").getTime();
  for (const games of [[], [{ startMs: now - 3_600_000 } as SportsGame]]) {
    const { from, to } = dayWindow(games, now);
    assert.ok(from <= now && now < to);
    assert.ok(to - from >= 8 * 3_600_000);
  }
});

test("time left reads in minutes, hours, days and weeks", () => {
  const now = new Date("2026-12-06T08:00:00").getTime();
  assert.match(until(now + 12 * 60_000, now, "en"), /12 min/);
  assert.match(until(now + 108 * 60_000, now, "en"), /1 hr.*48 min/);
  assert.match(until(now + 26 * 3_600_000, now, "en"), /tomorrow/);
  assert.match(awayInDays(35, "en"), /5 weeks/);
});

test("a damaged list of drivers reads as empty", () => {
  assert.deepEqual(parseDrivers("{"), []);
  assert.deepEqual(parseDrivers('{"a":1}'), []);
  assert.deepEqual(parseDrivers('["Kim One",4,""]'), ["Kim One"]);
});

test("followed drivers are in the backup without keys", async () => {
  const names = (await import("node:fs")).readFileSync("src/lib/backup-without-keys.ts", "utf8");
  const join = (await import("node:fs")).readFileSync("src/lib/backup-join.ts", "utf8");
  assert.match(names, /"harbor\.sports\.drivers\.v1"/);
  assert.match(join, /sports\\\.\([^)]*drivers/);
});

test("a wait in hours is put together only where the language allows it", () => {
  const now = new Date(2027, 0, 4, 9, 0).getTime();
  assert.equal(until(now + 108 * 60_000, now, "en"), "in 1 hr. 48 min");
  assert.equal(until(now + 108 * 60_000, now, "ja"), "2 時間後");
  assert.doesNotMatch(until(now + 59.8 * 60_000, now, "en"), /60/);
});
