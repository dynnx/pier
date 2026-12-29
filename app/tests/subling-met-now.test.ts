import "./_localstorage-stub.ts";
import "./_indexeddb-stub.ts";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import vm from "node:vm";
import { useWorkerHere } from "./helpers/words-worker.ts";

useWorkerHere();
const { wordsOfTexts } = await import("../src/lib/subling/words-worker.ts");
const { metInVideo, journeyOfWord, askBookPlace, takeBookPlace, metInBook } =
  await import("../src/lib/subling/met-now.ts");
const { flushMet } = await import("../src/lib/subling/met.ts");
const { paragraphsRead, sentencesOf } = await import("../src/lib/subling/use-met-in-book.ts");
const { around, clock } = await import("../src/views/subling/journey.tsx");

const src = (more: object = {}) =>
  ({ url: "u", title: "T", meta: { id: "tt1", type: "movie", name: "Le Film" }, ...more }) as never;
const shown = (text: string, word: string, pos = 10) => ({
  lang: "fr",
  text,
  pos,
  words: [[word, word]] as [string, string][],
});

test("text is split into the words Subling has, without sounds and numbers", async () => {
  const [fr, ja, zh] = [
    await wordsOfTexts(["[musique] L'homme a 3 chats", ""], "fr"),
    await wordsOfTexts(["猫が好きです"], "ja"),
    await wordsOfTexts(["我喜欢电影"], "zh-CN"),
  ];
  const keys = fr[0].map(([key]) => key);
  assert.ok(keys.includes("homme") || keys.includes("l'homme"), keys.join());
  assert.ok(keys.includes("chats") && !keys.includes("musique") && !keys.includes("3"));
  assert.deepEqual(fr[1], []);
  assert.ok(ja[0].some(([key]) => key === "猫"));
  assert.ok(zh[0].some(([key]) => key === "电影"));
});

test("live channels, replays and adult titles are not in a word's journey", async () => {
  metInVideo(src(), shown("un chat noir", "chat"));
  metInVideo(
    src({ isLive: true, meta: { id: "iptv:1", type: "tv", name: "TV" } }),
    shown("a", "chat"),
  );
  metInVideo(
    src({ isReplay: true, meta: { id: "tt2", type: "movie", name: "R" } }),
    shown("b", "chat"),
  );
  metInVideo(
    src({ meta: { id: "tt3", type: "movie", name: "A" }, streamRef: { addonName: "Porn" } }),
    shown("c", "chat"),
  );
  await flushMet();
  assert.deepEqual(
    (await journeyOfWord("fr", "chat")).map((m) => m.text),
    ["un chat noir"],
  );
});

test("a book is opened at the asked paragraph once, by the page that has the chapter", () => {
  askBookPlace("b1", "c2", 0.5);
  assert.equal(takeBookPlace("other", [{ id: "c2" }]), null);
  assert.equal(takeBookPlace("b1", [{ id: "c1" }]), null);
  assert.equal(takeBookPlace("b1", [{ id: "c1" }, { id: "c2" }])?.within, 0.5);
  assert.equal(takeBookPlace("b1", [{ id: "c2" }]), null);
});

test("reading on keeps the paragraphs between, a jump does not", () => {
  assert.deepEqual(paragraphsRead(null, 4), [4, 4]);
  assert.deepEqual(paragraphsRead(4, 7), [5, 7]);
  assert.deepEqual(paragraphsRead(4, 70), [70, 70]);
  assert.deepEqual(paragraphsRead(7, 3), [3, 3]);
  assert.deepEqual(sentencesOf(["a", "Un chat. Deux chiens !", "c"], 1, 1, "fr"), [
    { text: "Un chat.", pos: 0.5 },
    { text: "Deux chiens !", pos: 0.5 },
  ]);
});

test("a book's line stays with its chapter", async () => {
  metInBook(
    { kind: "book", book: { id: "b", title: "Livre" }, chapter: { id: "c", title: "Un" } },
    shown("la lampe", "lampe", 0.25),
  );
  await flushMet();
  const [met] = await journeyOfWord("fr", "lampe");
  assert.equal(met.pos, 0.25);
  assert.equal(met.place.kind === "book" && met.place.chapter.id, "c");
});

test("the word stands out in its line, whole words first", () => {
  assert.deepEqual(around("Le chaton et le chat", "chat"), ["Le chaton et le ", "chat", ""]);
  assert.deepEqual(around("我喜欢电影", "电影"), ["我喜欢", "电影", ""]);
  assert.deepEqual(around("rien", "chat"), ["rien", "", ""]);
  assert.equal(clock(754.9), "12:34");
  assert.equal(clock(3661), "1:01:01");
});

test("the player says each line once, when it is first shown, and not the own language", () => {
  const code = readFileSync(new URL("../public/subling/host/overlay.js", import.meta.url), "utf8");
  const start = code.indexOf(
    "  // ---------------------------------------------------------------- where each word was met",
  );
  const end = code.indexOf("  // ----------------", start + 20);
  assert.ok(start > 0 && end > start);
  const said: { text: string; pos: number; lang: string }[] = [];
  let ready = () => {};
  class Player {
    actSeen = new Set<unknown>();
    video = { currentTime: 12 };
    allowed = true;
    actAllowed() {
      return this.allowed;
    }
    actCount(p: { cues: unknown[] }, idx: number[]) {
      for (const i of idx) this.actSeen.add(p.cues[i]);
      return "counted";
    }
    tokens(cue: { text: string }) {
      return cue.text.split(" ").map((t) => ({ t, k: t.toLowerCase(), w: true }));
    }
    cueText(cue: { text: string }) {
      return cue.text;
    }
  }
  const SL = {
    Player,
    S: { nativeLang: "en" },
    sameLang: (a: string, b: string) => a === b,
    normLang: (a: string) => a,
  };
  vm.runInNewContext(code.slice(start, end), {
    host: { met: (line: never) => said.push(line) },
    SL,
    g: { addEventListener: (_: string, then: () => void) => (ready = then) },
  });
  ready();
  const player = new Player();
  const cues = [{ text: "Bonjour\n toi" }, { text: "Salut" }, { text: "pas fini", draft: true }];
  assert.equal(player.actCount({ cues, lang: "fr" } as never, [0, 2]), "counted");
  player.actCount({ cues, lang: "fr" } as never, [0, 1]);
  player.actCount({ cues: [{ text: "Hello" }], lang: "en" } as never, [0]);
  player.allowed = false;
  player.actCount({ cues: [{ text: "Privé" }], lang: "fr" } as never, [0]);
  assert.deepEqual(
    said.map((s) => s.text),
    ["Bonjour toi", "Salut"],
  );
  assert.equal(said[0].pos, 12);
});
