import * as React from "react";
import assert from "node:assert/strict";
import test from "node:test";
import { act, renderElement } from "./helpers/picker-dom.tsx";
import { calendarEvents, calendarGame } from "../src/lib/sports/calendar-sports.ts";
import type { SportsGame } from "../src/lib/sports/espn-types.ts";

class Watcher {
  observe() {}
  unobserve() {}
  disconnect() {}
}
Object.assign(globalThis, { ResizeObserver: Watcher, IntersectionObserver: Watcher });

const START = Date.parse("2026-12-06T18:00:00Z");
const NAMES = /Ann One|Ben Two|Cat Three|Keel|Tide/;
const person = (id: string, order: number, name: string) => ({
  id,
  order,
  type: "athlete",
  score: `-${9 - order}`,
  athlete: { displayName: name },
});
const espn = (id: string) => ({
  events: [
    {
      id,
      competitions: [
        {
          id: "9",
          date: "2026-12-06T18:00:00Z",
          type: { abbreviation: "Race" },
          status: { type: { shortDetail: "Round 3" } },
          competitors: [person("1", 1, "Ann One"), person("2", 2, "Ben Two")],
        },
      ],
    },
  ],
});
const driver = {
  driverId: "keel",
  givenName: "Ada",
  familyName: "Keel",
  nationality: "Danish",
  permanentNumber: "7",
};
const table = { position: "1", points: "400", wins: "9" };
const list = {
  season: "2026",
  round: "24",
  DriverStandings: [{ ...table, Driver: driver, Constructors: [{ name: "Tide" }] }],
  ConstructorStandings: [{ ...table, Constructor: { constructorId: "t", name: "Tide" } }],
};
const published = {
  idEvent: "71",
  idLeague: "",
  strEvent: "Made Up Classic",
  strStatus: "Match Finished",
  strResult: "1\tAnn One\tA\t4:01\n2\tBen Two\tB\t4:02",
  strDescriptionEN: "Won by Cat Three in the end.",
  strHomeTeam: "Made Up Foxes",
  strAwayTeam: "Made Up Herons",
  intHomeScore: "87",
  intAwayScore: "91",
};
const nascarRace = {
  race_id: 5,
  series_id: 1,
  race_season: 2026,
  race_name: "Made Up 400",
  track_name: "Made Up Speedway",
  date_scheduled: "2026-12-06T13:00:00",
  winner_driver_id: 1,
  schedule: [{ run_type: 3, event_name: "Main race", start_time_utc: "2026-12-06T18:00:00" }],
};
const nascarResults = [
  { driver_id: 1, driver_fullname: "Ann One", finishing_position: 1, diff_time: 0 },
  { driver_id: 2, driver_fullname: "Ben Two", finishing_position: 2, diff_time: 1.5 },
];
const skating = calendarEvents("figure").find((item) => item.name === "Skate Canada")!;
let league = "";
const answer = (url: string): unknown => {
  if (url.includes("race_list_basic")) return { series_1: [nascarRace] };
  if (url.includes("weekend-feed"))
    return {
      weekend_race: [
        { ...nascarRace, total_race_time: "3:01:01", average_speed: 141, results: nascarResults },
      ],
    };
  if (url.includes("lookupevent")) return { events: [{ ...published, idLeague: league }] };
  if (url.includes("eventresults")) return { results: [] };
  if (url.includes("standings")) return { MRData: { StandingsTable: { StandingsLists: [list] } } };
  if (url.includes("jolpi")) return { MRData: { RaceTable: { Races: [] } } };
  if (url.includes("scoreboard")) return espn("70");
  if (url.includes("wikipedia"))
    return {
      parse: {
        wikitext: `== International medalists ==\n=== Men ===\n|-\n| [[${skating.name}]]\n| {{FS skater|USA|Ann One}}\n| {{FS skater|JPN|Ben Two}}\n| {{FS skater|FRA|Cat Three}}\n== End ==`,
      },
    };
  if (url.includes("opendota.com/api/proMatches"))
    return [
      {
        match_id: 7001,
        start_time: Math.floor(Date.now() / 1000) - 7200,
        duration: 2400,
        radiant_team_id: 1,
        dire_team_id: 2,
        radiant_name: "Made Up Foxes",
        dire_name: "Made Up Herons",
        leagueid: 3,
        league_name: "Made Up Cup",
        radiant_score: 87,
        dire_score: 91,
        radiant_win: false,
      },
    ];
  if (url.includes("opendota.com")) return [];
  return {};
};
globalThis.fetch = window.fetch = (async (input: string | URL | Request) =>
  new Response(JSON.stringify(answer(String(input instanceof Request ? input.url : input))), {
    status: 200,
  })) as typeof fetch;

const { coverScore } = await import("../src/lib/sports/hide-scores.ts");
const { hubLeague, HUB_LEAGUES } = await import("../src/lib/sports/hub-data.ts");
const { HubCompetition } = await import("../src/views/sports/hub-competition.tsx");
const { F1Hub } = await import("../src/views/sports/f1-hub.tsx");
const { CalendarEventDetails } = await import("../src/views/sports/calendar-event.tsx");
const { LegacyEsportsEvent } = await import("../src/views/sports/legacy-esports-event.tsx");
const { ViewProvider } = await import("../src/lib/view.tsx");
const { AuthProvider } = await import("../src/lib/auth.tsx");
const { TogetherProvider } = await import("../src/lib/together/provider.tsx");
const { EventMetadata } = await import("../src/views/sports/event-metadata.tsx");

