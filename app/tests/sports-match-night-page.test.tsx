import * as React from "react";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { act, renderElement } from "./helpers/picker-dom.tsx";
import { calendarEvents, calendarGame } from "../src/lib/sports/calendar-sports.ts";
import type { SportsGame } from "../src/lib/sports/espn-types.ts";
import { coverScore } from "../src/lib/sports/hide-scores.ts";

const { AuthProvider } = await import("../src/lib/auth.tsx");
const { TogetherProvider } = await import("../src/lib/together/provider.tsx");
const { ViewProvider } = await import("../src/lib/view.tsx");
const { MatchNight } = await import("../src/views/sports/match-night/index.tsx");
const { MultiviewPicker } = await import("../src/views/sports/match-night/multiview-picker.tsx");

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
    home: side(`Foxes${id}`, "91", { color: "007a33" }),
    ...extra,
  }) as SportsGame;
const racer = (name: string, order: number) => ({ id: name, name, order, abbr: "", logo: "", score: "", winner: false });
const race = (extra = {}) =>
  game("race", "in", -1, {
    league: "F1",
    lap: 34,
    context: { id: "r", name: "Made Up Grand Prix", round: "", venue: "", draw: "", major: false },
    field: ["Ada Quick", "Bo Fast", "Cy Swift", "Di Rapid"].map((name, i) => racer(name, i + 1)),
    ...extra,
  });
const esportsMatch = {
  id: "m",
  game: "lol",
  state: "live",
  startMs: NOW - HOUR,
  event: { id: "e", name: "Made Up Cup", stage: "Final" },
  teams: [
    { id: "a", name: "T1", code: "T1", score: 2 },
    { id: "b", name: "Made Up Dragons", code: "MUD", score: 1 },
  ],
  bestOf: 5,
  streams: [],
  sourceUrl: "",
};
const root = () => document.getElementById("root")!;
const text = () => root().textContent ?? "";
const find = <T extends HTMLElement>(selector: string) => root().querySelector<T>(selector)!;
const all = (selector: string) => [...root().querySelectorAll<HTMLElement>(selector)];
const draw = (element: React.ReactNode) =>
  renderElement(
    <AuthProvider>
      <TogetherProvider>
        <ViewProvider>{element}</ViewProvider>
      </TogetherProvider>
    </AuthProvider>,
  );
const noEsports = { games: [], matchOf: () => undefined, followed: () => false, loading: false, unavailable: false };
const opened: string[] = [];
const night = (games: SportsGame[], extra = {}) => (
  <MatchNight
    games={games}
    esports={noEsports}
    leagues={["NBA"]}
    group="all"
    teams={[]}
    asks={false}
    active
    now={NOW}
    onOpen={(item) => opened.push(item.id)}
    onSchedule={() => opened.push("schedule")}
    onCustomize={() => opened.push("choose")}
    multiviewRef={nothing}
    pickerRef={nothing}
    {...extra}
  />
);
Object.defineProperty(window.HTMLElement.prototype, "clientWidth", { get: () => 1200 });
Object.assign(globalThis, { ResizeObserver: class { observe() {} disconnect() {} } });

test("the live game fills the panel: both sides, the score and the way in", async () => {
  const view = await draw(night([game("1", "in", -1), game("2", "in", -1), game("3", "pre", 2)]));
  const stage = find(".mn-stage");
  assert.match(stage.textContent!, /Live[^]*Made Up Herons1[^]*Made Up Foxes1[^]*87[^]*91[^]*3rd 4:12[^]*Where to watch/);
  assert.equal(all(".mn-tile").length, 1);
  assert.match(find(".mn-tile").textContent!, /Her[^]*87[^]*Fox[^]*91/);
  assert.match(find(".mn-bars").textContent!, /Herons3[^]*Foxes3/);
  assert.doesNotMatch(find(".mn-bars").textContent!, /Herons1/);
  await act(() => find(".mn-cover").click());
  assert.equal(opened.pop(), "1");
  await view.unmount();
});

