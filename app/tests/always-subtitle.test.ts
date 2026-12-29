// The search that runs by itself: every source, the first good one at once, never away mid-film.
import assert from "node:assert/strict";
import test from "node:test";
import "./_localstorage-stub.ts";
import { extraCtx, fetchSubtitlesIntoPlayer } from "../src/lib/subtitles/fetch-into-player.ts";
import type { SubFetchParams } from "../src/lib/subtitles/fetch-into-player.ts";
import type { PreparedSubtitle, SubtitlePreparationInput } from "../src/lib/subtitles/prepare.ts";
import type { SubResult } from "../src/lib/subtitles/types.ts";

const sub = (id: string, more: Partial<SubResult> = {}): SubResult => ({
  id,
  url: `https://subs.test/${id}.srt`,
  lang: "en",
  source: "opensubtitles",
  format: "srt",
  title: id,
  ...more,
});
const sure = { confidence: "high", score: 0.8 } as const;
const cues = [1, 5, 10, 15].map((start) => ({ start, end: start + 1, text: "line" }));
const prepared = (url: string, own = cues): PreparedSubtitle => ({
  originalUrl: url,
  playableUrl: `memory:${url}`,
  format: "srt",
  cues: own,
  text: "",
  encoding: "utf-8",
  encodingHealth: 1,
  encodingDiagnostics: [],
  archive: false,
  cleanup: () => {},
});
const rest = (ms = 5) => new Promise((done) => setTimeout(done, ms));
const until = async (done: () => boolean) => {
  for (let i = 0; i < 200 && !done(); i++) await rest(2);
};

function begin(
  given: Partial<SubFetchParams> = {},
  dependencies: { broken?: string[]; earlySettleMs?: number; probe?: any } = {},
) {
  const shown: string[] = [];
  const downloads: string[] = [];
  let answer!: (all: SubResult[]) => void;
  let partial!: (some: SubResult[]) => void;
  const asked = new Promise<SubResult[]>((done) => (answer = done));
  const run = fetchSubtitlesIntoPlayer(
    {
      bridge: {
        addSubtitle: async (url: string, _l: string, _t: string, select: boolean, meta: any) => {
          if (select) shown.push(meta?.originalUrl ?? url);
          return true;
        },
      } as never,
      src: {
        url: "https://media.test/film.mkv",
        meta: { id: "tt1", type: "movie", name: "Film" },
      } as never,
      settings: { subProvidersEnabled: {} } as never,
      addons: [],
      langs: ["en", "de"],
      searchImdbId: "tt1",
      candidateIds: ["tt1"],
      durationSec: 120,
      isActive: () => true,
      shouldAutoSelect: () => true,
      ...given,
    },
    {
      earlySettleMs: dependencies.earlySettleMs ?? 60_000,
      preflightProbe: dependencies.probe,
      search: async (_query, options) => {
        partial = (some) => options.onPartial?.(some, 1);
        return await asked;
      },
      prepare: async (input: SubtitlePreparationInput) => {
        downloads.push(input.url);
        if (dependencies.broken?.some((id) => input.url.includes(id))) throw new Error("gone");
        return prepared(input.url);
      },
    },
  );
  return { shown, downloads, run, answer, partial: (some: SubResult[]) => partial(some) };
}

test("a good one is on screen before the slow sources answered", async () => {
  const good = sub("good", { providerMatch: sure });
  const search = begin();
  search.partial([good]);
  await until(() => search.shown.length > 0);
  assert.deepEqual(search.shown, [good.url]);
  search.answer([good]);
  const result = await search.run;
  assert.equal(result.selected?.url, good.url);
  assert.deepEqual(search.shown, [good.url]);
});

test("one that no source is sure of waits a moment for a better one", async () => {
  const vague = sub("vague");
  const search = begin({}, { earlySettleMs: 40 });
  search.partial([vague]);
  await rest(10);
  assert.deepEqual(search.shown, []);
  await until(() => search.shown.length > 0);
  assert.deepEqual(search.shown, [vague.url]);
  search.answer([vague]);
  await search.run;
});

test("a second-choice language is only taken when every source was heard", async () => {
  const german = sub("german", { lang: "de", providerMatch: sure });
  const search = begin({}, { earlySettleMs: 1 });
  search.partial([german]);
  await rest(30);
  assert.deepEqual(search.shown, []);
  search.answer([german]);
  await search.run;
  assert.deepEqual(search.shown, [german.url]);
});

test("a clearly better one takes over only while no line was on screen", async () => {
  const good = sub("good", { providerMatch: sure });
  const exact = sub("exact", { hash: "moviehash" });
  for (const lineShown of [false, true]) {
    let first = true;
    const search = begin({ shouldAutoSelect: () => first || !lineShown });
    search.partial([good]);
    await until(() => search.shown.length > 0);
    first = false;
    search.answer([good, exact]);
    await search.run;
    assert.deepEqual(search.shown, lineShown ? [good.url] : [good.url, exact.url]);
  }
});

