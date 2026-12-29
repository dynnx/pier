import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import ts from "typescript";
import { airedOnly } from "../src/lib/aired.ts";
import { outAt } from "../src/lib/dates.ts";
import { isLastAiredEpisode } from "../src/lib/player/last-aired-episode.ts";

/** One function of a module too big to load here, as written there. */
function part(path: string, name: string): any {
  const text = readFileSync(new URL(`../src/${path}`, import.meta.url), "utf8");
  const file = ts.createSourceFile(path, text, ts.ScriptTarget.Latest, true);
  const found = file.statements.find((s) => ts.isFunctionDeclaration(s) && s.name?.text === name);
  assert.ok(found, name);
  const code = ts.transpileModule(`(${found.getText(file).replace(/^export /, "")})`, {
    compilerOptions: { target: ts.ScriptTarget.ES2022 },
  }).outputText;
  return new Function("outAt", `return ${code}`)(outAt);
}
const isNextAired = part("lib/cw-resurface.ts", "isNextAired");
const nextUnairedDate = part("lib/auto-download/episodes.ts", "nextUnairedDate");
const releasedSubscriptionEpisodes = part(
  "hooks/use-queue-automation.ts",
  "releasedSubscriptionEpisodes",
);

const episodes = [
  { season: 1, episode: 1, airDate: "2026-12-15" },
  { season: 1, episode: 2, airDate: "2026-12-22" },
] as any[];
const videos = episodes.map((one) => ({ ...one, released: one.airDate }));
const WEEK_AGO = Date.parse("2026-12-16T12:00:00Z");

/** What each part of the app takes for out: the episode list, Continue Watching, automatic downloads. */
function out(): Record<string, boolean> {
  return {
    list: airedOnly(episodes, (one) => one.airDate).length === 2,
    player: isLastAiredEpisode(episodes, episodes[1]),
    "continue watching": isNextAired(false, episodes[1].airDate),
    anime: isNextAired(true, episodes[1].airDate),
    downloads: nextUnairedDate({ videos } as never) === null,
    queue: releasedSubscriptionEpisodes(episodes, WEEK_AGO, Date.now()).length === 1,
  };
}

test("an episode of the 22nd is out when it is the 22nd here", (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: 0 });
  const home = process.env.TZ;
  const wrong: string[] = [];
  try {
    for (const [zone, midnight] of [
      ["America/Chicago", "2026-12-22T06:00:00Z"],
      ["Europe/Berlin", "2026-12-21T23:00:00Z"],
      ["Asia/Tokyo", "2026-12-21T15:00:00Z"],
    ]) {
      process.env.TZ = zone;
      for (const minutes of [-1, 1]) {
        t.mock.timers.setTime(Date.parse(midnight) + minutes * 60_000);
        for (const [place, is] of Object.entries(out()))
          if (is !== minutes > 0) wrong.push(`${place}, ${zone}: ${is ? "too early" : "too late"}`);
      }
    }
  } finally {
    process.env.TZ = home;
  }
  assert.deepEqual(wrong, []);
});