test("hidden scores: no number, no order, no seam that leans", async () => {
  const games = [game("1", "in", -1, { away: side("Herons1", "3"), home: side("Foxes1", "0") }), race()];
  let view = await draw(night(games));
  assert.notEqual(find(".mn-stage").style.getPropertyValue("--m"), "50%");
  await view.unmount();
  view = await draw(night(games.map(coverScore)));
  assert.equal(find(".mn-stage").style.getPropertyValue("--m"), "50%");
  assert.deepEqual(all(".mn-big b").map((b) => b.textContent), ["•", "•"]);
  assert.doesNotMatch(root().innerHTML, /Quick|Fast|Swift|Rapid/);
  await view.unmount();
  view = await draw(night([coverScore(race())]));
  assert.match(find(".mn-stage").textContent!, /Made Up Grand Prix[^]*34/);
  assert.match(text(), /Order hidden/);
  assert.doesNotMatch(root().innerHTML, /Quick|Fast|Swift|Rapid/);
  await view.unmount();
});

test("hidden scores cover the maps of an esports series too", async () => {
  const { esportsSportsGame } = await import("../src/lib/sports/esports-sports-game.ts");
  const live = esportsSportsGame(esportsMatch as never);
  const esports = { ...noEsports, games: [live], matchOf: (item: SportsGame) => (item.id === "m" ? esportsMatch : undefined) };
  let view = await draw(night([], { esports, leagues: ["LCK"] }));
  assert.equal(all(".mn-stage [data-won]").length, 3);
  assert.deepEqual(all(".mn-big b").map((b) => b.textContent), ["2", "1"]);
  await view.unmount();
  localStorage.setItem("harbor.settings.v1", JSON.stringify({ sportsHideScores: true }));
  const hid = { ...esports, games: [coverScore(live)], matchOf: () => esportsMatch };
  view = await draw(night([], { esports: hid, leagues: ["LCK"] }));
  assert.equal(all(".mn-stage [data-won]").length, 0);
  assert.deepEqual(all(".mn-big b").map((b) => b.textContent), ["•", "•"]);
  await view.unmount();
});

test("a match that is over is not live, whatever its source still says", async () => {
  const { esportsSportsGame } = await import("../src/lib/sports/esports-sports-game.ts");
  const draws = async (match: typeof esportsMatch, cover = false) => {
    const item = esportsSportsGame(match as never);
    const esports = { ...noEsports, games: [cover ? coverScore(item) : item], matchOf: (g: SportsGame) => (g.id === "m" ? match : undefined) };
    return draw(night([game("1", "in", -1), game("2", "in", -1, { detail: "Final" })], { esports, leagues: ["NBA", "LCK"] }));
  };
  // 2:1 of five is still on; "Final" is then the round, and beside "Live" it must not read as the end.
  let view = await draws(esportsMatch);
  assert.equal(all(".mn-tile").length, 1);
  assert.match(find(".mn-tile").textContent!, /Live[^]*Best of 5/);
  assert.doesNotMatch(find(".mn-tiles").textContent!, /Final|Herons2/);
  await view.unmount();
  const won = { ...esportsMatch, teams: [{ ...esportsMatch.teams[0], score: 3 }, esportsMatch.teams[1]] };
  for (const cover of [false, true]) {
    view = await draws(won, cover);
    assert.equal(all(".mn-tile .mn-live").length, 0);
    assert.doesNotMatch(text(), /Also on now/);
    await view.unmount();
  }
  const { settled } = await import("../src/lib/sports/match-night.ts");
  const state = (detail: string) => settled(game("1", "in", -1, { detail })).state;
  assert.deepEqual(["Final/OT", "Final/2OT", "FT", "Full Time"].map(state), ["post", "post", "post", "post"]);
  assert.deepEqual(["Final Set", "Final Round", "3rd 4:12", "HT", ""].map(state), ["in", "in", "in", "in", "in"]);
  // Kills are no maps, so a Dota score never ends a match.
  view = await draws({ ...won, game: "dota2" });
  assert.equal(all(".mn-tile .mn-live").length, 1);
  await view.unmount();
});