test("one that is only a little better does not take over", async () => {
  const good = sub("good", { providerMatch: sure });
  const alike = sub("alike", { providerMatch: { confidence: "high", score: 0.95 } });
  const search = begin();
  search.partial([good]);
  await until(() => search.shown.length > 0);
  search.answer([good, alike]);
  await search.run;
  assert.deepEqual(search.shown, [good.url]);
});

test("what an earlier stage showed counts as the one on screen", async () => {
  const before = sub("before", { providerMatch: sure });
  const search = begin({ incumbent: () => before });
  search.answer([sub("same", { providerMatch: sure })]);
  const result = await search.run;
  assert.deepEqual(search.shown, []);
  assert.equal(result.selected, null);
});

test("when the best three are broken the next one is tried", async () => {
  const all = Array.from({ length: 6 }, (_, i) =>
    sub(`n${i}`, { providerMatch: { confidence: "exact", score: 1 - i / 10 } }),
  );
  const search = begin({}, { broken: ["n0", "n1", "n2"] });
  search.answer(all);
  await search.run;
  assert.deepEqual(search.shown, [all[3].url]);
  assert.equal(new Set(search.downloads).size, search.downloads.length, "asked twice");
});

test("also when that one is in the menu already", async () => {
  const all = Array.from({ length: 5 }, (_, i) =>
    sub(`n${i}`, { providerMatch: { confidence: "medium", score: 1 - i / 10 } }),
  );
  const search = begin({}, { broken: ["n0", "n1", "n2"] });
  search.partial(all);
  await rest();
  search.answer(all);
  await search.run;
  assert.deepEqual(search.shown, [all[3].url]);
});

test("a source with a daily limit gives one file, not one after the other", async () => {
  const all = Array.from({ length: 8 }, (_, i) => sub(`g${i}`, { source: "subdl" }));
  const search = begin({}, { broken: ["g"] });
  search.answer(all);
  await search.run;
  assert.ok(search.downloads.length <= 3, `${search.downloads.length} downloads`);
});

test("nothing is downloaded early when no subtitle may be shown", async () => {
  const good = sub("good", { providerMatch: sure });
  const search = begin({ shouldAutoSelect: () => false });
  search.partial([good]);
  await rest(20);
  assert.deepEqual(search.downloads, []);
  search.answer([good]);
  await search.run;
  assert.deepEqual(search.shown, []);
});

test("series are looked up at Gestdown without a key, SubDL and SubSource only with one", () => {
  const plain = extraCtx({ subProvidersEnabled: {} } as never, false, false);
  assert.equal(plain?.enabled?.gestdown, true);
  assert.equal(plain?.enabled?.subdl, false);
  assert.equal(plain?.enabled?.podnapisi, false);
  const noKey = extraCtx({ subProvidersEnabled: { subdl: true } } as never, false, false);
  assert.equal(noKey?.enabled?.subdl, false);
  const keyed = extraCtx(
    { subProvidersEnabled: { subdl: true }, subdlApiKey: "test" } as never,
    false,
    false,
  );
  assert.equal(keyed?.enabled?.subdl, true);
});

test("the same file from two sources is downloaded once and uses up one try", async () => {
  const all = Array.from({ length: 8 }, (_, i) => {
    const one = sub(`d${i}`, { providerMatch: { confidence: "exact", score: 1 - i / 20 } });
    return [one, { ...one, id: `again${i}`, source: "addon", title: "OpenSubtitles v3" } as SubResult];
  }).flat();
  const search = begin({}, { broken: ["d0", "d1", "d2", "d3", "d4"] });
  search.answer(all);
  await search.run;
  assert.equal(new Set(search.downloads).size, search.downloads.length);
  assert.deepEqual(search.shown, [all[10].url]);
});

test("early tries count for the daily limit too", async () => {
  const all = Array.from({ length: 8 }, (_, i) => sub(`g${i}`, { source: "subdl", providerMatch: sure }));
  const search = begin({}, { broken: ["g"] });
  search.partial(all);
  await rest(30);
  search.answer(all);
  await search.run;
  assert.ok(search.downloads.length <= 3, `${search.downloads.length} downloads`);
});

test("the first language wins over an exact file in the second", async () => {
  const english = sub("english");
  const german = sub("german", { lang: "de", hash: "moviehash" });
  const search = begin();
  search.answer([german, english]);
  await search.run;
  assert.deepEqual(search.shown, [english.url]);
});

test("ones that only fill the menu neither hold up nor break the one on screen", async () => {
  const shown: string[] = [];
  let release!: () => void;
  const slow = new Promise<void>((done) => (release = done));
  const all = Array.from({ length: 8 }, (_, i) => sub(`p${i}`));
  const search = begin({
    bridge: {
      addSubtitle: async (url: string, _l: string, _t: string, select: boolean) => {
        if (select) shown.push(url);
        else {
          await slow;
          throw new Error("gone");
        }
        return true;
      },
    } as never,
  });
  search.partial(all);
  await rest();
  search.answer(all);
  await until(() => shown.length > 0);
  assert.equal(shown.length, 1);
  release();
  await search.run;
});
