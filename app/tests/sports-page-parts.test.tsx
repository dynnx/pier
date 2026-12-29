import * as React from "react";
import assert from "node:assert/strict";
import test from "node:test";
import { act, renderElement } from "./helpers/picker-dom.tsx";
import { calendarEvents, calendarGame } from "../src/lib/sports/calendar-sports.ts";
import type { SportsGame } from "../src/lib/sports/espn-types.ts";
import { circuitBox } from "../src/lib/sports/f1-circuit.ts";
import { coverScore } from "../src/lib/sports/hide-scores.ts";
import circuits from "../src/assets/sports/circuits.json" with { type: "json" };

const { BigPicture } = await import("../src/views/sports/page/big-picture.tsx");
const { AuthProvider } = await import("../src/lib/auth.tsx");
const { TogetherProvider } = await import("../src/lib/together/provider.tsx");
const { ViewProvider } = await import("../src/lib/view.tsx");
const { FollowTeams } = await import("../src/views/sports/page/follow-teams.tsx");
const { SportsToday } = await import("../src/views/sports/today/index.tsx");
const { readF1 } = await import("../src/lib/sports/f1-data.ts");
const { ComingUp } = await import("../src/views/sports/page/coming-up.tsx");
const { YourSportsMenu } = await import("../src/views/sports/page/your-sports-menu.tsx");

const HOUR = 3_600_000;
const NOW = new Date(2027, 0, 4, 15, 0).getTime();
const nothing = () => {};
const side = (name: string, score: string, extra = {}) => ({
  id: name,
  name: `Made Up ${name}`,
  shortName: name,
  abbr: name.slice(0, 3),
  logo: "",
  score,
  winner: false,
  color: "552583",
  altColor: "fdb927",
  ...extra,
});
const game = (id: string, state: string, hours: number, extra = {}) =>
  ({
    id,
    league: "NBA",
    state,
    detail: state === "in" ? "3rd 4:12" : "",
    startMs: NOW + hours * HOUR,
    away: side(`Herons${id}`, "87"),
    home: side(`Foxes${id}`, "91", { color: "007a33", altColor: "ffffff" }),
    ...extra,
  }) as SportsGame;
const page = () => document.getElementById("root")!;
const text = () => page().textContent ?? "";
const draw = (element: React.ReactNode) => 
  renderElement(
    <AuthProvider>
      <TogetherProvider>
        <ViewProvider>{element}</ViewProvider>
      </TogetherProvider>
    </AuthProvider>,
  );
let retried = 0;
const picture = (shown: SportsGame | undefined, loading = false, unavailable = false) => (
  <BigPicture
    game={shown}
    now={NOW}
    loading={loading}
    unavailable={unavailable}
    onRetry={() => retried++}
    active
    onOpen={nothing}
    onCustomize={nothing}
  />
);

const noEsports = {
  games: [],
  matchOf: () => undefined,
  followed: () => false,
  loading: false,
  unavailable: false,
};
const opened: string[] = [];
const today = (games: SportsGame[], extra = {}) => (
  <SportsToday
    games={games}
    esports={noEsports}
    leagues={["NBA"]}
    group="all"
    teams={[]}
    asks={false}
    active
    now={NOW}
    onOpen={(item) => opened.push(item.id)}
    onSchedule={nothing}
    onCustomize={() => opened.push("choose")}
    {...extra}
  />
);
/** jsdom measures nothing, and the line of time is drawn to the width it gets. */
Object.defineProperty(window.HTMLElement.prototype, "clientWidth", { get: () => 1200 });
Object.assign(globalThis, {
  ResizeObserver: class {
    observe() {}
    disconnect() {}
  },
});

test("the picture on top shows both teams and the score, or dots when scores are hidden", async () => {
  const live = game("1", "in", -1);
  let part = await draw(picture(live));
  assert.match(text(), /Made Up Herons1[^]*87[^]*Made Up Foxes1[^]*91/);
  await part.unmount();
  part = await draw(picture(coverScore(live)));
  assert.match(text(), /Herons1/);
  assert.doesNotMatch(page().innerHTML, /87<|91<|"87|"91/);
  assert.match(text(), /•/);
  await part.unmount();
});

