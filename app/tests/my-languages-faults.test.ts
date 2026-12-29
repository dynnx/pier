// What a separate look at the language rules found: each of these went wrong before.
import assert from "node:assert/strict";
import test from "node:test";
import { autoOrder } from "../src/lib/my-languages/auto-order";
import { languageFirst, type Wish } from "../src/lib/my-languages/choose";
import { soundOf, withLanguages } from "../src/lib/my-languages/setting";
import { spokenIn } from "../src/lib/my-languages/spoken";
import { parseStoredSettings } from "../src/lib/settings/load";
import { hasUncachedMarker } from "../src/lib/streams/cached";
import { parseLanguages } from "../src/lib/streams/parser/parser-language";
import { kindsOff, sectionOf, sourceKind, switchKind } from "../src/lib/streams/source-kinds";
import { originOf } from "../src/lib/streams/source-origin";
import { syncLines } from "../src/lib/tv-link/sync-lines";

const s = (title: string, more = {}) => ({ title, audioLanguages: parseLanguages(title), ...more });
const said = (title: string) => spokenIn(s(title)).languages;
const link = (n = "x") => ({ url: `https://proxy.example/play/${n}` });
const none = { same: () => false, series: () => false };
const cached = (x: object) => "url" in x && !hasUncachedMarker(x);
const byItself = (list: object[], wish: Wish) =>
  (autoOrder(list as never[], wish, cached as never, none) as { title: string }[]).map(
    (x) => x.title,
  );
const korean: Wish = { mine: ["English"], original: "ko" };

test("another film never starts because of its language", () => {
  const right = s("Harbour Lights 1080p KOREAN", link("a"));
  const wrong = s("Winter Song 2011 1080p ENG", { ...link("b"), nameAbsent: true });
  assert.equal(byItself([right, wrong], korean)[0], right.title);
  assert.equal(byItself([right, wrong], { mine: ["English"] })[0], right.title);
});

test("a link that still has to download comes after all that are ready", () => {
  const ready = s("Harbour Lights 1080p KOREAN", { ...link("a"), name: "[RD+] Shelf" });
  const waits = s("Harbour Lights 1080p ENG", { ...link("b"), name: "[RD download] Shelf" });
  assert.equal(byItself([ready, waits], korean)[0], ready.title);
});

test("words of a title are not the language that is spoken", () => {
  for (const title of [
    "The Italian Job 2003 2160p BluRay",
    "The.Spanish.Prisoner.1997.1080p",
    "THE ITALIAN JOB 2003 1080p",
    "The Good German 2006 1080p",
    "French Kiss",
    "The French Harbour 1080p WEB-DL",
  ])
    assert.deepEqual(said(title), [], title);
  assert.deepEqual(said("The English Harbour 2160p HINDI"), ["Hindi"]);
  assert.deepEqual(said("The.Italian.Job.2003.1080p.GERMAN.x264"), ["German"]);
  // Where it stands as a mark it still counts.
  for (const title of [
    "The Night Ferry Hindi",
    "HD-2 Hindi 1080p",
    "Ferry.HINDI.2024.720p",
    "Ferry Hindi S01E02 720p",
    "Audio: Hindi 1080p",
  ])
    assert.deepEqual(said(title), ["Hindi"], title);
});

test("a dub is known however it is written, and never counts as mine", () => {
  assert.deepEqual(said("Ferry 2160p AUDIO ITA SUB ENG"), ["Italian"]);
  assert.deepEqual(said("Ferry 2160p ITA SUB ITA"), ["Italian"]);
  assert.deepEqual(said("Ferry 2160p VF"), ["French"]);
  assert.deepEqual(said("Ferry 2160p TRUEFRENCH"), ["French"]);
  assert.deepEqual(said("Ferry 2160p pt-br"), ["Portuguese (Brazil)"]);
  assert.deepEqual(said("Ferry 1080p English Subs French Subs"), []);
  assert.deepEqual(said("Ferry 1080p ENG SUB GERMAN DUB"), ["German"]);
  const order = (list: string[], wish: Wish) =>
    languageFirst(
      list.map((t) => s(t)),
      wish,
    ).map((x) => x.title);
  for (const dub of ["AUDIO ITA SUB ENG", "ITA SUB ITA", "VF", "pt-br"])
    assert.equal(
      order([`A 2160p ${dub}`, "A 1080p ENG"], { mine: ["English"], original: "en" })[0],
      "A 1080p ENG",
    );
  assert.equal(order(["A 2160p TRUEFRENCH", "A 1080p KOREAN"], korean)[0], "A 1080p KOREAN");
  assert.equal(order(["A 2160p DUBBED", "A 1080p KOREAN"], korean)[0], "A 1080p KOREAN");
});

