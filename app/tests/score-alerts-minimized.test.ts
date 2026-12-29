import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test, { type TestContext } from "node:test";
import ts from "typescript";
import * as scoreAlerts from "../src/lib/sports/score-alerts";
import { gameKey } from "../src/lib/sports/hub-cache";

const MINUTE = 60_000;
const NOW = Date.parse("2026-02-01T18:00:00Z");

/** The browser's locks, shared by its tabs. */
function browserLocks() {
  let last = Promise.resolve();
  return {
    request(_: string, { signal }: { signal: AbortSignal }, run: () => Promise<void>) {
      const turn = last.then(() => {
        if (signal.aborted) throw signal.reason;
        return run();
      });
      last = turn.catch(() => {});
      return turn;
    },
  };
}

/** The real score loop around a made-up match, with a window that can be minimized. */
function harness(context: TestContext, onTv = false, locks?: ReturnType<typeof browserLocks>) {
  if (Date.now() !== NOW) context.mock.timers.enable({ apis: ["setInterval", "Date"], now: NOW });
  const team = { id: "1", leagueKey: "eng.1", name: "Harbor FC" };
  const game = {
    id: "match-1",
    league: "EPL",
    state: "in",
    startMs: NOW - 20 * MINUTE,
    detail: "20'",
    home: { name: "Harbor FC", score: "0", logo: "" },
    away: { name: "Quay United", score: "0", logo: "" },
  };
  const page = { visibilityState: "visible" };
  const told: string[] = [];
  const asked: number[] = [];
  const hub = {
    HUB_LEAGUES: [{ key: "eng.1", group: "soccer" }],
    dayStamp: () => "20260201",
    hubLeague: () => ({ key: "eng.1", group: "soccer" }),
    gameBoard: () => "eng.1@20260201@live",
    fetchHubSlice: async (key: string) => {
      if (key.endsWith("@live")) asked.push(Math.round((Date.now() - NOW) / MINUTE));
      return [structuredClone(game)];
    },
  };
  let stop: (() => void) | undefined;
  const modules: Record<string, unknown> = {
    react: { useEffect: (run: () => () => void) => void (stop = run()) },
    "@/lib/i18n": { t: (text: string) => text },
    "@/lib/platform": { isAndroidTv: () => onTv },
    "@/lib/settings": {
      useSettings: () => ({ settings: { sportsScoreAlerts: true, sportsLeagues: ["eng.1"] } }),
    },
    "@/lib/sports/favourites": {
      involvesTeam: () => true,
      readFavourites: () => ({ teams: [team] }),
    },
    "@/lib/sports/esports-followed-teams": { readFollowedEsportsTeams: () => [] },
    "@/lib/sports/hide-scores": { scoresAreHidden: () => false },
    "@/lib/sports/alert-sink": {
      sendSportsAlert: async (alert: { title: string }) => void told.push(alert.title),
    },
    "@/lib/sports/score-alerts": scoreAlerts,
    "@/lib/sports/reminders": {
      reminderId: () => "",
      readSportsReminders: () => [],
      remindedGame: () => undefined,
    },
    "@/lib/sports/hub-cache": { gameKey },
    "@/lib/sports/hub-data": hub,
    "@/lib/sports/esports-feeds": {},
    "@/lib/sports/esports-sports-game": {},
  };
  const { outputText } = ts.transpileModule(
    readFileSync(new URL("../src/components/sports-alert-loops.ts", import.meta.url), "utf8"),
    { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } },
  );
  const module = { exports: {} as { useScoreAlerts(allowed: boolean): void } };
  new Function("require", "module", "exports", "document", "navigator", outputText)(
    (name: string) => modules[name] ?? {},
    module,
    module.exports,
    page,
    { locks },
  );
  const settle = async () => {
    for (let i = 0; i < 40; i += 1) await Promise.resolve();
    await new Promise((resolve) => setImmediate(resolve));
  };
  return {
    game,
    page,
    told,
    asked,
    start: async () => {
      module.exports.useScoreAlerts(true);
      await settle();
    },
    minutes: async (count: number) => {
      for (let i = 0; i < count; i += 1) {
        context.mock.timers.tick(MINUTE);
        await settle();
      }
    },
    stop: () => stop?.(),
  };
}

test("a goal is told while the window is minimized", async (context) => {
  const app = harness(context);
  await app.start();
  await app.minutes(1);
  assert.deepEqual(app.asked, [0, 1]);

  app.page.visibilityState = "hidden";
  app.game.home.score = "1";
  await app.minutes(2);
  assert.deepEqual(app.told, ["Quay United 0 · Harbor FC 1"]);
  await app.minutes(4);
  assert.deepEqual(app.asked, [0, 1, 3, 5, 7], "every second minute while minimized");

  app.page.visibilityState = "visible";
  await app.minutes(2);
  assert.deepEqual(app.asked.slice(-2), [8, 9]);
  assert.equal(app.told.length, 1, "told once");
  app.stop();
});

test("a TV that shows another app does not ask", async (context) => {
  const app = harness(context, true);
  await app.start();
  app.page.visibilityState = "hidden";
  await app.minutes(5);
  assert.deepEqual(app.asked, [0]);
  app.stop();
});

test("with Pier in two tabs a goal is told once, and the second goes on when the first closes", async (context) => {
  const locks = browserLocks();
  const [first, second] = [harness(context, false, locks), harness(context, false, locks)];
  await first.start();
  await second.start();
  await first.minutes(1);
  first.game.home.score = second.game.home.score = "1";
  await first.minutes(1);
  assert.deepEqual([...first.told, ...second.told], ["Quay United 0 · Harbor FC 1"]);
  assert.deepEqual(second.asked, [], "the second tab doesn't ask for scores either");

  first.stop();
  await second.minutes(1);
  assert.deepEqual(second.told, [], "the goal of before isn't told again");
  second.game.home.score = "2";
  await second.minutes(1);
  assert.deepEqual(second.told, ["Quay United 0 · Harbor FC 2"]);
  second.stop();
});

test("opening Pier during a game tells no goals of long ago", async (context) => {
  const app = harness(context);
  app.game.home.score = "2";
  await app.start();
  await app.minutes(2);
  assert.deepEqual(app.told, []);
  app.stop();
});