test("a race shows its first three as fields and the rest in one line", async () => {
  const view = await draw(night([race()], { leagues: ["F1"] }));
  assert.deepEqual(all(".mn-strips strong").map((item) => item.textContent), ["Quick", "Fast", "Swift"]);
  assert.match(find(".mn-order").textContent!, /4Di Rapid/);
  assert.match(find(".mn-foot").textContent!, /Made Up Grand Prix · Lap 34/);
  await view.unmount();
});

test("nothing live: the next game takes the panel and counts down without seconds", async () => {
  let view = await draw(night([game("1", "pre", 1.8)]));
  assert.match(find(".mn-stage").textContent!, /Next up/);
  assert.match(find(".mn-left").textContent!, /^1hr48min$/);
  // One piece on one ground: the slant never parts a number from its unit.
  assert.ok(find(".mn-left").matches(".mn-plate"));
  assert.equal(all(".mn-stage .mn-big").length, 0);
  assert.doesNotMatch(find(".mn-stage").textContent!, /87|91/);
  await view.unmount();
  view = await draw(night([game("1", "pre", 72)]));
  assert.match(find(".mn-left").textContent!, /^3days$/);
  await view.unmount();
});

test("nothing today: the page opens on the next day that has something", async () => {
  const view = await draw(night([game("1", "pre", 30), game("2", "pre", 75)]));
  assert.equal(all('.mn-week-days [aria-pressed="true"]').length, 1);
  assert.ok(all(".mn-bar").length > 0);
  assert.doesNotMatch(text(), /No games|Nothing else/);
  const today = all(".mn-week-days button")[0];
  assert.equal(today.getAttribute("aria-pressed"), "false");
  await act(() => today.click());
  assert.match(text(), /Nothing else starts today/);
  await view.unmount();
});

test("nothing for a week: the next weeks stand there instead", async () => {
  const far = calendarEvents("speed")
    .map((event) => calendarGame(event, "2027-01-04"))
    .filter((item) => item.startMs > NOW + 8 * 24 * HOUR);
  const view = await draw(night(far, { leagues: [] }));
  assert.ok(find(".sn-weeks .sn-bar"));
  await view.unmount();
});

test("a hundred games: a short list, the leagues closed, and nothing lost", async () => {
  const many = Array.from({ length: 101 }, (_, i) => game(`n${i}`, "pre", 1 + i / 40, { league: i % 2 ? "NBA" : "NHL" }));
  const view = await draw(night(many.filter((item) => item.startMs < new Date(2027, 0, 4, 24).getTime())));
  const total = many.length - 1;
  assert.ok(all(".mn-bar").length <= 12);
  const folds = all(".mn-fold > button");
  assert.equal(folds.length, 2);
  for (const fold of folds) await act(() => fold.click());
  assert.equal(all(".mn-bar").length, total);
  await view.unmount();
});

test("everything live: four boards, the rest one press away", async () => {
  const view = await draw(night(Array.from({ length: 30 }, (_, i) => game(`n${i}`, "in", -1))));
  assert.equal(all(".mn-tile").length, 4);
  await act(() => find(".mn-tiles header button").click());
  assert.equal(all(".mn-tile").length, 29);
  await view.unmount();
});

test("a finished result waits to be asked for and its bar only says it is over", async () => {
  const view = await draw(night([game("2", "post", -4, { detail: "Final/OT" }), game("3", "pre", 3)]));
  assert.doesNotMatch(root().innerHTML, /87|91|OT/);
  assert.match(find(".mn-days").textContent!, /Finished/);
  await act(() => all("button").find((b) => b.textContent === "Show result")!.click());
  assert.match(text(), /87 – 91/);
  await view.unmount();
});