test("hidden scores stay hidden on the tiles, the rows and the list of finished games", async () => {
  const race = game("race", "in", -1, {
    league: "F1",
    context: { kind: "race", name: "Made Up Grand Prix" },
    field: [
      { id: "a", name: "Ada Quick", order: 1 },
      { id: "b", name: "Bo Fast", order: 2 },
      { id: "c", name: "Cy Swift", order: 3 },
    ],
  });
  const games = [game("1", "in", -1), race];
  let part = await draw(today(games));
  assert.match(text(), /87/);
  assert.match(text(), /Made Up Grand Prix/);
  await part.unmount();
  part = await draw(today([race]));
  assert.match(text(), /Running order1Ada Quick2Bo Fast/);
  await part.unmount();
  for (const covered of [games.map(coverScore), [coverScore(race)]]) {
    part = await draw(today(covered));
    assert.doesNotMatch(text(), /87|91|Quick|Fast|Swift/);
    await part.unmount();
  }
});

test("a finished result waits to be asked for, even when scores are shown", async () => {
  const part = await draw(today([game("2", "post", -4, { detail: "Final/OT" }), game("3", "pre", 3)]));
  assert.match(text(), /While you were away/);
  assert.match(text(), /Herons2/);
  assert.doesNotMatch(text(), /87|91|OT/);
  const ask = [...page().querySelectorAll("button")].find((b) => b.textContent === "Show result")!;
  await act(() => ask.click());
  assert.match(text(), /87 – 91/);
  await part.unmount();
});

test("nobody chose yet: the page asks first and still shows events", async () => {
  const part = await draw(today([game("1", "in", -1)], { asks: true }));
  assert.match(text(), /What do you follow\?[^]*Herons1/);
  await act(() => page().querySelector<HTMLButtonElement>(".sn-ask button")!.click());
  assert.equal(opened.pop(), "choose");
  await part.unmount();
});

test("everything live at once: five lines beside the big one, the rest one press away", async () => {
  const many = Array.from({ length: 30 }, (_, i) => game(`n${i}`, "in", -1));
  const part = await draw(today(many));
  assert.equal(page().querySelectorAll(".sn-line").length, 5);
  await act(() => page().querySelector<HTMLButtonElement>(".sn-side header button")!.click());
  assert.equal(page().querySelectorAll(".sn-line").length, 29);
  await part.unmount();
});

test("a team is offered only from a chosen league, and only that league is asked", async () => {
  const asked: string[] = [];
  const before = globalThis.fetch;
  globalThis.fetch = (async (url: unknown) => {
    asked.push(String(url));
    return new Response("{}");
  }) as typeof fetch;
  try {
    const offer = (leagues: string[]) => (
      <FollowTeams group="all" leagues={leagues} active onCustomize={nothing} onFollowed={nothing} />
    );
    let part = await draw(offer(["F1", "SPEEDSKATING"]));
    assert.deepEqual(asked.filter((url) => /teams/.test(url)), []);
    assert.equal(page().querySelectorAll(".spg-follow").length, 0);
    await part.unmount();
    part = await draw(offer(["NHL"]));
    assert.ok(asked.some((url) => /nhl/.test(url)));
    assert.ok(!asked.some((url) => /nba|nfl|soccer/.test(url)));
    await part.unmount();
  } finally {
    globalThis.fetch = before;
  }
});

test("a day without events opens on the next weeks", async () => {
  const events = calendarEvents("speed")
    .map((event) => calendarGame(event, "2027-01-04"))
    .filter((item) => item.startMs > NOW);
  const part = await draw(today(events, { leagues: [] }));
  assert.ok(page().querySelector(".sn-weeks .sn-bar"));
  assert.equal(
    page().querySelector('.sn-time [aria-pressed="true"]')!.textContent,
    "Next 4 weeks",
  );
  await part.unmount();
});

test("a game that has not started shows no score", async () => {
  const part = await draw(picture(game("1", "pre", 2)));
  assert.doesNotMatch(text(), /87|91/);
  await part.unmount();
});

test("games saved by the version before have no colors and still draw everywhere", async () => {
  const bare = { color: undefined, altColor: undefined, shortName: undefined };
  const old = game("1", "in", -1);
  const saved = { ...old, away: { ...old.away, ...bare }, home: { ...old.home, ...bare } };
  let part = await draw(picture(saved));
  assert.match(text(), /Made Up Herons1[^]*87/);
  await part.unmount();
  part = await draw(today([saved, game("9", "in", -1)]));
  assert.match(text(), /Herons1[^]*87/);
  await part.unmount();
});

test("with no game the page says so only after loading", async () => {
  let part = await draw(picture(undefined, true));
  assert.equal(text(), "");
  assert.ok(page().querySelector("[role=status]"));
  await part.unmount();
  part = await draw(picture(undefined));
  assert.match(text(), /No games to show/);
  await part.unmount();
});

