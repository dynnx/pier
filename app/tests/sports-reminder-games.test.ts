import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test, { beforeEach } from "node:test";
import ts from "typescript";
import type { SportsGame } from "../src/lib/sports/espn-types";
import { LEAGUES } from "../src/lib/sports/espn-leagues";
import { parseEvents } from "../src/lib/sports/espn-parse";
import { lastResult, nextFixture, parseScheduleEvents, recentForm } from "../src/lib/sports/favourites";
import { parsePublishedEvent } from "../src/lib/sports/event-enrichment";
import { fetchHeadToHead } from "../src/lib/sports/h2h";
import { parseTeamSummary } from "../src/lib/sports/espn-summary";
import { parseDbEvents } from "../src/lib/sports/hub-data";
import { overWord } from "../src/lib/sports/event-status";
import { gameKey, mergeSlices } from "../src/lib/sports/hub-cache";
import * as state from "../src/lib/sports/reminder-state";
import { formatSportsEventDate } from "../src/lib/sports/event-date";
import * as reminders from "../src/lib/sports/reminders";
import * as scores from "../src/lib/sports/score-alerts";

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const values = new Map<string, string>();
Object.defineProperty(globalThis, "localStorage", {
  configurable: true,
  value: {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => void values.set(key, value),
    removeItem: (key: string) => void values.delete(key),
  },
});
beforeEach(() => values.clear());

const side = (name: string) => ({ id: name, name, abbr: "", logo: "", score: "", winner: false });
const game = (startMs: number, more: Partial<SportsGame> = {}): SportsGame => ({
  id: "77",
  league: "NBA",
  state: "pre",
  detail: "",
  startMs,
  home: side("Harbor"),
  away: side("Quay"),
  ...more,
});
const match = (id: string, startMs: number, more: Partial<SportsGame> = {}) =>
  game(startMs, {
    id: `500|${id}`,
    league: "ATP",
    context: { id: "500", name: "Open", round: "", draw: "", venue: "", major: false },
    ...more,
  });
const remind = (of: SportsGame, id = reminders.reminderId(of)) =>
  reminders.saveSportsReminder({
    id,
    name: "Reminder",
    league: of.league,
    startMs: of.startMs,
    leadMinutes: 10,
    channels: ["desktop"],
    sent: {},
    attempted: {},
    failed: [],
  });

test("two matches of one tournament each have their reminder and keep their time", () => {
  const start = Date.now() + 3 * HOUR;
  const [first, second] = [match("1", start), match("2", start + HOUR)];
  remind(first);
  remind(second);
  reminders.syncSportsReminders([first, second]);
  assert.deepEqual(
    reminders.readSportsReminders().map((one) => one.startMs),
    [start, start + HOUR],
  );
  // The first is being played: the second doesn't become a new reminder, or the first one's.
  reminders.syncSportsReminders([{ ...first, state: "in" }, match("3", start + 2 * HOUR), second]);
  assert.deepEqual(
    reminders.readSportsReminders().map((one) => one.startMs),
    [start, start + HOUR],
  );
});

test("a reminder saved before this stays with its match and can still be taken off", () => {
  const start = Date.now() + 3 * HOUR;
  const [early, own] = [match("1", start - HOUR), match("2", start)];
  remind(own, "espn:ATP:500");
  reminders.syncSportsReminders([early, own]);
  const [saved] = reminders.readSportsReminders();
  assert.equal(saved.startMs, start);
  assert.equal(reminders.reminderFor(own, [saved])?.id, "espn:ATP:500");
  assert.equal(reminders.reminderFor(early, [saved]), undefined);
});

test("the scoreboard's postponed games are told apart from finished ones", () => {
  const nba = LEAGUES.find((league) => league.key === "NBA")!;
  const event = (name: string) => ({
    id: name,
    date: "2026-12-22T00:00Z",
    competitions: [
      {
        id: "1",
        status: { type: { name, state: "post" } },
        competitors: ["home", "away"].map((homeAway) => ({
          id: homeAway,
          homeAway,
          team: { id: homeAway, displayName: homeAway },
        })),
      },
    ],
  });
  assert.deepEqual(
    parseEvents([event("STATUS_POSTPONED"), event("STATUS_FINAL")], nba).map((g) => g.calledOff),
    [true, undefined],
  );
  assert.deepEqual(
    parseEvents([event("STATUS_POSTPONED"), event("STATUS_CANCELED")], nba).map((g) => g.postponed),
    [true, undefined],
  );
  assert.deepEqual(
    parseEvents([event("STATUS_POSTPONED"), event("STATUS_CANCELED")], nba).map((g) => g.canceled),
    [undefined, true],
  );
});