test("a fight names both fighters and gives the round, never a score", async () => {
  const bout = game("f", "in", -1, {
    league: "UFC",
    detail: "R2 3:14",
    away: side("Ash", "9", { name: "Ada Ash" }),
    home: side("Birch", "0", { name: "Bea Birch" }),
    context: { id: "card", name: "Fight Night", round: "", draw: "", major: false },
  });
  const view = await draw(night([bout], { leagues: ["UFC"] }));
  assert.match(find(".mn-stage").textContent!, /Ash[^]*Ada Ash[^]*Birch[^]*Bea Birch[^]*R2 3:14/);
  assert.equal(all(".mn-big").length, 0);
  await view.unmount();
});

test("saved games without colours, short names or codes still draw", async () => {
  const bare = { color: undefined, altColor: undefined, shortName: undefined, abbr: "" };
  const old = game("1", "in", -1, { savedAt: undefined });
  const view = await draw(
    night([{ ...old, away: { ...old.away, ...bare }, home: { ...old.home, ...bare } }, game("2", "in", -1, { savedAt: NOW - HOUR })]),
  );
  assert.match(find(".mn-stage").textContent!, /Made Up Herons1[^]*87/);
  await view.unmount();
});

test("nobody chose, or nobody is followed: one line asks", async () => {
  let view = await draw(night([game("1", "in", -1)], { asks: true }));
  assert.match(find(".mn-ask").textContent!, /What do you follow/);
  await view.unmount();
  view = await draw(night([game("1", "in", -1)]));
  assert.match(find(".mn-ask").textContent!, /Follow a team/);
  await act(() => find(".mn-ask button").click());
  assert.equal(opened.pop(), "choose");
  await view.unmount();
  view = await draw(night([game("1", "in", -1)], { teams: [{ leagueKey: "NBA", id: "x", name: "X", logo: "", group: "basketball" }] }));
  assert.equal(all(".mn-ask").length, 0);
  await view.unmount();
});

test("Multiview: the first four are ticked, others can be, and only the ticked ones open", async () => {
  const games = Array.from({ length: 6 }, (_, i) => ({
    game: game(`m${i}`, "in", -1),
    match: { channel: { id: `c${i}`, name: `Channel ${i}`, url: `u${i}` }, label: "" },
  }));
  const [button, panel] = [document.createElement("div"), document.createElement("div")];
  document.body.append(button, panel);
  const watched: string[][] = [];
  const view = await draw(
    <MultiviewPicker
      games={games as never}
      most={4}
      buttonTarget={button}
      panelTarget={panel}
      onWatch={(list) => watched.push(list.map((item) => item.game.id))}
    />,
  );
  await act(() => button.querySelector("button")!.click());
  const tiles = () => [...panel.querySelectorAll<HTMLButtonElement>("li > button")];
  assert.deepEqual(tiles().map((item) => item.getAttribute("aria-pressed")), ["true", "true", "true", "true", "false", "false"]);
  assert.ok(tiles()[4].disabled);
  await act(() => tiles()[0].click());
  await act(() => tiles()[5].click());
  await act(() => panel.querySelector<HTMLButtonElement>("section > button")!.click());
  assert.deepEqual(watched, [["m1", "m2", "m3", "m5"]]);
  await view.unmount();
});

test("Google TV keeps its page: one central switch", () => {
  const page = readFileSync(new URL("../src/views/sports.tsx", import.meta.url), "utf8");
  assert.match(page, /const night = !isAndroidTv\(\);/);
  // The tip under Personalize covered the panel; there the line in the page asks instead.
  assert.match(page, /<SportsPersonalizeHint active=\{active && !setup && !night\}/);
  assert.match(page, /night \? \(\s*<MatchNight[^]*?<SportsToday \{\.\.\.front\} \/>/);
});

test("motion only for those who did not ask for less", () => {
  const css = readFileSync(new URL("../src/views/sports/match-night/match-night.css", import.meta.url), "utf8");
  const outside = css.replace(/@media \(prefers-reduced-motion: no-preference\) \{[^]*?\n\}/, "");
  assert.doesNotMatch(outside, /animation:|transition:/);
});