test("the cards under Coming up keep the order they are given and open their event", async () => {
  const opened: string[] = [];
  const events = calendarEvents("speed")
    .map((event) => calendarGame(event, "2027-01-04"))
    .filter((item) => item.startMs > NOW)
    .slice(0, 5);
  const part = await draw(
    <ComingUp games={events} limit={3} onOpen={(item) => opened.push(item.id)} />,
  );
  assert.equal(page().querySelectorAll("li").length, 3);
  await act(() => page().querySelector<HTMLButtonElement>("header button")!.click());
  const dates = [...page().querySelectorAll("time")].map((time) => time.dateTime);
  assert.equal(dates.length, 5);
  assert.deepEqual(dates, [...dates].sort());
  await act(() => page().querySelector<HTMLButtonElement>("li button")!.click());
  assert.deepEqual(opened, [events[0].id]);
  await part.unmount();
});

test("the sports menu offers every picked sport, all of them together and the way to the rest", async () => {
  const picked: string[] = [];
  const groups = ["basketball", "hockey", "skating"].map((key) => ({
    key,
    label: key,
    labelEn: key,
  }));
  const part = await draw(
    <YourSportsMenu
      groups={groups}
      value="all"
      onPick={(group) => picked.push(group)}
      onExplore={() => picked.push("explore!")}
    />,
  );
  const button = () => page().querySelector<HTMLButtonElement>("button")!;
  const options = () => [...document.querySelectorAll<HTMLElement>('[role="option"]')];
  await act(() => button().click());
  assert.equal(options().length, groups.length + 2);
  for (const at of [1, 2, 3, 4]) {
    if (!options().length) await act(() => button().click());
    await act(() => options()[at].click());
  }
  assert.deepEqual(picked, ["basketball", "hockey", "skating", "explore!"]);
  await part.unmount();
});

test("every race track fits inside its own box", () => {
  for (const track of circuits) {
    const [, , width, height] = circuitBox(track.path).split(" ").map(Number);
    assert.ok(width > 20 && width < 1200 && height > 20 && height < 1200, track.name);
  }
});

test("the event on top is not listed again beside it", async () => {
  const [lead, other] = [game("lead", "pre", 2), game("other", "pre", 3)];
  const part = await draw(
    today([lead, other]),
  );
  const beside = page().querySelector(".sn-side")?.textContent ?? "";
  assert.doesNotMatch(beside, /Heronslead/);
  await part.unmount();
});

test("a hidden race on top names nobody", async () => {
  for (const league of ["F1", "PGA"]) {
    const race = game("race", "in", -1, {
      league,
      context: { id: "r", name: "Made Up Grand Prix" },
      field: ["Herons", "Foxes", "Swifts"].map((name) => side(name, "1")),
    });
    let part = await draw(picture(race));
    assert.match(text(), /Foxes/);
    await part.unmount();
    part = await draw(picture(coverScore(race)));
    assert.match(text(), /Made Up Grand Prix/);
    assert.doesNotMatch(page().innerHTML, /Foxes|Herons|Swifts/);
    await part.unmount();
  }
});

