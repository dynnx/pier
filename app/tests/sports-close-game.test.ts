import "./_localstorage-stub.ts";
// @ts-expect-error Node test types are intentionally outside the browser-only tsconfig.
import assert from "node:assert/strict";
// @ts-expect-error Node test types are intentionally outside the browser-only tsconfig.
import test from "node:test";
import type { SportsGame } from "../src/lib/sports/espn-types.ts";
import {
  closeGameBoards,
  closeGameLink,
  closeGamesToTell,
  closeGameText,
  isCloseGame,
  readCloseGames,
  writeCloseGames,
} from "../src/lib/sports/close-game.ts";
import { gameKey } from "../src/lib/sports/hub-cache.ts";
import { kindForDeepLink } from "../src/lib/notice-center/notice-store.ts";
import { parseHarborOpen } from "../src/lib/deep-link.ts";

const side = (id: string, name: string, score: string) => ({
  id,
  name,
  abbr: name,
  logo: "",
  score,
  winner: false,
});
const game = (league: string, detail: string, away: string, home: string, extra = {}) =>
  ({
    id: "77",
    league,
    state: "in",
    detail,
    startMs: Date.now() - 3_600_000,
    away: side("1", "Falcons", away),
    home: side("2", "Browns", home),
    ...extra,
  }) as SportsGame;

test("each sport has its own idea of late and close", () => {
  const cases: [string, string, string, string, string, boolean][] = [
    ["football", "NFL", "4:59 - 4th", "20", "27", true],
    ["football", "NFL", "4:59 - 4th", "17", "27", false],
    ["football", "NFL", "5:30 - 4th", "20", "20", false],
    ["football", "NFL", "2:00 - 3rd", "20", "20", false],
    ["football", "NFL", "7:00 - OT", "20", "20", true],
    ["football", "NFL", "End of 4th", "20", "20", true],
    ["football", "NFL", "End of 4th", "20", "23", false],
    ["football", "NFL", "Halftime", "20", "20", false],
    ["basketball", "NBA", "2:40 - 4th", "101", "106", true],
    ["basketball", "NBA", "42.1 - 4th", "101", "104", true],
    ["basketball", "NBA", "42.1 - 4th", "101", "107", false],
    ["basketball", "NBA", "2:40 - 2nd", "50", "50", false],
    ["basketball", "NCAAB", "2:40 - 2nd", "70", "71", true],
    ["hockey", "NHL", "4:10 - 3rd", "2", "3", true],
    ["hockey", "NHL", "4:10 - 3rd", "1", "3", false],
    ["hockey", "NHL", "Shootout", "3", "3", true],
    ["soccer", "EPL", "81'", "1", "1", true],
    ["soccer", "EPL", "90'+4'", "2", "1", true],
    ["soccer", "EPL", "45'+2'", "1", "1", false],
    ["soccer", "EPL", "88'", "3", "1", false],
    ["soccer", "EPL", "HT", "0", "0", false],
    ["baseball", "MLB", "Bot 9th", "4", "5", true],
    ["baseball", "MLB", "Top 3rd", "4", "4", false],
    ["baseball", "MLB", "Top 8th", "1", "5", false],
    ["golf", "PGA", "Round 4", "1", "1", false],
  ];
  for (const [group, league, detail, away, home, want] of cases)
    assert.equal(
      isCloseGame(game(league, detail, away, home), group),
      want,
      `${league} ${detail} ${away}-${home}`,
    );
});

test("a game that is over, saved from before or without a score is never close", () => {
  assert.equal(
    isCloseGame(game("NFL", "0:10 - 4th", "20", "20", { state: "post" }), "football"),
    false,
  );
  assert.equal(
    isCloseGame(game("NFL", "0:10 - 4th", "20", "20", { savedAt: 1 }), "football"),
    false,
  );
  assert.equal(isCloseGame(game("NFL", "0:10 - 4th", "", ""), "football"), false);
});

test("a followed team's close game is told once", () => {
  const close = game("NFL", "1:00 - 4th", "20", "21");
  const team = {
    id: "1",
    leagueKey: "NFL",
    group: "football",
    name: "Falcons",
    abbr: "",
    logo: "",
  };
  assert.deepEqual(closeGamesToTell([close, close], [team], {}), [close]);
  assert.deepEqual(closeGamesToTell([close], [{ ...team, id: "9", name: "Bears" }], {}), []);
  writeCloseGames({ [gameKey(close)]: { game: close, at: Date.now() } });
  const told = readCloseGames();
  assert.deepEqual(closeGamesToTell([close], [team], told), []);
  // The link in the notification finds the same game again.
  const link = parseHarborOpen(closeGameLink(close));
  assert.equal(link?.type, "sports");
  assert.equal(told[link!.id].game.id, "77");
  assert.equal(kindForDeepLink(closeGameLink(close)), "alert");
  // Two days later it is forgotten.
  assert.deepEqual(readCloseGames(Date.now() + 3 * 86_400_000), {});
});