const side = (name: string, score: string) =>
  ({ id: name, name, abbr: "", logo: "", score, winner: false }) as SportsGame["home"];
const event = (tag: string, extra: Partial<SportsGame> = {}): SportsGame => ({
  id: "70",
  league: tag,
  state: "in",
  detail: "Round 3",
  startMs: START,
  home: side("Ann One", "1st"),
  away: side("Ben Two", "2nd"),
  field: [side("Ann One", "1st"), side("Ben Two", "2nd"), side("Cat Three", "3rd")],
  context: { id: "70", name: "Made Up 400", round: "", draw: "", venue: "", major: false },
  ...extra,
});
const text = () => document.getElementById("root")!.textContent ?? "";
const settle = () => act(() => new Promise((resolve) => setTimeout(resolve, 1500)));

/** One event page, first covered and then after "Show the score", as the match page hands it on. */
async function open(real: SportsGame, page: (game: SportsGame) => React.ReactNode) {
  let show = () => {};
  function Page() {
    const [shown, setShown] = React.useState(false);
    show = () => setShown(true);
    return <>{page(shown ? real : coverScore(real))}</>;
  }
  const drawn = await renderElement(<Page />);
  await settle();
  const hidden = text();
  await act(() => show());
  await settle();
  const seen = text();
  await drawn.unmount();
  return { hidden, seen };
}

for (const [name, tag] of [
  ["golf", "PGA"],
  ["Formula 1", "F1"],
  ["NASCAR", "NASCAR"],
])
  test(`the own page of a hidden ${name} event names nobody until the score is asked for`, async () => {
    const state = tag === "NASCAR" ? "post" : "in";
    const { hidden, seen } = await open(event(tag, { state }), (game) => (
      <HubCompetition game={game} />
    ));
    assert.doesNotMatch(hidden, NAMES);
    assert.doesNotMatch(hidden, /The field|3:01:01|141/);
    assert.match(hidden, /Order hidden/);
    assert.match(hidden, tag === "NASCAR" ? /Scheduled laps/ : /Event schedule/);
    assert.match(seen, /Ann One[^]*Ben Two/);
    assert.doesNotMatch(seen, /Order hidden/);
  });

test("the Formula 1 standings wait too: after the race they tell who scored", async () => {
  const { hidden, seen } = await open(event("F1"), (game) => <F1Hub game={game} />);
  assert.doesNotMatch(hidden, /Keel|Tide|400|After round/);
  assert.match(hidden, /Order hidden/);
  assert.match(seen, /Ada Keel/);
});

test("a published event keeps its result, score and report covered, and shows them when asked", async () => {
  const def = HUB_LEAGUES.find((item) => /^\d+$/.test(item.path) && item.group === "volleyball")!;
  league = def.path;
  const real = event(def.tag, {
    id: "71",
    source: "thesportsdb-hub",
    state: "post",
    field: undefined,
    home: side("Made Up Foxes", "87"),
    away: side("Made Up Herons", "91"),
  });
  const { hidden, seen } = await open(real, (game) => (
    <EventMetadata game={game} league={hubLeague(def.tag)!} />
  ));
  assert.match(hidden, /Made Up Foxes/);
  assert.doesNotMatch(hidden, /87|91|Ann One|Ben Two|Cat Three/);
  assert.match(seen, /87 : 91/);
  assert.match(seen, /Ann One[^]*Ben Two/);
  assert.match(seen, /Won by Cat Three/);
});

test("the medals of a hidden skating event wait too", async () => {
  const real = { ...calendarGame(skating, skating.end), state: "post" as const };
  const { hidden, seen } = await open(real, (game) => (
    <AuthProvider>
      <TogetherProvider>
        <ViewProvider>
          <CalendarEventDetails game={game} />
        </ViewProvider>
      </TogetherProvider>
    </AuthProvider>
  ));
  assert.doesNotMatch(hidden, NAMES);
  assert.match(hidden, /This season/);
  assert.match(seen, /Ann One[^]*Ben Two[^]*Cat Three/);
});

test("a hidden esports match does not take the score from its own feed", async () => {
  const real = event("DOTA2", {
    id: "7001",
    state: "post",
    startMs: Date.now() - 7_200_000,
    field: undefined,
    home: side("Made Up Foxes", "0"),
    away: side("Made Up Herons", "1"),
  });
  const { hidden, seen } = await open(real, (game) => (
    <AuthProvider>
      <TogetherProvider>
        <ViewProvider>
          <LegacyEsportsEvent game={game} page onClose={() => {}} />
        </ViewProvider>
      </TogetherProvider>
    </AuthProvider>
  ));
  assert.match(hidden, /Made Up Foxes/);
  assert.match(hidden, /• : •/);
  assert.match(seen, /87 : 91/);
});