test("when no source answers, the page says so and offers to try again", async () => {
  const part = await draw(picture(undefined, false, true));
  assert.match(text(), /can't be loaded/);
  assert.doesNotMatch(text(), /Choose your sports|No games/);
  await act(() => page().querySelector<HTMLButtonElement>("button")!.click());
  assert.equal(retried, 1);
  await part.unmount();
});

test("a delayed game says so in place of its old start", async () => {
  const late = game("late", "pre", 1, { detail: "Delayed" });
  let part = await draw(
    today([late]),
  );
  assert.match(page().querySelector(".sn-panel")!.textContent!, /Delayed/);
  assert.match(page().querySelector(".sn-ruler")!.textContent!, /Delayed/);
  await part.unmount();
  part = await draw(picture(late));
  assert.match(page().querySelector(".spg-foot-when")!.textContent!, /Delayed/);
  await part.unmount();
});

const round = (year: number, n: number, date: string) => ({
  season: String(year),
  round: String(n),
  raceName: "Made Up Prix",
  date,
  Circuit: { circuitId: "x", circuitName: "X", Location: { locality: "Xville", country: "" } },
});
/** A season saved by the page: `counted` rounds are in its table. */
const saveSeason = (counted: number, dates: string[]) => {
  const keep = (path: string, MRData: object) => {
    localStorage.setItem(
      `harbor.sports.f1.v1:${path}`,
      JSON.stringify({ at: Date.now(), data: { MRData: { total: "1", ...MRData } } }),
    );
    // Drawing clears the storage; what was read once stays in memory.
    readF1(path);
  };
  const row = (familyName: string, points: string) => ({
    position: "1",
    points,
    wins: "0",
    Driver: { driverId: familyName, givenName: "Zed", familyName, dateOfBirth: "", nationality: "" },
    Constructors: [{ constructorId: "t", name: "Tide" }],
  });
  const year = new Date(NOW).getFullYear();
  keep(`${year}/driverstandings/?limit=100`, {
    StandingsTable: {
      StandingsLists: [
        {
          season: String(year),
          round: String(counted),
          DriverStandings: [row("Winner", "125"), row("Second", "99")],
        },
      ],
    },
  });
  keep(`${year}/?limit=100`, { RaceTable: { Races: dates.map((date, i) => round(year, i + 1, date)) } });
  keep(`${year + 1}/?limit=100`, { RaceTable: { Races: [] } });
};
const F1 = { leagues: ["F1"] };
const nextRace = () =>
  game("n", "pre", 5 * 24, {
    league: "F1",
    away: side("", ""),
    context: { id: "n", name: "Next Prix", round: "", draw: "", major: false },
  });
const points = () => /125/.test(text());

test("the table waits for two days after a race, on top and below, and then shows", async () => {
  saveSeason(1, ["2027-01-03", "2027-01-09"]);
  let view = await draw(today([nextRace()], F1));
  assert.ok(!points(), "yesterday's race must not be given away");
  assert.match(text(), /Show standings/);
  await view.unmount();
  view = await draw(today([nextRace()], { ...F1, now: NOW + 3 * 24 * HOUR }));
  assert.ok(points());
  assert.doesNotMatch(text(), /Show standings/);
  await view.unmount();
});

const fight = (id: string, state: string, hours: number, a: string, b: string, extra = {}) =>
  game(id, state, hours, {
    league: "UFC",
    away: side(a, "", { winner: state === "post" }),
    home: side(b, ""),
    context: { id: "card", name: "Fight Night", round: "", draw: "", major: false },
    ...extra,
  });
const UFC = { leagues: ["UFC"] };

test("a fight night is one event, names who is fighting and who won", async () => {
  let view = await draw(
    today([fight("a", "post", -2, "Ash", "Birch"), fight("b", "post", -1, "Cedar", "Doum")], UFC),
  );
  assert.equal(page().querySelectorAll(".sn-missed li").length, 1);
  await act(async () =>
    (page().querySelector(".sn-missed li > button:last-child") as HTMLElement).click(),
  );
  assert.match(page().querySelector(".sn-result")!.textContent!, /Cedar|Ash/);
  await view.unmount();
  view = await draw(
    today(
      [
        fight("a", "in", -1, "Ash", "Birch"),
        fight("b", "pre", 1, "Cedar", "Doum"),
        fight("c", "pre", 2, "Elm", "Fir"),
      ],
      UFC,
    ),
  );
  assert.match(page().querySelector(".sn-panel")!.textContent!, /Ash.*Birch/);
  assert.equal(page().querySelectorAll(".sn-aside li").length, 0);
  await view.unmount();
});

test("an event today without a start time is still on the page", async () => {
  const view = await draw(
    today([game("d", "pre", -3, { dateOnly: "2027-01-04" })]),
  );
  assert.match(text(), /Heronsd/);
  assert.doesNotMatch(text(), /Nothing is scheduled/);
  await view.unmount();
});

test("the next weeks fill in when their events arrive late", async () => {
  const later = [game("w", "pre", 50), game("x", "pre", 80)];
  const { TimeLine } = await import("../src/views/sports/today/time-line.tsx");
  function Late() {
    const [ahead, setAhead] = React.useState<SportsGame[]>([]);
    return (
      <>
        <button id="late" type="button" onClick={() => setAhead(later)} />
        <TimeLine today={[]} ahead={ahead} now={NOW} onOpen={nothing} onSchedule={nothing} />
      </>
    );
  }
  const view = await draw(<Late />);
  await act(async () => (document.getElementById("late") as HTMLElement).click());
  assert.equal(page().querySelectorAll(".sn-bar").length, 2);
  await view.unmount();
});

test("a day with a hundred games stays short until all are asked for", async () => {
  const many = Array.from({ length: 120 }, (_, i) => game(`m${i}`, "pre", 1 + (i % 6)));
  const view = await draw(today(many));
  const lanes = () =>
    Number((page().querySelector(".sn-ruler") as HTMLElement).style.getPropertyValue("--lanes"));
  assert.ok(lanes() <= 8, String(lanes()));
  const more = [...page().querySelectorAll(".sn-time .sn-more")].at(-1) as HTMLElement;
  assert.match(more.textContent!, /120/);
  await act(async () => more.click());
  assert.equal(page().querySelectorAll(".sn-spot").length, 120);
  await view.unmount();
});