test("hidden scores stay hidden, the tie included", () => {
  const say = (text: string) => text;
  const tied = game("NFL", "1:00 - 4th", "20", "20");
  const open = closeGameText(tied, false, say);
  assert.equal(open.title, "Tied late");
  assert.match(open.body, /20/);
  const hidden = closeGameText(tied, true, say);
  assert.deepEqual(hidden, {
    title: "Close game",
    body: "Falcons · Browns",
    parts: [{ name: "Falcons" }, { name: "Browns" }],
  });
  assert.deepEqual(closeGameText(game("NFL", "1:00 - 4th", "20", "21"), true, say), hidden);
});

test("on a television the close game shows as a banner, and counts as told only when it was shown", async () => {
  localStorage.clear();
  const { tellCloseGames } = await import("../src/components/sports-alert-loops.ts");
  const { setSportsBanner } = await import("../src/lib/sports/alert-sink.ts");
  const close = game("EPL", "81'", "1", "1");
  await tellCloseGames([close], readCloseGames());
  assert.deepEqual(readCloseGames(), {}, "nobody saw it: no banner and no permission");
  const shown: object[] = [];
  setSportsBanner((alert) => shown.push(alert));
  try {
    await tellCloseGames([close], readCloseGames());
  } finally {
    setSportsBanner(null);
  }
  assert.equal(shown.length, 1);
  assert.deepEqual(Object.keys(readCloseGames()), [gameKey(close)]);
});

test("a board that did not answer is read again soon, and less and less often", () => {
  const plan = closeGameBoards();
  const start = 1_800_000_000_000;
  const asked: number[] = [];
  for (let minute = 0; minute <= 45; minute++) {
    const now = start + minute * 60_000;
    const due = plan.due(now);
    if (!due.length) continue;
    asked.push(minute);
    plan.read(now, due === "all", [["NFL", null]]);
  }
  assert.deepEqual(asked, [0, 1, 3, 7, 15, 30, 45]);

  // It answers again: a followed team is playing there, so from now on it is read every minute.
  const now = start + 60 * 60_000;
  assert.equal(plan.due(now), "all");
  plan.read(now, true, [
    ["NFL", [now - 1]],
    ["EPL", null],
  ]);
  assert.deepEqual(plan.due(now + 30_000), ["NFL"]);
  assert.deepEqual(plan.due(now + 60_000), ["NFL", "EPL"], "only the silent one is asked again");
  // One failure while playing doesn't make it forget the game.
  plan.read(now + 60_000, false, [
    ["NFL", null],
    ["EPL", []],
  ]);
  assert.deepEqual(plan.due(now + 90_000), ["NFL"]);
});

test("in a long line only the names give way, never the score or the minute", async () => {
  const { createElement } = await import("react");
  const { renderToStaticMarkup } = await import("react-dom/server");
  const { Parts } = await import("../src/views/big-picture/sports/bp-sports-alerts.tsx");
  const long = game("NFL", "2:31 - 4th", "21", "20");
  long.away.name = "Philadelphia Harbors";
  const told = closeGameText(long, false, (text) => text);
  assert.equal(told.body, "Philadelphia Harbors 21 · Browns 20 · 2:31 - 4th");
  const line = renderToStaticMarkup(createElement(Parts, { parts: told.parts }));
  assert.equal(line.replace(/<[^>]+>/g, ""), told.body, "the same words as before");
  const cut = [...line.matchAll(/<span[^>]*truncate[^>]*>([^<]*)/g)].map((one) => one[1]);
  assert.deepEqual(cut, ["Philadelphia Harbors"], "a short name stays whole too");
});

test("the news of a race with hidden scores goes by its event, not by who won", async () => {
  const { newsAlert } = await import("../src/components/sports-alert-loops.ts");
  const side = (name: string) => ({
    id: name,
    name,
    abbr: "",
    logo: "",
    score: "1",
    winner: false,
  });
  const race = {
    id: "r",
    league: "NASCAR",
    state: "post",
    detail: "Final",
    startMs: 1,
    home: side("Ann One"),
    away: side("Ben Two"),
    field: ["Ann One", "Ben Two", "Cat Three"].map(side),
    context: { id: "r", name: "Made Up 400", round: "", draw: "", venue: "", major: false },
  } as import("../src/lib/sports/espn-types.ts").SportsGame;
  const told = newsAlert({ kind: "end", game: race, changed: [] }, true);
  assert.equal(told.title, "Made Up 400");
  assert.doesNotMatch(JSON.stringify(told), /Ann|Ben|Cat/);
});