test("Play goes by a sound list that was set by hand, and by the common one otherwise", () => {
  const lists = {
    preferredLanguages: ["English"],
    preferredAudioLangs: ["French"],
    preferredSubLangs: ["French"],
  };
  assert.deepEqual(soundOf(lists, "ko"), ["French", "English"]);
  assert.deepEqual(soundOf({ ...lists, preferredAudioLangs: ["English", "Japanese"] }, "ko"), [
    "English",
  ]);
  assert.deepEqual(soundOf({ ...lists, preferredAudioLangs: ["Original", "English"] }, "ko"), [
    "Korean",
    "English",
  ]);
  assert.deepEqual(soundOf({ ...lists, preferredAudioLangs: ["Original"] }, null), ["English"]);
});

test("lists set back to English by hand stay when the languages change", () => {
  const lists = {
    preferredLanguages: ["German", "English"],
    preferredAudioLangs: ["English", "Japanese"],
    preferredSubLangs: ["English"],
  };
  assert.deepEqual(withLanguages(lists, ["German", "English", "French"]), {
    preferredLanguages: ["German", "English", "French"],
  });
});

test("a broken list of languages is read as far as it goes", () => {
  const load = (preferredLanguages: unknown) =>
    parseStoredSettings(JSON.stringify({ preferredLanguages })).settings.preferredLanguages;
  assert.deepEqual(load([1, null, "German"]), ["German"]);
  assert.deepEqual(load("English"), ["English"]);
  assert.deepEqual(load({}), ["English"]);
});

test("the languages of a region reach another device, and coming back they keep it", () => {
  const device = (o: object) => {
    const kept = { now: parseStoredSettings(JSON.stringify(o)).settings };
    const lines = syncLines({
      settings: () => kept.now,
      update: (p: object) => {
        kept.now = { ...kept.now, ...p };
      },
    } as never);
    return { kept, line: lines.find((l) => l.key.endsWith("pref|audioLanguages"))! };
  };
  const mine = {
    preferredLanguages: ["Portuguese (Brazil)", "English"],
    preferredAudioLangs: ["Portuguese (Brazil)", "English"],
  };
  const a = device(mine);
  const b = device({ preferredLanguages: ["English"] });
  b.line.write(a.line.read() as never);
  assert.deepEqual(b.kept.now.preferredAudioLangs, ["Portuguese", "English"]);
  a.line.write(b.line.read() as never);
  assert.deepEqual(a.kept.now.preferredAudioLangs, mine.preferredAudioLangs);
});

test("a torrent behind a plain link is never online", () => {
  const url = link().url;
  for (const more of [
    { addonName: "Torrents+", name: "1080p" },
    { addonName: "Pirate Torrents", name: "1080p" },
    { addonId: "org.example.torrent", name: "1080p" },
    { name: "RD 1080p" },
    { name: "(RD) Shelf" },
    { description: "S: 45 P: 3 1.4 GB" },
    { url: `https://x.example/${"a".repeat(40)}/1/f.mkv` },
    { url: undefined, externalUrl: `magnet:?xt=urn:btih:${"a".repeat(40)}` },
  ])
    assert.notEqual(originOf({ url, ...more }), "online", JSON.stringify(more));
});

test("the switches for torrents and online are as strict as before, or stricter", () => {
  const file = {
    url: "https://films.example/f.mkv",
    title: "The.Film.1994.1080p.WEB-DL.x264-QUAY",
  };
  // Unsure: not under online on the page, but no torrent either, so it goes with the online switch.
  assert.equal(sourceKind(file), "torrents");
  assert.equal(switchKind(file), "online");
  for (const tab of ["all", "local", "online"] as const)
    assert.equal(sectionOf(file, [], tab), "torrents");
  // With torrents off it is never under the tab Online; the other tabs still play it.
  assert.equal(sectionOf(file, ["torrents"], "online"), "torrents");
  assert.equal(sectionOf(file, ["torrents"], "all"), "online");
  assert.equal(sectionOf(file, ["torrents"], "local"), "online");
  // Only online left: no tabs at all, so its one list has everything.
  assert.equal(sectionOf(file, ["torrents", "local"], "online"), "online");
  assert.deepEqual(kindsOff({ animeSourcesOff: ["torrents"] }), ["torrents"]);
  for (const torrent of [
    { infoHash: "a".repeat(40) },
    { url: "https://films.example/f.mkv", name: "[RD+] Example" },
    { url: "https://films.example/f.m3u8", name: "Example ⚡" },
    { url: `http://films.example:11470/${"b".repeat(40)}/0` },
    { url: "https://films.example/f.mkv", description: "👤 12" },
  ])
    assert.equal(switchKind(torrent), "torrents", JSON.stringify(torrent));
});
