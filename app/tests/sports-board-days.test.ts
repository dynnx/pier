// A viewer in Berlin, where a US evening game is played on the next day.
process.env.TZ = "Europe/Berlin";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test, { type TestContext } from "node:test";
import { fetchHubSlice } from "../src/lib/sports/hub-data";

const signal = () => new AbortController().signal;
const event = (id: string, date: string, bouts = [date]) => ({
  id,
  name: `Event ${id}`,
  date,
  competitions: bouts.map((start, i) => ({
    id: `${id}${i}`,
    date: start,
    altGameNote: "English Premier League",
    status: { type: { name: "STATUS_SCHEDULED", state: "pre" } },
    competitors: ["home", "away"].map((homeAway) => ({
      id: `${id}${i}${homeAway}`,
      homeAway,
      team: { id: `${id}${i}${homeAway}`, displayName: `${homeAway} ${id}${i}` },
      athlete: { displayName: `${homeAway} ${id}${i}` },
    })),
  })),
});

/** The scoreboards by their date, as the service files them. */
function boards(context: TestContext, pages: Record<string, unknown[] | number>) {
  const asked: { date: string; limit: number }[] = [];
  context.mock.method(globalThis, "fetch", async (input: string | URL | Request) => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    const date = url.searchParams.get("dates")!;
    asked.push({ date, limit: Number(url.searchParams.get("limit")) });
    const page = pages[date] ?? [];
    return typeof page === "number"
      ? new Response("", { status: page })
      : new Response(JSON.stringify({ events: page }));
  });
  return asked;
}
const ids = (games: { id: string }[]) => games.map((game) => game.id.split("|")[0]);

test("a day in Schedule holds the US games of that night and leaves out the next", async (context) => {
  // 19:00 in New York on the 21st and the 22nd: 01:00 in Berlin on the 22nd and the 23rd.
  boards(context, {
    "20261221": [event("1", "2026-12-21T17:00Z"), event("2", "2026-12-22T00:00Z")],
    "20261222": [event("3", "2026-12-22T18:00Z"), event("4", "2026-12-23T00:00Z")],
  });
  assert.deepEqual(ids(await fetchHubSlice("NBA@20261222@day", signal())), ["2", "3"]);
  assert.deepEqual(ids(await fetchHubSlice("SOCCER_ALL@20261222@day", signal())), ["2", "3"]);
});

test("a fight card that runs past midnight stays whole on both days", async (context) => {
  boards(context, {
    "20261219": [event("9", "2026-12-19T22:00Z", ["2026-12-19T22:00Z", "2026-12-20T02:00Z"])],
  });
  assert.equal((await fetchHubSlice("UFC@20261219@day", signal())).length, 2);
  assert.equal((await fetchHubSlice("UFC@20261220@day", signal())).length, 2);
  assert.equal((await fetchHubSlice("UFC@20261221@day", signal())).length, 0);
});

test("Upcoming reads on into January", async (context) => {
  const asked = boards(context, {
    "2026": [event("5", "2026-12-28T20:00Z")],
    "2027": [event("6", "2027-01-09T20:00Z")],
  });
  assert.deepEqual(ids(await fetchHubSlice("UFC@20261222@upcoming", signal())), ["5", "6"]);
  assert.deepEqual(
    asked.map((one) => one.date),
    ["2026", "2027"],
  );
});

test("Upcoming on the first of a month or year holds that night's US games", async (context) => {
  // 19:45 in New York on the last day before: 01:45 in Berlin on the first.
  boards(context, {
    "202701": [event("1", "2027-02-01T00:45Z")],
    "202702": [event("2", "2027-02-01T18:00Z")],
    "2026": [event("3", "2027-01-01T00:45Z")],
    "2027": [event("4", "2027-01-01T18:00Z")],
  });
  assert.deepEqual(ids(await fetchHubSlice("NBA@20270201@upcoming", signal())), ["1", "2"]);
  assert.deepEqual(ids(await fetchHubSlice("UFC@20270101@upcoming", signal())), ["3", "4"]);
});

test("a year that isn't published yet costs nothing, an outage is still a failure", async (context) => {
  boards(context, { "2026": [event("5", "2026-12-28T20:00Z")], "2027": 404 });
  assert.deepEqual(ids(await fetchHubSlice("UFC@20261222@upcoming", signal())), ["5"]);
  context.mock.restoreAll();
  boards(context, { "2026": [event("5", "2026-12-28T20:00Z")], "2027": 503 });
  await assert.rejects(fetchHubSlice("UFC@20261222@upcoming", signal()));
});

test("a busy month is asked for whole, and February isn't skipped", async (context) => {
  const asked = boards(context, {});
  await fetchHubSlice("MLB@20270131@upcoming", signal());
  assert.deepEqual(asked, [
    { date: "202701", limit: 1000 },
    { date: "202702", limit: 1000 },
    { date: "202703", limit: 1000 },
  ]);
});

test("the score alerts ask for the board the game is on", async () => {
  const { gameBoard } = await import("../src/lib/sports/hub-data");
  const night = Date.parse("2026-12-22T00:00Z");
  assert.equal(gameBoard({ key: "NBA", path: "basketball/nba" }, night), "NBA@20261221@live");
  // TheSportsDB's lists are cut by the viewer's own day.
  assert.equal(gameBoard({ key: "OKTAGON", path: "5702" }, night), "OKTAGON@20261222@live");
  const loops = readFileSync(
    new URL("../src/components/sports-alert-loops.ts", import.meta.url),
    "utf8",
  );
  assert.match(loops, /slices\.add\(gameBoard\(league, startMs\)\)/);
});

/** The same event, being played. */
const playing = (id: string, date: string) => {
  const one = event(id, date);
  for (const bout of one.competitions) bout.status.type = { name: "STATUS_IN", state: "in" };
  return one;
};

test("a game still being played stays on today's list after midnight, whatever board it is on", async (context) => {
  // 00:30 in Berlin on the 23rd, 18:30 in New York on the 22nd.
  context.mock.timers.enable({ apis: ["Date"], now: Date.parse("2026-12-22T23:30Z") });
  const asked = boards(context, {
    "20261222": [
      event("over", "2026-12-22T17:00Z"),
      playing("live", "2026-12-22T21:00Z"),
      event("night", "2026-12-23T00:00Z"),
    ],
    "20261223": [event("next", "2026-12-23T18:00Z")],
  });
  for (const key of ["NBA", "SOCCER_ALL", "F1", "TENNIS"])
    assert.ok(ids(await fetchHubSlice(`${key}@20261223@day`, signal())).includes("live"), key);
  assert.ok(!ids(await fetchHubSlice("NBA@20261223@day", signal())).includes("over"));
  assert.ok(!ids(await fetchHubSlice("F1@20261223@day", signal())).includes("over"));
  // Another day is only that day.
  assert.ok(!ids(await fetchHubSlice("NBA@20261224@day", signal())).includes("live"));
  asked.length = 0;
  // In the afternoon nothing of the evening before is still on, so nothing more is asked for.
  context.mock.timers.setTime(Date.parse("2026-12-23T18:00Z"));
  await fetchHubSlice("F1@20261223@day", signal());
  assert.deepEqual(
    asked.map((one) => one.date),
    ["20261223"],
  );
});

test("yesterday's board failing does not cost today's games", async (context) => {
  context.mock.timers.enable({ apis: ["Date"], now: Date.parse("2026-12-23T07:00Z") });
  boards(context, { "20261222": 503, "20261223": [event("next", "2026-12-23T18:00Z")] });
  assert.deepEqual(ids(await fetchHubSlice("F1@20261223@day", signal())), ["next"]);
});
