// @ts-expect-error Node test types are intentionally outside the browser-only tsconfig.
import assert from "node:assert/strict";
// @ts-expect-error Node test types are intentionally outside the browser-only tsconfig.
import test from "node:test";
import * as closeGame from "../src/lib/sports/close-game.ts";
import * as hubCache from "../src/lib/sports/hub-cache.ts";
import { flushPromises, hookHarness } from "./helpers/hook-harness.ts";

const START = 1_800_000_000_000;

/** Runs the alerts with a clock of its own; `board` answers for a league at a minute. */
function run(board: (key: string, minute: number) => object[]) {
  let now = START;
  let tick = () => {};
  const asked: [number, string][] = [];
  const shown: { body: string }[] = [];
  const team = {
    id: "1",
    leagueKey: "NFL",
    group: "football",
    name: "Falcons",
    abbr: "",
    logo: "",
  };
  let told = {};
  const none = new Proxy({}, { get: () => () => [] });
  const mocks: Record<string, unknown> = {
    "@/lib/platform": { isAndroidTv: () => false },
    "@/lib/i18n": { t: (text: string) => text },
    "@/lib/settings": {
      useSettings: () => ({ settings: { sportsCloseGameAlerts: true, sportsLeagues: ["NFL"] } }),
    },
    "@/lib/sports/favourites": {
      readFavourites: () => ({ teams: [team] }),
      involvesTeam: () => true,
    },
    "@/lib/sports/hide-scores": { scoresAreHidden: () => false },
    "@/lib/sports/alert-sink": {
      sendSportsAlert: async (alert: { body: string }) => shown.push(alert) > 0,
    },
    "@/lib/sports/hub-cache": hubCache,
    "@/lib/sports/hub-data": {
      HUB_LEAGUES: [{ key: "NFL", group: "football" }],
      dayStamp: () => "20270115",
      fetchHubSlice: async (slice: string) => {
        const key = slice.split("@")[0];
        const minute = (now - START) / 60_000;
        asked.push([minute, key]);
        return board(key, minute);
      },
    },
    "@/lib/sports/live-schedule": { liveDateRange: (day: string) => day },
    "@/lib/sports/close-game": {
      ...closeGame,
      readCloseGames: () => ({ ...told }),
      writeCloseGames: (next: object) => (told = next),
    },
  };
  for (const name of ["esports-followed-teams", "score-alerts", "reminders", "team-reminders"])
    mocks[`@/lib/sports/${name}`] = none;
  mocks["@/lib/sports/live-alerts"] = none;
  const hook = hookHarness("src/components/sports-alert-loops.ts", "useCloseGameAlerts", mocks, {
    Date: class extends Date {
      static now = () => now;
    },
    navigator: {},
    setInterval: (step: () => void) => ((tick = step), 1),
    clearInterval() {},
  });
  hook.render(true);
  return {
    asked,
    shown,
    async until(minute: number) {
      await flushPromises();
      await new Promise((done) => setTimeout(done, 0));
      while (now < START + minute * 60_000) {
        now += 60_000;
        tick();
        await new Promise((done) => setTimeout(done, 0));
        await flushPromises();
      }
      hook.unmount();
    },
  };
}

const close = {
  id: "77",
  league: "NFL",
  state: "in",
  detail: "1:00 - 4th",
  startMs: START - 3 * 3_600_000,
  away: { id: "1", name: "Falcons", score: "20" },
  home: { id: "2", name: "Browns", score: "21" },
};

test("a close finish is told although the first read of the boards failed", async () => {
  const app = run((_key, minute) => {
    if (minute === 0) throw new Error("no answer");
    // The game is over five minutes later.
    return [minute < 5 ? close : { ...close, state: "post" }];
  });
  await app.until(16);
  assert.deepEqual(
    app.shown.map((alert) => alert.body),
    ["Falcons 20 · Browns 21 · 1:00 - 4th"],
  );
});

test("servers that stay silent are asked less and less often", async () => {
  const app = run(() => {
    throw new Error("no answer");
  });
  await app.until(45);
  assert.deepEqual(
    app.asked.map(([minute]) => minute),
    [0, 1, 3, 7, 15, 30, 45],
  );
});
