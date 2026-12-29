import assert from "node:assert/strict";
import test from "node:test";
import { fileAudio, fileVoices, hasAudio, providersOf } from "../src/lib/anime-source";
import { parseLanguages } from "../src/lib/streams/parser/parser-language";
import { voicesOf } from "../src/lib/stream-voices";
import type { ScoredStream } from "../src/lib/streams/types";
import { handGroups, languageOf, serversIn } from "../src/views/play-picker/hand-groups";

/** As the parser hands it over: the text of an add-on and the languages read out of it. */
const said = (title: string, more: Partial<ScoredStream> = {}) =>
  ({
    addonId: "one",
    addonName: "One",
    name: "One",
    title,
    audioLanguages: parseLanguages(title),
    url: "https://cdn.test/a",
    ...more,
  }) as ScoredStream;
const kind = (title: string, isAnime = true) => voicesOf(said(title), isAnime)?.kind ?? null;

test("what a source says of its voices is read from its own words", () => {
  const cases: [string, string | null][] = [
    ["Episode 4 Dub", "dub"],
    ["Episode 4 Sub", "sub"],
    ["Show - 04 (1080p) English Dub", "dub"],
    ["Show - 04 [English Subbed]", "sub"],
    ["Show S01E04 1080p Dual Audio", "dual"],
    ["Show.S01E04.DualAudio.Multi-Subs", "dual"],
    ["Show S01E04 MULTI VFF 1080p", "dual"],
    ["Sub & Dub 1080p", "dual"],
    ["Show 04 VOSTFR", "sub"],
    ["Show 04 Dublado 720p", "dub"],
    ["Show S01E04 Hindi Dubbed ESub", "dub"],
    ["Show S01E04 Japanese English ESub", "dual"],
    ["Show - 04 Japanese (English Subs)", "sub"],
    ["Show.S01E04.WEB-DL.1080p.AAC.Multi-Subs", "sub"],
    ["Show - 04 1080p", null],
    ["Submarine Dubai - 04 1080p", null],
    ["Audio: English | Subs: Spanish", "dub"],
    // Words of a title that look like a language
    ["[SubsPlease] Dan Da Dan - 04 (1080p)", null],
    ["Ron Kamonohashi - 04 1080p", null],
    ["Chainsaw Man - 04 [Japanese]", "sub"],
    ["Dual! Parallel Trouble Adventure - 04", null],
    // Subtitles named beside the voices
    ["Show - 04 [JPN+ENG] [Eng Subs]", "dual"],
    ["Audio: Japanese, English / English Subtitles", "dual"],
    ["English Audio with English Subs", "dub"],
    ["Show - 04\nSubtitles: French", null],
    ["Show - 04\nSubs: English, Spanish", null],
    ["Show - 04\n💬 English", null],
    ["Show - 04 Legendas PT-BR", null],
    ["Episode 4 Sub English", "sub"],
    ["Show - 04 Multi-ESubs", "sub"],
    ["Show - 04 Multi Language Subs", "sub"],
    ["Show - 04 MULTi VOSTFR", "sub"],
    // Said not to be there
    ["Show - 04 No Dub", null],
    ["Show - 04 RAW (No Subs)", null],
    ["Show - 04 EngDub", "dub"],
    ["Show - 04 Japanese Dub", "dub"],
    ["Show - 04 1080p 🇫🇷", "dub"],
  ];
  for (const [title, wanted] of cases) assert.equal(kind(title), wanted, title);
});

test("languages alone tell the voices of anime, and not of a film", () => {
  assert.equal(voicesOf({ audioLanguages: ["French"] })?.kind, "dub");
  assert.equal(voicesOf({ audioLanguages: ["Japanese"] })?.kind, "sub");
  assert.equal(voicesOf({ audioLanguages: ["Japanese", "French"] })?.kind, "dual");
  assert.equal(voicesOf({ audioLanguages: ["English"] }, false), null);
  assert.equal(kind("Film 2021 1080p ESub", false), null);
  assert.equal(kind("Film 2021 1080p with subs", false), null);
  assert.equal(kind("Film 2021 Dubbed", false), "dub");
});

test("anime from China or Korea is not called a dub for being spoken like that", () => {
  assert.equal(voicesOf({ audioLanguages: ["Chinese"] }), null);
  assert.equal(voicesOf({ name: "Chinese Dub", audioLanguages: ["Chinese"] })?.kind, "dub");
});

test("an online source that says only Dub answers to Dub", () => {
  assert.ok(hasAudio(said("Episode 4 Dub"), "dub"));
  assert.ok(!hasAudio(said("Episode 4 Dub"), "sub"));
});

test("a file that says nothing plays as Sub and is not called Sub", () => {
  assert.equal(fileAudio({ filename: "Show - 04.mkv" }), "sub");
  assert.equal(fileVoices({ filename: "Show - 04.mkv" }), null);
  assert.equal(fileVoices({ filename: "Show - 04 [Multi-Subs].mkv" }), "sub");
});

test("a server that has both a Sub and a Dub is marked with both", () => {
  const [one] = providersOf([
    said("Sub", { name: "A" }),
    said("Dub", { name: "A" }),
    said("x", { name: "B" }),
  ]);
  assert.deepEqual(
    one.servers.map((s) => s.voices),
    ["dual", null],
  );
});

const list = [said("Sub 1"), said("Dub 1"), said("nothing"), said("Dual Audio"), said("Sub 2")];
test("the list by hand is grouped by voices, the wanted one first, and loses nobody", () => {
  assert.deepEqual(
    handGroups(list, true, null).map((g) => g.id),
    ["sub", "dual", "dub", "unknown"],
  );
  const dub = handGroups(list, true, "dub");
  assert.deepEqual(
    dub.map((g) => g.id),
    ["dub", "dual", "sub", "unknown"],
  );
  assert.equal(dub.flatMap((g) => g.streams).length, list.length);
  assert.deepEqual(dub[2].streams, [list[0], list[4]]);
});

test("without a word about voices it is grouped by where it comes from", () => {
  const torrent = said("x", { url: undefined, infoHash: "a".repeat(40) });
  assert.deepEqual(
    handGroups([torrent, said("y")], true, "dub").map((g) => g.id),
    ["online", "torrents"],
  );
  assert.deepEqual(handGroups([], true, null), []);
});

test("a group says its language only when all of it is in that one", () => {
  const en = said("English Dub");
  const fr = said("French Dub");
  assert.equal(handGroups([en, said("English Dub 2")], true, null)[0].language, "English");
  assert.equal(handGroups([en, fr], true, null)[0].language, null);
  assert.equal(languageOf(fr, true), "French");
});

test("a server is named only where a provider has several", () => {
  const a = said("x", { name: "A 1080p" });
  const b = said("x", { name: "B" });
  const other = said("x", { addonId: "two", name: "Two" });
  const server = serversIn([a, b, other]);
  assert.deepEqual([a, b, other].map(server), ["A", "B", null]);
});
