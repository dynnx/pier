import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import ts from "typescript";
import * as dates from "../src/lib/dates.ts";

test("without internet at first, new episodes are still found afterwards", async () => {
  const day = 86_400_000;
  const ago = (days: number) => new Date(Date.now() - days * day).toISOString();
  let online = false;
  let asked = 0;
  const mocks: Record<string, unknown> = {
    react: {},
    "@/lib/dates": dates,
    "@/lib/manual-watched": { manualWatchedState: () => undefined },
    "@/lib/cinemeta": {
      meta: async () => {
        asked++;
        return online ? { videos: [{ season: 1, episode: 2, released: ago(2) }] } : null;
      },
    },
  };
  const module = { exports: {} as any };
  const output = ts.transpileModule(readFileSync("src/lib/new-episodes.ts", "utf8"), {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS },
  }).outputText;
  new Function("require", "module", "exports", output)(
    (name: string) => mocks[name],
    module,
    module.exports,
  );
  const { hasNewEpisode, newEpisodesFor } = module.exports;
  const show = {
    _id: "tt7000001",
    type: "series",
    name: "Made up",
    state: { lastWatched: ago(9) },
  };
  assert.deepEqual(await newEpisodesFor(show), []);
  assert.equal(await hasNewEpisode(show), 0);
  online = true;
  assert.equal((await newEpisodesFor(show)).length, 1);
  assert.equal(await hasNewEpisode(show), 1);
  // An answer is kept.
  await newEpisodesFor(show);
  await hasNewEpisode(show);
  assert.equal(asked, 4);
});