test("a game that is called off is not one still to come, whatever the feed files it under (BUG 647)", () => {
  const nba = LEAGUES.find((league) => league.key === "NBA")!;
  const states = (name: string) =>
    ["pre", "in", "post"].flatMap((state) =>
      parseEvents(
        [
          {
            id: "1",
            date: "2026-12-30T00:00Z",
            competitions: [
              {
                id: "1",
                status: { type: { name, state } },
                competitors: ["home", "away"].map((homeAway) => ({
                  id: homeAway,
                  homeAway,
                  team: { id: homeAway, displayName: homeAway },
                })),
              },
            ],
          },
        ],
        nba,
      ).map((g) => g.state),
    );
  assert.deepEqual(states("STATUS_POSTPONED"), ["post", "post", "post"]);
  assert.deepEqual(states("STATUS_CANCELED"), ["post", "post", "post"]);
  assert.deepEqual(states("STATUS_SCHEDULED"), ["pre", "in", "post"]);
  const listed = (strStatus: string) =>
    parseDbEvents(
      [{ idEvent: "2", strTimestamp: "2026-12-30T00:00:00Z", strHomeTeam: "A", strAwayTeam: "B", strStatus }],
      { ...nba, path: "x" },
    ).map((g) => g.state);
  assert.deepEqual(listed("Postponed"), ["post"]);
  assert.deepEqual(listed("NS"), ["pre"]);
  assert.deepEqual(listed("FT"), ["post"]);
});

test("a game that is called off is neither a team's next game nor its last result (BUG 647)", () => {
  const nba = LEAGUES.find((league) => league.key === "NBA")!;
  const team = { name: "Gulls", abbr: "" };
  const day = (days: number) => new Date(Date.now() + days * 24 * HOUR).toISOString();
  const check = (games: SportsGame[], why: string) => {
    assert.equal(nextFixture(games)?.id, "next", why);
    assert.equal(lastResult(games)?.id, "won", why);
    assert.deepEqual(recentForm(games, team, 1), ["win"], why);
  };
  for (const filed of ["pre", "post"]) {
    const row = (id: string, days: number, name: string, state: string, score: string) => ({
      ...{ id, date: day(days) },
      competitions: [
        {
          status: { type: { name, state } },
          competitors: [
            { homeAway: "home", score, team: { id: "9", displayName: "Gulls" } },
            { homeAway: "away", score: "0", team: { id: "2", displayName: "Foxes" } },
          ],
        },
      ],
    });
    const rows = [
      row("won", -7, "STATUS_FINAL", "post", "3"),
      row("off", 2, "STATUS_POSTPONED", filed, "0"),
      row("next", 4, "STATUS_SCHEDULED", "pre", ""),
    ];
    check(parseScheduleEvents(rows, nba), `ESPN, filed under ${filed}`);
  }
  const row = (idEvent: string, days: number, strStatus: string, score: string | null) => ({
    ...{ idEvent, idLeague: "4387", strStatus, strTimestamp: day(days) },
    ...{ strHomeTeam: "Gulls", strAwayTeam: "Foxes", intHomeScore: score, intAwayScore: score && "0" },
  });
  const def = { ...nba, path: "4387" };
  const off = row("off", 2, "Postponed", null);
  // The first was postponed once and has been played since.
  const won = { ...row("won", -7, "FT", "3"), strPostponed: "yes" };
  const games = parseDbEvents([won, off, row("next", 4, "NS", null)], def);
  check(games, "TheSportsDB");
  const game = { ...games[1], id: "7" };
  const opened = parsePublishedEvent(game, def, { ...off, idEvent: "7" })!.game;
  assert.deepEqual([opened.state, opened.calledOff], ["post", true]);
  const again = parsePublishedEvent(game, def, { ...off, idEvent: "7", strStatus: "NS" })!.game;
  assert.deepEqual([again.state, again.calledOff], ["pre", undefined], "it has a new date");
});

