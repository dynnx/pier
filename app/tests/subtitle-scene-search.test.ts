import assert from "node:assert/strict";
import test from "node:test";
import {
  buildSceneIndex,
  matchRanges,
  searchScenes,
  type SceneHit,
} from "../src/lib/subtitles/scene-search.ts";

const cues = (...lines: string[]) =>
  lines.map((text, i) => ({ start: i * 10, end: i * 10 + 3, text }));
const find = (lines: string[], query: string): SceneHit[] =>
  searchScenes(buildSceneIndex(cues(...lines)), query).hits;
const texts = (lines: string[], query: string) => find(lines, query).map((hit) => hit.text);

const HARBOUR = [
  "The ferry leaves at midnight.",
  "We were running along the beach.",
  "Nobody believes the lighthouse keeper.",
  "I don't know where he went.",
  "The children found a café by the sea.",
  "[door slams]",
];

test("a line is found by its words, whatever the case, accents and apostrophes", () => {
  assert.deepEqual(texts(HARBOUR, "FERRY midnight"), [HARBOUR[0]]);
  assert.deepEqual(texts(HARBOUR, "cafe"), [HARBOUR[4]]);
  assert.deepEqual(texts(HARBOUR, "dont know"), [HARBOUR[3]]);
  assert.deepEqual(texts(HARBOUR, "door slam"), [HARBOUR[5]]);
});

test("misspelled words and half-typed words still find the line", () => {
  assert.equal(texts(HARBOUR, "ligthouse keper")[0], HARBOUR[2]);
  assert.equal(texts(HARBOUR, "midnigt")[0], HARBOUR[0]);
  assert.equal(texts(HARBOUR, "light")[0], HARBOUR[2]);
});

test("other forms of a word find the line", () => {
  assert.equal(texts(HARBOUR, "run beaches")[0], HARBOUR[1]);
  assert.equal(texts(HARBOUR, "believed")[0], HARBOUR[2]);
  assert.equal(texts(HARBOUR, "where did he go")[0], HARBOUR[3]);
  assert.equal(texts(HARBOUR, "child finds")[0], HARBOUR[4]);
});

test("a word nobody says finds nothing, and short words are not guessed at", () => {
  assert.deepEqual(texts(HARBOUR, "helicopter"), []);
  assert.deepEqual(texts(["The cat sat.", "A car came."], "cab"), []);
  assert.deepEqual(texts(HARBOUR, "   "), []);
  assert.deepEqual(texts(HARBOUR, "?!"), []);
});

test("common words don't drown the rare one", () => {
  const lines = ["What is the matter?", "What is the time?", "Where is the compass?"];
  assert.equal(texts(lines, "what is the compass")[0], lines[2]);
});

test("a sentence cut over two lines is found as one, from where it starts", () => {
  const split = [
    { start: 5, end: 7, text: "Before." },
    { start: 60, end: 62, text: "If the storm comes back," },
    { start: 62.2, end: 64, text: "close every window in the tower." },
    { start: 300, end: 302, text: "A storm." },
  ];
  const { hits } = searchScenes(buildSceneIndex(split), "storm window tower");
  assert.equal(hits[0].start, 60);
  assert.equal(hits[0].text, "If the storm comes back,\nclose every window in the tower.");
  assert.equal(hits.filter((hit) => hit.start >= 60 && hit.start < 65).length, 1);
});

test("the exact words in order come before the same words spread about", () => {
  const lines = ["Home is where I go last.", "I go home."];
  assert.equal(texts(lines, "i go home")[0], lines[1]);
});

test("other scripts work: Russian, Arabic, Hindi, Greek and Turkish forms", () => {
  assert.equal(texts(["Мы стояли на берегу моря."], "море берег").length, 1);
  assert.equal(texts(["Ещё раз!"], "еще").length, 1);
  assert.equal(texts(["ذَهَبَ إلى المدرسة أمس"], "مدرسه ذهب").length, 1);
  assert.equal(texts(["हम समुद्र के किनारे मिले"], "समुद्र किनारे").length, 1);
  assert.equal(texts(["Πάμε στη θάλασσα."], "θαλασσα").length, 1);
  assert.equal(texts(["İstanbul'a gidiyoruz."], "istanbul").length, 1);
});

test("languages without spaces are searched by their characters", () => {
  const ja = ["明日、海へ行こう。", "カフェで待ってる。", "山は寒い。"];
  assert.deepEqual(texts(ja, "海へ行"), [ja[0]]);
  assert.deepEqual(texts(ja, "かふぇ"), [ja[1]]);
  const zh = ["我们明天去海边。", "他不知道。"];
  assert.deepEqual(texts(zh, "海边"), [zh[0]]);
  assert.deepEqual(texts(["เราจะไปทะเลพรุ่งนี้"], "ทะเล").length, 1);
  assert.deepEqual(texts(["우리는 바다에 갔어.", "산이 높다."], "바다"), ["우리는 바다에 갔어."]);
});

test("the matched words of a line are marked in its own spelling", () => {
  const line = "The Lighthouse, by the café.";
  const marked = matchRanges(line, "ligthouse cafe").map(([a, b]) => line.slice(a, b));
  assert.deepEqual(marked, ["Lighthouse", "café"]);
  assert.deepEqual(
    matchRanges("明日、海へ行こう。", "海へ").map(([a, b]) => "明日、海へ行こう。".slice(a, b)),
    ["海へ"],
  );
});

test("thousands of lines stay quick to search and the list stays short", () => {
  const many = Array.from({ length: 30_000 }, (_, i) => `Line ${i} about the harbor lights`);
  const index = buildSceneIndex(cues(...many));
  const found = searchScenes(index, "harbour light", { limit: 50 });
  assert.equal(found.hits.length, 50);
  assert.equal(found.total, 30_000);
});

test("the same line drawn many times counts once", () => {
  const same = Array.from({ length: 40 }, () => ({ start: 12, end: 14, text: "KARAOKE night" }));
  assert.equal(searchScenes(buildSceneIndex(same), "karaoke").hits.length, 1);
});

test("a scene told in one's own words shows the nearest line, and says it is only that", () => {
  const index = buildSceneIndex(
    [
      "The ferry leaves at dawn.",
      "She was waiting on the beach the whole time.",
      "They say it is cold.",
      "We walk to the harbour.",
      ...Array.from({ length: 60 }, (_, i) => ["They were at the door.", "When is it?"][i % 2]),
    ].map((text, i) => ({ start: i * 60, end: i * 60 + 2, text })),
  );
  for (const words of ["when they arrive at the beach", "beech togehter"]) {
    const found = searchScenes(index, words);
    assert.equal(found.hits[0]?.start, 60, words);
    assert.ok(found.loose, words);
  }
  assert.equal(searchScenes(index, "zeppelin over a volcano").hits.length, 0);
});
