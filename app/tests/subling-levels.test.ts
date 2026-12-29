import "./_localstorage-stub.ts";
import "./_indexeddb-stub.ts";
import assert from "node:assert/strict";
import test from "node:test";
import { useWorkerHere } from "./helpers/words-worker.ts";

useWorkerHere();
let statuses: Record<string, number> = {};
let settings: Record<string, unknown> = {};
let found: object[] = [];
let texts: Record<string, string | Error> = {};
const read: string[] = [];
const subling = {
  words: async () => ({ statuses, times: {} }),
  settings: async () => settings,
  ask: async ({ type }: { type: string }) =>
    type === "words.top" ? { words: ["le", "de"] } : { pairs: "chats\tchat\nmangé\tmanger" },
} as never;
const search = {
  find: async () => ({ usable: found, hints: undefined }),
  read: async ({ url }: { url: string }) => {
    read.push(url);
    const text = texts[url];
    if (text instanceof Error) throw text;
    return { format: "srt", text };
  },
} as never;
const { askWords } = await import("../src/lib/subling/words-worker.ts");
const { countsOf, forgetMet, keepCount, swapMet } = await import("../src/lib/subling/met.ts");
const { owner } = await import("../src/lib/subling/met-now.ts");
const { aboutPercent, checkTitle, levelMap, levelWord } =
  await import("../src/lib/subling/levels.ts");

type Count = { total: number; names: number; words: [string, number][] };
const count = (lang: string, ...lines: string[]) =>
  askWords<Count>({ op: "count", lang, texts: lines });
const film = (id: string) => ({
  kind: "video" as const,
  title: { id, type: "movie" as const, name: id },
});
const srt = (line: string, times: number) =>
  Array.from(
    { length: times },
    (_, i) => `${i + 1}\n00:00:0${i % 9},000 --> 00:00:09,000\n${line}\n`,
  ).join("\n");

test("words are counted once per showing and names are left out", async () => {
  const { words, names } = await count(
    "fr",
    "Bonjour Marcel.",
    "Je connais Marcel, bonjour.",
    "Paris est belle. Belle nuit",
    "NON !",
  );
  const of = Object.fromEntries(words);
  assert.equal(of.bonjour, 2);
  assert.equal(of.belle, 2);
  assert.equal(of.marcel, undefined);
  assert.equal(of.non, 1);
  assert.equal(names, 2);
  // Only ever at the start of a sentence: it could be any word, so it counts.
  assert.equal(of.paris, 1);
});

test("shouted subtitles, German nouns and the English I are not names", async () => {
  assert.equal((await count("fr", "JE CONNAIS MARCEL")).names, 0);
  assert.equal((await count("de", "Ich sehe das Haus")).names, 0);
  const en = await count("en", "Today I think I'm late, John");
  assert.equal(en.names, 1);
  assert.ok(en.words.some(([word]) => word === "i"));
  assert.ok((await count("ja", "猫が好きです")).total > 1);
});

test("the level goes by marked words, their other forms and the common words chosen", async () => {
  const at = { last: 5, total: 10 };
  await keepCount(owner(), "fr", film("a"), {
    ...at,
    words: [
      ["chat", 4],
      ["chats", 2],
      ["le", 2],
      ["nuit", 1],
      ["rare", 1],
    ],
  });
  statuses = { chat: 2, nuit: 1 };
  settings = { wordFamilies: false };
  let [level] = (await levelMap("fr", undefined, subling)).levels;
  assert.deepEqual([level.known, level.learning, level.episodes], [0.4, 0.1, 1]);
  settings = { knownLevel: { fr: 1 } };
  const map = await levelMap("fr", undefined, subling);
  [level] = map.levels;
  assert.equal(level.known, 0.8);
  assert.equal(map.marked, 3);
  assert.deepEqual((await levelMap("fr", ["other"], subling)).levels, []);
});

test("episodes of a show add up by their words, not by their number", async () => {
  statuses = { oui: 2 };
  settings = { wordFamilies: false };
  const show = (episode: number) => ({
    kind: "video" as const,
    title: { id: "s", type: "series" as const, name: "S" },
    episode: { season: 1, episode },
  });
  await keepCount(owner(), "it", show(1), { last: 1, total: 300, words: [["oui", 300]] });
  await keepCount(owner(), "it", show(2), { last: 2, total: 100, words: [["no", 100]] });
  const [level] = (await levelMap("it", undefined, subling)).levels;
  assert.deepEqual([level.known, level.episodes, level.last], [0.75, 2, 2]);
});

test("a file with only the signs does not replace a whole one", async () => {
  const words: [string, number][] = [["a", 1000]];
  await keepCount("x", "fr", film("f"), { last: 1, total: 1000, words });
  await keepCount("x", "fr", film("f"), { last: 2, total: 100, words: [["b", 100]] });
  const [row] = await countsOf("x", "fr");
  assert.deepEqual([row.total, row.last, row.words], [1000, 2, words]);
});

test("counts go with their profile", async () => {
  await keepCount("p1", "fr", film("f"), { last: 1, total: 1, words: [["un", 1]] });
  await keepCount("p2", "fr", film("g"), { last: 1, total: 1, words: [["deux", 1]] });
  await swapMet("p1", "p2");
  assert.equal((await countsOf("p1", "fr"))[0].place.title.id, "g");
  await forgetMet("p1");
  assert.equal((await countsOf("p1", "fr")).length, 0);
  assert.equal((await countsOf("p2", "fr")).length, 1);
});

test("a title of an 18+ add-on is not looked up", async () => {
  const meta = {
    id: "tt18",
    type: "movie" as const,
    name: "Film",
    addonOrigin: { id: "org.porn", name: "Porn" },
  };
  let asked = false;
  const never = { ...search, find: async () => ((asked = true), { usable: [], hints: {} }) };
  await checkTitle(meta as never, "fr", {} as never, null, never as never);
  assert.equal(asked, false);
});

test("a check takes the next subtitle when one is broken or too short, three at most", async () => {
  const one = (url: string, more = {}) => ({
    id: url,
    url,
    lang: "French",
    source: "x",
    label: url,
    ...more,
  });
  const meta = { id: "tt9", type: "movie" as const, name: "Neuf" };
  found = [
    one("forced", { forced: true }),
    one("mt", { machineTranslated: true }),
    one("en", { lang: "English" }),
    one("bad"),
    one("short"),
    one("good"),
  ];
  texts = {
    bad: new Error("gone"),
    short: srt("oui", 3),
    good: srt("un chat noir dans la nuit", 60),
  };
  assert.equal(await checkTitle(meta, "fr", {} as never, null, search), "done");
  assert.ok(!read.some((url) => ["forced", "mt", "en"].includes(url)), read.join());
  assert.equal((await countsOf(owner(), "fr")).find((r) => r.place.title.id === "tt9")?.total, 360);
  found = [];
  assert.equal(await checkTitle({ ...meta, id: "tt10" }, "fr", {} as never, null, search), "none");
  found = [one("bad")];
  assert.equal(
    await checkTitle({ ...meta, id: "tt11" }, "fr", {} as never, null, search),
    "failed",
  );
});

test("the number is said roughly, and never rounded up to everything", () => {
  assert.equal(aboutPercent(0.783), 80);
  assert.equal(aboutPercent(0.996), 99);
  assert.equal(aboutPercent(0.01), 0);
  assert.equal(levelWord(0.95), "Easy to follow");
  assert.equal(levelWord(0.7), "Challenging");
  assert.equal(levelWord(0.1), "Hard to follow");
});