test("a card says that a game was called off, not that it is final (BUG 647)", () => {
  const word = (status: string) => {
    const raw = { idEvent: "7", idLeague: "4387", strStatus: status, strTimestamp: "2026-12-30T00:00:00Z" };
    const def = { ...LEAGUES.find((league) => league.key === "NBA")!, path: "4387" };
    const [listed] = parseDbEvents([raw], def);
    const opened = parsePublishedEvent(listed, def, raw)!.game;
    const words = [listed, opened].map((game) => overWord(game, (key) => key));
    assert.equal(words[0], words[1], status);
    return words[0];
  };
  assert.equal(word("Postponed"), "Postponed");
  assert.equal(word("PST"), "Postponed");
  assert.equal(word("Cancelled"), "Canceled");
  assert.equal(word("Abandoned"), "Abandoned");
  assert.equal(word("FT"), "Final");
  // Every card that has only one word for it asks here.
  for (const file of [
    ...["big-picture/sports/bp-sports-card", "big-picture/sports/bp-sports-event-hero"],
    ...["sports/hub-cards", "sports/event-metadata", "sports/baseball-diamond"],
    "live/match-detail-view",
  ]) {
    const source = readFileSync(new URL(`../src/views/${file}.tsx`, import.meta.url), "utf8");
    assert.ok(source.includes("overWord(") && !/["']Final["']/.test(source), file);
  }
});

test("an opened game that was called off is not still to come (BUG 647)", () => {
  const mlb = LEAGUES.find((league) => league.tag === "MLB")!;
  const opened = (name: string, state: string, shortDetail: string) => {
    const competitors = ["home", "away"].map((homeAway) => ({
      ...{ homeAway, score: "0" },
      team: { id: homeAway, displayName: homeAway },
    }));
    const status = { type: { name, state, shortDetail } };
    const game = parseTeamSummary(mlb, "7", {
      header: { competitions: [{ date: "2026-10-09T23:00Z", status, competitors }] },
    })!;
    return [game.state, overWord(game, (key) => key)];
  };
  for (const filed of ["pre", "in", "post"]) {
    assert.deepEqual(opened("STATUS_POSTPONED", filed, "PPD"), ["post", "Postponed"]);
    assert.deepEqual(opened("STATUS_CANCELED", filed, "Canc"), ["post", "Canceled"]);
    assert.deepEqual(opened("STATUS_ABANDONED", filed, "Abandoned"), ["post", "Abandoned"]);
    assert.deepEqual(opened("STATUS_ABANDONED", filed, ""), ["post", "Canceled"], "never empty");
  }
  assert.deepEqual(opened("STATUS_FINAL", "post", "Final"), ["post", "Final"]);
  assert.equal(opened("STATUS_SCHEDULED", "pre", "")[0], "pre");
  assert.equal(opened("STATUS_IN_PROGRESS", "in", "Top 3rd")[0], "in");
});

test("past meetings leave out a game that was called off (BUG 647)", async (t) => {
  const row = (id: string, year: number, name: string, state: string, score: string) => ({
    ...{ id, date: `${year}-01-0${id}T00:00Z` },
    competitions: [
      {
        status: { type: { name, state } },
        competitors: [
          { homeAway: "home", score, winner: score === "3", team: { id: "9", displayName: "Gulls" } },
          { homeAway: "away", score: "0", team: { id: "2", displayName: "Foxes" } },
        ],
      },
    ],
  });
  const events = [
    row("1", 2026, "STATUS_FINAL", "post", "3"),
    row("2", 2026, "STATUS_POSTPONED", "post", "0"),
    row("3", 2026, "STATUS_CANCELED", "post", "0"),
    row("4", 2099, "STATUS_POSTPONED", "pre", "0"),
    row("5", 2099, "STATUS_SCHEDULED", "pre", ""),
  ];
  t.mock.method(globalThis, "fetch", async () =>
    Response.json({ team: { id: "9", displayName: "Gulls" }, season: { year: 2026 }, events }),
  );
  const found = (await fetchHeadToHead("NBA", "9", "2", 1))!;
  assert.deepEqual([found.aWins, found.draws, found.bWins], [1, 0, 0]);
  assert.deepEqual(found.meetings.map((m) => m.id), ["1"]);
  assert.deepEqual(found.upcoming.map((m) => m.id), ["5"]);
});

test("a postponed game is not told as final, and its new date is news again", () => {
  const start = Date.now();
  const known: scores.KnownScores = new Map();
  const told = (one: SportsGame) => scores.scoreNews(known, [one], () => "basketball");
  told(game(start));
  const off = game(start, { state: "post", calledOff: true });
  assert.deepEqual(told(off), []);
  assert.equal(scores.mayBePlaying(off, known, start), false);
  const later = start + 48 * HOUR;
  assert.equal(scores.mayBePlaying(game(later), known, later), true);
  assert.deepEqual(
    told(game(later, { state: "in" })).map((news) => news.kind),
    ["start"],
  );
});

/** The real reminder loop and board check around made-up scoreboards. */
async function loop(boards: Record<string, SportsGame[] | null>) {
  const told: string[] = [];
  const asked: string[] = [];
  const load = (path: string, modules: Record<string, unknown>) => {
    const { outputText } = ts.transpileModule(
      readFileSync(new URL(`../src/components/${path}`, import.meta.url), "utf8"),
      {
        compilerOptions: {
          module: ts.ModuleKind.CommonJS,
          target: ts.ScriptTarget.ES2022,
          jsx: ts.JsxEmit.ReactJSX,
        },
      },
    );
    const module = { exports: {} as any };
    new Function("require", "module", "exports", "navigator", "window", outputText)(
      (name: string) => modules[name] ?? {},
      module,
      module.exports,
      {},
      { addEventListener() {}, removeEventListener() {} },
    );
    return module.exports;
  };
  let run: (() => () => void) | undefined;
  const sink = {
    sendSportsAlert: async (alert: { body: string }) => told.push(alert.body) > 0,
  };
  const loops = load("sports-alert-loops.ts", {
    "@/lib/i18n": { t: (text: string, v?: { n: number }) => text.replace("{n}", String(v?.n)) },
    "@/lib/sports/hub-data": {
      dayStamp: () => "today",
      gameBoard: (league: { key: string }) => `${league.key}@board@live`,
      hubLeague: (tag: string) => ({ key: tag }),
      fetchHubSlice: async (key: string) => {
        asked.push(key);
        const games = boards[key.split("@")[2]];
        if (!games) throw new Error("offline");
        return games;
      },
    },
    "@/lib/sports/esports-feeds": {},
    "@/lib/sports/esports-sports-game": {},
    "@/lib/sports/hub-cache": { gameKey },
    "@/lib/sports/reminders": reminders,
  });
  const nothing = () => undefined;
  load("sports-reminder-loop.tsx", {
    react: {
      useEffect: (start: () => () => void) => void (run = start),
      useRef: (current: unknown) => ({ current }),
      useSyncExternalStore: () => ({ status: "accepted" }),
    },
    "@/lib/profiles": { useActiveKid: () => null },
    "@/lib/settings": { useSettings: () => ({ settings: { webhooks: {} } }) },
    "@/lib/sports/alert-sink": sink,
    "@/lib/i18n/store": { getUiLanguage: () => "en" },
    "@/lib/i18n": { t: (text: string) => text },
    "@/lib/sports/event-date": { formatSportsEventDate },
    "@/lib/sports/reminders": reminders,
    "@/lib/sports/reminder-state": state,
    "@/lib/sports/consent": {},
    "./sports-alert-loops": {
      ...loops,
      useTeamReminders: nothing,
      useCloseGameAlerts: nothing,
      useLiveAlerts: nothing,
      useScoreAlerts: nothing,
    },
  }).SportsReminderLoop({});
  const stop = run!();
  for (let i = 0; i < 20; i += 1) await new Promise((resolve) => setImmediate(resolve));
  stop();
  return { told, asked, saved: reminders.readSportsReminders()[0] };
}

test("a reminder looks at the game again before it goes out", async () => {
  const start = Date.now() + 9.5 * MINUTE;
  remind(game(start));
  const on = await loop({ live: [game(start)] });
  assert.deepEqual(on.told, ["Starts in 10 minutes · NBA"]);
  assert.deepEqual(on.asked, ["NBA@board@live"]);
});

const date = (ms: number) => formatSportsEventDate(ms, "en");

test("a postponed game is told once, with its new start when that is known (BUG 530)", async () => {
  const start = Date.now() + 9.5 * MINUTE;
  const off = game(start, { state: "post", calledOff: true, postponed: true });
  remind(game(start));
  const first = await loop({ live: [off], upcoming: [] });
  assert.deepEqual(first.told, ["Postponed · NBA"]);
  assert.equal(first.saved.awaitingStartTime, true);
  // Another list still has the old start: that is not news, and neither is the next look.
  reminders.syncSportsReminders([game(start)]);
  assert.deepEqual((await loop({ live: [off], upcoming: [] })).told, []);
  // The new date only moves the reminder: it was told already.
  const later = start + 48 * HOUR;
  const again = await loop({ live: [game(later)], upcoming: [game(later)] });
  assert.deepEqual([again.told, again.saved.startMs], [[], later]);

  // Both found out at once, while nobody could be told: one message that has both.
  values.clear();
  remind(game(start));
  reminders.syncSportsReminders([off]);
  reminders.syncSportsReminders([game(later)]);
  assert.deepEqual((await loop({ live: null, upcoming: null })).told, [
    `Postponed · ${date(later)} · NBA`,
  ]);
});

test("a list that still has the postponed start is not news once the new one is known (BUG 530)", async () => {
  const start = Date.now() + 9.5 * MINUTE;
  const off = game(start, { state: "post", calledOff: true, postponed: true });
  const later = game(start + 48 * HOUR);
  remind(game(start));
  assert.equal((await loop({ live: [off], upcoming: [] })).told.length, 1);
  reminders.syncSportsReminders([later]);
  reminders.syncSportsReminders([off]);
  const old = await loop({ live: null, upcoming: null });
  assert.deepEqual([old.told, old.saved.startMs], [[], later.startMs]);
  assert.equal(old.saved.awaitingStartTime, undefined);
  // The new start is called off as well: that is news.
  reminders.syncSportsReminders([{ ...off, startMs: later.startMs }]);
  assert.deepEqual((await loop({ live: null, upcoming: null })).told, ["Postponed · NBA"]);
});

test("a canceled game is told once, also after it was told as postponed", async () => {
  const start = Date.now() + 9.5 * MINUTE;
  const off = game(start, { state: "post", calledOff: true });
  const canceled = { ...off, canceled: true as const };
  const postponed = { ...off, postponed: true as const };
  const quiet = { live: null, upcoming: null };
  remind(game(start));
  assert.deepEqual((await loop({ live: [canceled], upcoming: [] })).told, [
    "sports.canceled · NBA",
  ]);
  // The next look, a list that still says postponed, and one from before all that.
  for (const list of [canceled, postponed, game(start), canceled])
    reminders.syncSportsReminders([list]);
  const again = await loop(quiet);
  assert.deepEqual([again.told, again.saved.awaitingStartTime], [[], true]);

  values.clear();
  remind(game(start));
  assert.equal((await loop({ live: [postponed], upcoming: [] })).told[0], "Postponed · NBA");
  reminders.syncSportsReminders([canceled]);
  assert.deepEqual((await loop(quiet)).told, ["sports.canceled · NBA"]);
  reminders.syncSportsReminders([postponed, canceled]);
  assert.deepEqual((await loop(quiet)).told, []);

  // Canceled after its new date was known, in a list with either start.
  for (const at of [start, start + 48 * HOUR]) {
    values.clear();
    remind(game(start));
    await loop({ live: [postponed], upcoming: [] });
    reminders.syncSportsReminders([game(start + 48 * HOUR)]);
    for (let i = 0; i < 2; i += 1) reminders.syncSportsReminders([{ ...canceled, startMs: at }]);
    assert.deepEqual((await loop(quiet)).told, ["sports.canceled · NBA"]);
    reminders.syncSportsReminders([{ ...canceled, startMs: at }]);
    assert.deepEqual((await loop(quiet)).told, []);
  }

  // Played after all before anyone was told: only the new date is left to say.
  values.clear();
  remind(game(start));
  reminders.syncSportsReminders([canceled]);
  reminders.syncSportsReminders([game(start + 48 * HOUR)]);
  assert.deepEqual((await loop(quiet)).told, [`Postponed · ${date(start + 48 * HOUR)} · NBA`]);

  // Broken off halfway is neither.
  values.clear();
  remind(game(start));
  assert.deepEqual((await loop({ live: [off], upcoming: [] })).told, []);
});

test("a later start on the same day only moves the reminder", async () => {
  remind(game(Date.now() + 9.5 * MINUTE));
  const late = Date.now() + 2 * HOUR;
  const moved = await loop({ live: [game(late)], upcoming: [] });
  assert.deepEqual([moved.told, moved.saved.startMs], [[], late]);
});

test("a game moved to another day, or postponed, is not said to start", async () => {
  const start = Date.now() + 9.5 * MINUTE;
  remind(game(start));
  const moved = await loop({ live: [], upcoming: [game(start + 24 * HOUR)] });
  assert.deepEqual(moved.told, [`Postponed · ${date(start + 24 * HOUR)} · NBA`]);
  assert.equal(moved.saved.startMs, start + 24 * HOUR);

  values.clear();
  remind(game(start));
  const off = await loop({ live: [game(start, { state: "post", calledOff: true })], upcoming: [] });
  assert.deepEqual(off.told, []);
  assert.equal(off.saved.awaitingStartTime, true);
  reminders.syncSportsReminders([game(start + 48 * HOUR)]);
  const [again] = reminders.readSportsReminders();
  assert.equal(again.awaitingStartTime, undefined);
  assert.equal(again.startMs, start + 48 * HOUR);
});

test("a game moved forward is told in time", async () => {
  remind(game(Date.now() + 3 * HOUR));
  const early = await loop({ live: [game(Date.now() + 5 * MINUTE)] });
  assert.deepEqual(early.told, ["Starts in 5 minutes · NBA"]);
});

test("a game moved forward that is under way or over is not said to start (BUG 687)", async () => {
  for (const state of ["in", "post"] as const) {
    values.clear();
    remind(game(Date.now() + 9.5 * MINUTE));
    const began = Date.now() - HOUR;
    const early = await loop({ live: [game(began, { state })] });
    assert.deepEqual([early.told, early.saved.startMs], [[], began], state);
  }
  // Under way at its own time.
  values.clear();
  const start = Date.now() - MINUTE;
  remind(game(start));
  const now = await loop({ live: [game(start, { state: "in" })] });
  assert.deepEqual([now.told.length, now.saved.startMs], [1, start]);
});

test("a reminder that was told is not told again when an older list follows (BUG 691)", async () => {
  const start = Date.now() + 9.5 * MINUTE;
  remind(game(start));
  assert.equal((await loop({ live: [game(start)] })).told.length, 1);
  reminders.syncSportsReminders([game(Date.now() - HOUR, { state: "in" })]);
  reminders.syncSportsReminders([game(start)]);
  assert.deepEqual((await loop({ live: null, upcoming: null })).told, []);
});

test("a game that is off after its reminder was told is still told (BUG 692)", async () => {
  const start = Date.now() + 9.5 * MINUTE;
  for (const [how, word] of [
    [{ postponed: true }, "Postponed"],
    [{ canceled: true }, "sports.canceled"],
  ] as const) {
    values.clear();
    remind(game(start));
    assert.deepEqual((await loop({ live: [game(start)] })).told, ["Starts in 10 minutes · NBA"]);
    const boards = {
      live: [game(start, { state: "post", calledOff: true, ...how })],
      upcoming: [],
    };
    assert.deepEqual((await loop(boards)).told, [`${word} · NBA`]);
    assert.deepEqual((await loop(boards)).told, [], "once");
  }

  // Looked up until the start: every two minutes at the end, before that every fifteen.
  values.clear();
  remind(game(start));
  const told = { ...reminders.readSportsReminders()[0], leadMinutes: 60, sent: { desktop: true } };
  const looks = (wait: number, age: number) =>
    state.reminderToCheck(told, start - (wait + age) * MINUTE, start - wait * MINUTE);
  assert.deepEqual([looks(40, 14), looks(40, 15)], [false, true]);
  assert.deepEqual([looks(9, 1), looks(9, 2)], [false, true]);
  assert.equal(looks(-1, 60), false);
});

test("a game moved a little after its reminder was told, then canceled, is told (BUG 693)", async () => {
  const start = Date.now() + 9.5 * MINUTE;
  const later = start + 30 * MINUTE;
  remind(game(start));
  assert.equal((await loop({ live: [game(start)] })).told.length, 1);
  const moved = await loop({ live: [game(later)], upcoming: [] });
  assert.deepEqual([moved.told, moved.saved.startMs], [[], later]);
  const canceled = game(later, { state: "post", calledOff: true, canceled: true });
  const boards = { live: [canceled], upcoming: [] };
  assert.deepEqual((await loop(boards)).told, ["sports.canceled · NBA"]);
  assert.deepEqual((await loop(boards)).told, [], "once");
});

test("a new date is found while the old day still has the postponed game (BUG 704)", async () => {
  const start = Date.now() + 9.5 * MINUTE;
  const later = start + 48 * HOUR;
  const off = game(start, { state: "post", calledOff: true, postponed: true });
  const both = { live: [off], upcoming: [game(later)] };
  remind(game(start));
  // An older list of the coming games still has it at its old start.
  const first = await loop({ live: [off], upcoming: [game(start)] });
  assert.deepEqual([first.told, first.saved.awaitingStartTime], [["Postponed · NBA"], true]);
  const next = await loop(both);
  assert.deepEqual([next.told, next.saved.startMs], [[], later]);
  assert.equal(next.saved.awaitingStartTime, undefined);

  values.clear();
  remind(game(start));
  assert.deepEqual((await loop(both)).told, [`Postponed · ${date(later)} · NBA`]);
  assert.deepEqual((await loop(both)).told, [], "once");

  // Moved half an hour first and postponed then, with a list from before both.
  values.clear();
  remind(game(start));
  const moved = { ...off, startMs: start + 30 * MINUTE };
  const older = await loop({ live: [moved], upcoming: [game(start)] });
  assert.deepEqual([older.told, older.saved.awaitingStartTime], [["Postponed · NBA"], true]);
});

test("a new start earlier than the postponed one is found (BUG 711)", async () => {
  const start = Date.now() + 9.5 * MINUTE;
  const sooner = start - 6 * MINUTE;
  const off = game(start, { state: "post", calledOff: true, postponed: true });
  const said = ["Starts in 4 minutes · NBA"];
  for (const boards of [
    { live: [off, game(sooner)], upcoming: [game(sooner)] },
    { live: [off, game(sooner)], upcoming: [] },
    { live: [game(sooner), off], upcoming: [] },
  ])
    for (const first of [true, false]) {
      values.clear();
      remind(game(start));
      if (first)
        assert.deepEqual((await loop({ live: [off], upcoming: [] })).told, ["Postponed · NBA"]);
      const found = await loop(boards);
      assert.equal(found.saved.startMs, sooner);
      assert.equal(found.saved.awaitingStartTime, undefined);
      assert.deepEqual(found.told.slice(-1), said);
      // The same lists again, and one with only the old start, change nothing.
      for (const again of [boards, { live: [off], upcoming: [] }]) {
        const next = await loop(again);
        assert.deepEqual([next.told, next.saved.startMs], [[], sooner]);
        assert.equal(next.saved.awaitingStartTime, undefined);
      }
    }

  // Moved half an hour, which was seen, and postponed then: the first start is an old one.
  values.clear();
  remind(game(start));
  const moved = start + 30 * MINUTE;
  reminders.syncSportsReminders([game(moved)]);
  const both = [game(start), { ...off, startMs: moved }];
  const older = await loop({ live: both, upcoming: [game(start)] });
  assert.deepEqual([older.told, older.saved.startMs], [["Postponed · NBA"], moved]);
  assert.equal(older.saved.awaitingStartTime, true);
});

test("a new start that is called off as well is told, whatever the order (BUG 711)", async () => {
  const due = Date.now() + 9.5 * MINUTE;
  for (const sooner of [due - 5 * MINUTE, due + 5 * MINUTE])
    for (const how of [{ canceled: true }, { postponed: true }])
      for (const turned of [false, true]) {
        const line = "canceled" in how ? "sports.canceled · NBA" : "Postponed · NBA";
        const list = (...games: SportsGame[]) => ({
          live: turned ? games.reverse() : games,
          upcoming: [],
        });
        const gone = { state: "post", calledOff: true } as const;
        const old = game(due, { ...gone, postponed: true });
        values.clear();
        remind(game(due));
        assert.equal((await loop(list(old, game(sooner)))).saved.startMs, sooner);
        const off = list(old, game(sooner, { ...gone, ...how }));
        assert.deepEqual((await loop(off)).told, [line]);
        const again = await loop(off);
        assert.deepEqual([again.told, again.saved.awaitingStartTime], [[], true]);
      }
});

test("a reminder set at the new start isn't told as postponed (BUG 711)", async () => {
  const due = Date.now() + 9.5 * MINUTE;
  const sooner = due - 5 * MINUTE;
  const off = game(due, { state: "post", calledOff: true, postponed: true });
  for (const live of [
    [off, game(sooner)],
    [game(sooner), off],
  ])
    for (const open of [false, true])
      for (const first of [false, true]) {
        // The page keeps one of the two, and may be read before or after.
        const page = open ? mergeSlices([{ at: 1, games: live }]) : [];
        values.clear();
        remind(game(sooner));
        if (first) reminders.syncSportsReminders(page);
        assert.deepEqual((await loop({ live, upcoming: [] })).told, ["Starts in 5 minutes · NBA"]);
        for (let turn = 0; turn < 2; turn += 1) {
          reminders.syncSportsReminders(page);
          const next = await loop({ live, upcoming: [] });
          assert.deepEqual([next.told, next.saved.startMs], [[], sooner]);
          assert.equal(next.saved.awaitingStartTime, undefined);
        }
      }
});

test("an older list doesn't bring a postponed game back (BUG 711)", async () => {
  const start = Date.now() + 9.5 * MINUTE;
  const sooner = start - 6 * MINUTE;
  const off = game(start, { state: "post", calledOff: true, postponed: true });
  const noHour = game(start - 5 * HOUR, { dateOnly: "2026-12-22" });
  for (const boards of [
    { live: [off], upcoming: [game(sooner)] },
    { live: [off], upcoming: [noHour] },
    { live: [off, noHour], upcoming: [] },
  ]) {
    values.clear();
    remind(game(start));
    for (const told of [["Postponed · NBA"], []]) {
      const seen = await loop(boards);
      assert.deepEqual([seen.told, seen.saved.startMs], [told, start]);
      assert.equal(seen.saved.awaitingStartTime, true);
    }
  }
  // Only the earlier start is left: it is the new one.
  const left = await loop({ live: [game(sooner)] });
  assert.deepEqual([left.told, left.saved.startMs], [["Starts in 4 minutes · NBA"], sooner]);

  for (let turn = 0; turn < 40; turn += 1)
    reminders.syncSportsReminders([game(start + (turn % 2) * HOUR)]);
  assert.ok(reminders.readSportsReminders()[0].before!.length <= 3, "what is kept doesn't grow");
});

test("without an answer the reminder still comes", async () => {
  remind(game(Date.now() + 9.5 * MINUTE));
  const offline = await loop({ live: null, upcoming: null });
  assert.deepEqual(offline.told, ["Starts in 10 minutes · NBA"]);
});

test("a reminder names who plays, or the round while that isn't known (BUG 531)", () => {
  const start = Date.now() + 3 * HOUR;
  const context = { id: "500", name: "Open", round: "Final", draw: "", venue: "", major: false };
  const final = (home: string, away: string, more: Partial<SportsGame> = {}) =>
    match("9", start, { home: side(home), away: side(away), context, ...more });
  const known = final("Marlin", "Heron");
  const open = final("TBD", "Winner SF1");
  assert.equal(reminders.reminderName(known), "Heron · Marlin");
  assert.equal(reminders.reminderName(open), "Open · Final");
  assert.equal(reminders.reminderName(game(start)), "Quay · Harbor");
  assert.equal(reminders.reminderName(final("Open", "")), "Open");
  const field = ["A", "B", "C"].map(side);
  assert.equal(reminders.reminderName(final("A", "B", { field })), "Open");

  // Set before the players are known; they are named once they are.
  reminders.saveSportsReminder({
    id: reminders.reminderId(open),
    name: reminders.reminderName(open),
    league: open.league,
    startMs: start,
    leadMinutes: 10,
    channels: ["desktop"],
    sent: {},
    attempted: {},
    failed: [],
  });
  reminders.syncSportsReminders([known]);
  const [saved] = reminders.readSportsReminders();
  assert.deepEqual([saved.name, saved.startMs], ["Heron · Marlin", start]);
  const cached = JSON.stringify(reminders.readSportsReminders());
  reminders.syncSportsReminders([known]);
  assert.equal(JSON.stringify(reminders.readSportsReminders()), cached);
});

test("real names stay, and open team games tell each other apart (BUG 641)", () => {
  const start = Date.now() + 3 * HOUR;
  const name = (home: string, away: string, more: Partial<SportsGame> = {}) =>
    reminders.reminderName(game(start, { home: side(home), away: side(away), ...more }));
  const at = (venue: string) => ({
    context: { id: "9", name: "", round: "", draw: "", venue, major: false },
  });
  for (const team of [
    ...["Unknown Pleasures", "Winners Circle", "Winner Esports", "Loser's Club", "TBD Gaming"],
    ...["Byers Green", "Winner-Gaming", "100 Winners", "To Be Champions", "Group Seven"],
    ...["Unknown 9", "Second Group United", "Champion Motors", "National Champions", "Winners Pool Club", "Seed United"],
    ...["Wildcard", "Wildcard Gaming", "W7M Esports", "3DMAX", "Player One Esports"],
    ...["Winner Roundhouse", "Group Winners Club", "G2"],
    ...["Wild Card Gaming", "Team Liquid", "Team 3D", "Team 100", "Player 2 Esports"],
    ...["Winner Alpha", "1st Armored", "W101 Gaming", "RU49 Esports", "Rugby United"],
    ...["AL Rayyan", "NFC Wildcats"],
    ...["A1", "Qualifier Esports", "Lucky Losers Club", "Finalist Gaming", "SF Giants"],
    ...["SF100", "W Match Club", "Runner-up Athletics", "2nd Place Athletic", "AFC Bournemouth"],
  ])
    assert.equal(name("Gulls", team, at("Gull Park")), `${team} · Gulls`);
  for (const open of [
    ...["TBD", "TBA", "TBC", "Unknown", "unknown team", "Winner QF1", "Winner of Match 3"],
    ...["Loser Semifinal", "TBD/TBD", " ", "To be determined", "TO BE ANNOUNCED"],
    ...["To be decided 2", "Winner: QF1", "Loser: Match A", "Winner (A/B)", "Winner - Upper Side"],
    ...["Quarterfinal 1 Winner", "Group A Winner", "Group B 2nd Place"],
    ...["Third Place Group A/B/C/D", "Runner-up Group A", "Runner-up", "2nd Group B", "1st Place Pool C"],
    ...["Quarterfinal Winner 1", "NFC Champion", "Eastern Conference Champion", "Winners QF1", "TBD."],
    ...["Winners of Semifinal 2", "Seed 1", "#4 Seed", "No. 2 seed"],
    ...["Group A Winners", "Group C Second Place", "W49", "L 101", "2B", "3A/B/C/D"],
    ...["Player TBD", "Fighter to be announced", "Winner Wild Card", "Winner Round 2"],
    ...["NFC Wild Card Winner", "Wild Card 1", "East Champion"],
    ...["AL Wild Card", "NFC Wild Card", "National League Wild Card", "NFC Wildcard", "Wild Card"],
    ...["Winner AL Wild Card", "W101/W102", "L101/102", "RU49", "1st A"],
    ...["3rd A/B/C", "Winner A", "Winner of B/C", "Team 1", "Player 2"],
    ...["Qualifier", "Qualifier 1", "Lucky Loser", "Runner-up A", "2nd Place A"],
    ...["W Match 49", "SF1", "QF1", "Finalist 1", "AFC #1 Seed"],
  ])
    assert.equal(name(open, "TBD", at("Gull Park")), "Gull Park", open);
  assert.equal(name("TBD", "TBD", at("Fox Field")), "Fox Field");
  assert.equal(name("TBD", "TBD"), "TBD · TBD", "nothing tells which one");
  assert.equal(name("Gulls", "TBD", at("Gull Park")), "TBD · Gulls");
  const note = "ALCS - Game 1";
  assert.equal(name("TBD", "TBD", { note }), note);
  assert.equal(name("TBD", "TBD", { note, ...at("Gull Park") }), `${note} · Gull Park`);
  assert.equal(name("Gulls", "TBD", { note, ...at("Gull Park") }), "TBD · Gulls");

  const team = (id: string, homeAway: string) => ({
    ...{ id, homeAway },
    team: { id, displayName: "TBD" },
  });
  const competition = {
    ...{ id: "7", date: "2026-10-09T23:00Z", notes: [{ headline: note }] },
    competitors: [team("1", "home"), team("2", "away")],
  };
  const mlb = LEAGUES.find((league) => league.tag === "MLB")!;
  const [parsed] = parseEvents([{ id: "7", competitions: [competition] }], mlb);
  assert.equal(reminders.reminderName(parsed), note);
});

test("an older reminder isn't given to another match with the same start (BUG 531)", () => {
  const start = Date.now() + 3 * HOUR;
  const first = match("1", start, { home: side("Ames"), away: side("Boyd") });
  const second = match("2", start, { home: side("Cole"), away: side("Dunn") });
  remind(second, "espn:ATP:500");
  const before = JSON.stringify(reminders.readSportsReminders());
  const off = { ...first, state: "post" as const, calledOff: true, postponed: true };
  reminders.syncSportsReminders([off, second]);
  reminders.syncSportsReminders([first, second]);
  assert.equal(JSON.stringify(reminders.readSportsReminders()), before);
  // Also when only one of the two is in the list.
  reminders.syncSportsReminders([first]);
  assert.equal(reminders.readSportsReminders()[0].name, "Reminder");
  assert.equal(
    reminders.remindedGame({ id: "espn:ATP:500", startMs: start }, [second, second]),
    second,
  );
});

test("both places that set a reminder use that name", () => {
  for (const path of ["sports/reminder-button.tsx", "big-picture/sports/use-bp-sports-event.ts"])
    assert.match(
      readFileSync(new URL(`../src/views/${path}`, import.meta.url), "utf8"),
      /name: reminderName\(game\),/,
    );
});
