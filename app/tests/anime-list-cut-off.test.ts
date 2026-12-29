// BUG 478: an anime list that broke off on its way replaced the good one for a week.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import ts from "typescript";

const WEEKS_AGO = Date.now() - 30 * 24 * 60 * 60 * 1000;
const good = { tvdb: { "1": 10 }, imdb: {}, byTvdb: {}, byImdb: {}, t: WEEKS_AGO };
const entry = (n: number) => `<anime anidbid="${n}" tvdbid="${n}0" defaulttvdbseason="1" />`;

async function read(text: string) {
  const written: any[] = [];
  const mocks: Record<string, unknown> = {
    "@/lib/safe-fetch": { safeFetch: async () => ({ ok: true, text: async () => text }) },
    "@/lib/anime-identity-db": {
      animeDbReadProvider: async () => ({ value: good, expiresAt: Infinity, fetchedAt: WEEKS_AGO }),
      animeDbWriteProvider: async (row: any) => void written.push(row.value),
    },
    "./mapping-store": {
      mappingStore: () => ({ ready: Promise.resolve(), get: () => undefined, set() {} }),
    },
  };
  const code = ts.transpileModule(readFileSync("src/lib/providers/anime-mapping.ts", "utf8"), {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS },
  }).outputText;
  const exports: Record<string, any> = {};
  new Function("require", "exports", code)((name: string) => mocks[name] ?? {}, exports);
  return { list: (await exports.loadAnidbMaps()).tvdb, written };
}

test("a cut off or empty anime list leaves the good one", async () => {
  for (const text of ["", `<anime-list>${entry(2)}${entry(3)}`]) {
    const { list, written } = await read(text);
    assert.deepEqual(list, good.tvdb);
    assert.deepEqual(written, []);
  }
  const whole = await read(`<anime-list>${entry(2)}${entry(3)}</anime-list>\n`);
  assert.deepEqual(whole.list, { "2": 20, "3": 30 });
  assert.equal(whole.written.length, 1);
});
