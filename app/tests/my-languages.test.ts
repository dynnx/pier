import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import "./_localstorage-stub.ts";
import { allLanguages, findLanguages } from "../src/lib/my-languages/catalog";
import { fitOf, languageFirst, type Wish } from "../src/lib/my-languages/choose";
import { autoOrder } from "../src/lib/my-languages/auto-order";
import {
  audioFollows,
  changedSettings,
  followAgain,
  subtitlesFollow,
  withLanguages,
  withWorkedOut,
} from "../src/lib/my-languages/setting";
import { withOwnSettings, withoutKeys } from "../src/lib/backup-without-keys";
import { languagesFound, spokenIn } from "../src/lib/my-languages/spoken";
import { DEFAULT } from "../src/lib/settings/defaults";
import { parseStoredSettings } from "../src/lib/settings/load";
import { mergeRecoveredSettings } from "../src/lib/settings/recovery";
import { serializeSettings } from "../src/lib/settings/profile-store";
import { parseLanguages } from "../src/lib/streams/parser/parser-language";
import { syncLines } from "../src/lib/tv-link/sync-lines";

const s = (title: string, more = {}) => ({ title, audioLanguages: parseLanguages(title), ...more });
const first = (text: string, ui = "en") => findLanguages(allLanguages(ui), text)[0]?.name;

test("a language is found by its English name, its own, a code, without accents, in its own script", () => {
  const cases: [string, string][] = [
    ["hin", "Hindi"],
    ["हिन्दी", "Hindi"],
    ["हिंदी".slice(0, 1), "Hindi"],
    ["deutsch", "German"],
    ["ger", "German"],
    ["espanol", "Spanish"],
    ["Españ", "Spanish"],
    ["turkce", "Turkish"],
    ["日本", "Japanese"],
    ["にほん", "Japanese"],
    ["рус", "Russian"],
    ["العربية", "Arabic"],
    ["عرب", "Arabic"],
    ["한국", "Korean"],
    ["中文", "Chinese"],
    ["brasil", "Portuguese (Brazil)"],
    ["latino", "Spanish (Latin America)"],
    ["farsi", "Persian"],
    ["FR", "French"],
  ];
  for (const [typed, name] of cases) assert.equal(first(typed), name, typed);
  assert.equal(first("japonais", "fr"), "Japanese");
  assert.equal(first("Japanisch", "de"), "Japanese");
  assert.deepEqual(findLanguages(allLanguages("en"), "zzzz"), []);
  assert.deepEqual(
    findLanguages(allLanguages("en"), "hin").map((l) => l.name),
    ["Hindi"],
  );
});

test("languages of subtitles and words of a title are not what is spoken", () => {
  const of = (t: string) => spokenIn(s(t)).languages;
  assert.deepEqual(of("Iron Man 3 1080p BluRay"), []);
  assert.deepEqual(of("Harbour Lights VOSTFR 1080p"), []);
  assert.deepEqual(of("Harbour Lights ENG Subs: FRENCH"), ["English"]);
  assert.deepEqual(of("Harbour Lights DUBLADO 1080p"), ["Portuguese (Brazil)"]);
  assert.deepEqual(of("Harbour Lights 🇲🇽 1080p"), ["Spanish (Latin America)"]);
  assert.deepEqual(
    [...languagesFound([s("A ENG"), s("B ENG ITA"), s("C")])],
    [
      ["English", 2],
      ["Italian", 1],
    ],
  );
});

const order = (titles: string[], wish: Partial<Wish>) =>
  languageFirst(
    titles.map((t) => s(t)),
    { mine: ["English"], original: "en", ...wish },
  ).map((x) => x.title);

test("the best in my language beats a better picture in another", () => {
  assert.deepEqual(
    order(["A 2160p HINDI", "A 1080p ENGLISH", "A 720p ENGLISH"], { original: "ko" }),
    ["A 1080p ENGLISH", "A 720p ENGLISH", "A 2160p HINDI"],
  );
});

test("Multi that does not name my language comes after all that surely have it", () => {
  assert.deepEqual(order(["A 2160p MULTi FRENCH", "A 1080p MULTi", "A 720p ENG"], {}), [
    "A 720p ENG",
    "A 1080p MULTi",
    "A 2160p MULTi FRENCH",
  ]);
  assert.equal(
    fitOf(s("A 2160p MULTi FRENCH"), { mine: ["English"], original: "en" }).fit,
    "unsure",
  );
  assert.equal(fitOf(s("A MULTi FRENCH ENGLISH"), { mine: ["English"] }).fit, "mine");
});

test("nothing said is the original sound: mine when the title was made in my language", () => {
  assert.equal(fitOf(s("A 1080p BluRay"), { mine: ["English"], original: "en" }).fit, "mine");
  assert.equal(fitOf(s("A 1080p BluRay"), { mine: ["English"], original: "ko" }).fit, "original");
  assert.equal(fitOf(s("A 1080p BluRay"), { mine: ["English"] }).fit, "unsure");
});

test("nothing in my language: the original sound, never another dub first", () => {
  assert.deepEqual(order(["A 2160p HINDI", "A 1080p KOREAN", "A 720p"], { original: "ko" }), [
    "A 1080p KOREAN",
    "A 720p",
    "A 2160p HINDI",
  ]);
});

test("languages count in the order they are in, the region too", () => {
  assert.deepEqual(order(["A ENGLISH", "A GERMAN"], { mine: ["German", "English"] }), [
    "A GERMAN",
    "A ENGLISH",
  ]);
  assert.deepEqual(
    order(["A SPANISH", "A LATINO", "A ENGLISH"], { mine: ["Spanish (Latin America)", "English"] }),
    ["A LATINO", "A SPANISH", "A ENGLISH"],
  );
});

test("who prefers subtitles gets the original first, unless a language was chosen for the title", () => {
  const all = ["A ENGLISH Dub", "A HINDI", "A JAPANESE Sub"];
  const anime = { anime: true, original: "ja" };
  assert.equal(order(all, { ...anime, voice: "sub" })[0], "A JAPANESE Sub");
  assert.equal(order(all, { ...anime, voice: "dub" })[0], "A ENGLISH Dub");
  assert.equal(order(all, { ...anime, voice: "sub", only: "English" })[0], "A ENGLISH Dub");
  assert.equal(order(all, { ...anime, voice: "dub" }).at(-1), "A HINDI");
});

test("sound and subtitles follow the languages until they are set by hand", () => {
  const fresh = {
    preferredLanguages: ["English"],
    preferredAudioLangs: ["English", "Japanese"],
    preferredSubLangs: ["English"],
  };
  assert.deepEqual(withLanguages(fresh, ["German", "English"]), {
    preferredLanguages: ["German", "English"],
    preferredAudioLangs: ["German", "English", "Japanese"],
    preferredSubLangs: ["German", "English"],
  });
  const byHand = { ...fresh, preferredAudioLangs: ["Original"], preferredSubLangs: ["French"] };
  assert.ok(!audioFollows(byHand) && !subtitlesFollow(byHand));
  assert.deepEqual(withLanguages(byHand, ["German"]), { preferredLanguages: ["German"] });
  assert.deepEqual(followAgain(byHand, "subtitles"), { preferredSubLangs: ["English"] });
});

test("settings from before stay as they were, and so does what is set in the first session", () => {
  const load = (o: object) => parseStoredSettings(JSON.stringify(o)).settings;
  const lists = (s: Lists) => [s.preferredLanguages, s.preferredAudioLangs, s.preferredSubLangs];
  type Lists = Pick<
    ReturnType<typeof load>,
    "preferredLanguages" | "preferredAudioLangs" | "preferredSubLangs"
  >;
  // Before, the first list only sorted the sources: Japanese there never meant Japanese subtitles.
  for (const old of [
    [["Japanese"], ["English", "Japanese"], ["English"]],
    [["German"], ["French"], ["Spanish"]],
    [["German", "English"], ["English", "Japanese"], ["English"]],
  ]) {
    const [preferredLanguages, preferredAudioLangs, preferredSubLangs] = old;
    const saved = { preferredLanguages, preferredAudioLangs, preferredSubLangs };
    assert.deepEqual(lists(load(saved)), old);
    assert.deepEqual(lists(load(load(saved))), old);
  }
  // Left out in the file means as Pier came, and that stays English too.
  assert.deepEqual(load({ preferredLanguages: ["Japanese"] }).preferredSubLangs, ["English"]);
  // A new install: German chosen, then the subtitles set to English by hand, then a restart.
  const fresh = parseStoredSettings(null).settings;
  const first = changedSettings(changedSettings(fresh, withLanguages(fresh, ["German"])), {
    preferredSubLangs: ["English"],
  });
  assert.deepEqual(load(first).preferredSubLangs, ["English"]);
});

test("every language Pier offers reaches another device, for sound and for subtitles", () => {
  const start = { preferredAudioLangs: ["English", "Japanese"], preferredSubLangs: ["English"] };
  const device = (kept: typeof start) => ({
    kept,
    line: (key: string) =>
      syncLines({
        settings: () => kept,
        update: (p: object) => void Object.assign(kept, p),
      } as never).find((l) => l.key === key)!,
  });
  for (const { name } of allLanguages("en")) {
    const here = device({ preferredAudioLangs: [name], preferredSubLangs: [name] });
    const there = device({ ...start });
    for (const key of ["pref|audioLanguages", "pref|subtitleLanguages"])
      there.line(key).write(here.line(key).read());
    // Older versions know no regions, so those arrive without theirs.
    const arrives = [name.replace(/ \(.*\)$/, "")];
    assert.deepEqual(there.kept, {
      preferredAudioLangs: arrives,
      preferredSubLangs: arrives,
      languagesSaid: { audio: true, subs: true },
    });
  }
  // As a device named it before: still the same language.
  const old = device({ preferredAudioLangs: ["Bangla"], preferredSubLangs: ["English"] });
  assert.deepEqual(old.line("pref|audioLanguages").read(), { "pref|audioLanguages": ["bn"] });
});

const load = (o: object | null) => parseStoredSettings(o && JSON.stringify(o)).settings;
const at = (language: string | undefined, uiLanguage = "en") =>
  withWorkedOut({ ...DEFAULT, uiLanguage: uiLanguage as "en" }, language);

test("a list nobody has set is worked out from Pier's language, or the computer's", () => {
  const german = at("en-US", "de");
  assert.deepEqual(german.preferredLanguages, ["German", "English"]);
  assert.deepEqual(german.preferredAudioLangs, ["German", "English", "Japanese"]);
  assert.deepEqual(german.preferredSubLangs, ["German", "English"]);
  assert.deepEqual(at("nl-NL").preferredLanguages, ["Dutch", "English"]);
  assert.deepEqual(at("de-DE", "de").preferredLanguages, ["German", "English"]);
  // English was chosen for Pier although the computer is in German: that counts.
  for (const computer of ["de-DE", "en-GB", "xx", undefined])
    assert.equal(at(computer).preferredLanguages, DEFAULT.preferredLanguages);
  const french = { ...DEFAULT, uiLanguage: "de" as const, preferredLanguages: ["French"] };
  assert.deepEqual(
    withWorkedOut({ ...french, languagesSaid: { mine: true } }).preferredLanguages,
    ["French"],
  );
});

test("a list that was worked out follows Pier's language and is never saved", () => {
  const now = changedSettings(load(null), { uiLanguage: "de" });
  assert.deepEqual(now.preferredSubLangs, ["German", "English"]);
  const saved = JSON.parse(serializeSettings(now));
  assert.deepEqual(
    [saved.preferredLanguages, saved.preferredAudioLangs, saved.preferredSubLangs],
    [["English"], ["English", "Japanese"], ["English"]],
  );
  assert.deepEqual(saved.languagesSaid, {});
  assert.deepEqual(load(saved).preferredLanguages, ["German", "English"]);
  assert.deepEqual(changedSettings(now, { uiLanguage: "fr" }).preferredLanguages, [
    "French",
    "English",
  ]);
  // Only English, by hand: that is saved, and stays in every language of Pier.
  const byHand = changedSettings(now, withLanguages(now, ["English"]));
  const again = load(JSON.parse(serializeSettings(byHand)));
  for (const s of [again, changedSettings(again, { uiLanguage: "fr" })]) {
    assert.deepEqual(s.preferredLanguages, ["English"]);
    assert.deepEqual(s.preferredSubLangs, ["English"]);
  }
  // One list by hand leaves the others.
  const subs = changedSettings(now, { preferredSubLangs: ["English"] });
  assert.deepEqual(subs.languagesSaid, { subs: true });
  const kept = load(JSON.parse(serializeSettings(subs)));
  assert.deepEqual(kept.preferredSubLangs, ["English"]);
  assert.deepEqual(kept.preferredLanguages, ["German", "English"]);
});

test("settings from before: sound and subtitles as they were, also when saved again", () => {
  const old = { uiLanguage: "de", preferredLanguages: ["English"], preferredSubLangs: ["English"] };
  let now = load(old);
  for (let i = 0; i < 2; i++) {
    assert.deepEqual(now.preferredLanguages, ["German", "English"]);
    assert.deepEqual(now.preferredSubLangs, ["English"]);
    assert.deepEqual(now.preferredAudioLangs, ["English", "Japanese"]);
    now = load(JSON.parse(serializeSettings(now)));
  }
  assert.deepEqual(load({ uiLanguage: "de" }).preferredLanguages, ["German", "English"]);
  assert.deepEqual(load({ ...old, preferredLanguages: ["French"] }).preferredLanguages, ["French"]);
  assert.deepEqual(load({ ...old, preferredLanguages: [] }).preferredLanguages, []);
  assert.deepEqual(load({ ...old, uiLanguage: "en" }).preferredLanguages, ["English"]);
  // A version that keeps no note of it changed the list on this disk.
  const back = { ...JSON.parse(serializeSettings(now)), preferredLanguages: ["French"] };
  assert.deepEqual(load(back).preferredLanguages, ["French"]);
  for (const odd of [null, 7, "x", [], { mine: "yes" }])
    assert.deepEqual(load({ ...old, languagesSaid: odd }).preferredLanguages, ["German", "English"]);
});

test("a backup: what was worked out is never in it, and it is no choice when it comes back", () => {
  const key = "harbor.settings.shared";
  const german = changedSettings(load(null), { uiLanguage: "de" });
  const byHand = changedSettings(german, withLanguages(german, ["English"]));
  // Over a device where only English was chosen by hand: one of now, and one from an older version.
  for (const old of [false, true]) {
    localStorage.setItem(key, serializeSettings(byHand));
    const blob = JSON.parse(serializeSettings(german));
    if (old) delete blob.languagesSaid;
    const file = withoutKeys({ [key]: JSON.stringify(blob) });
    assert.ok(!file[key].includes("German"));
    const back = load(JSON.parse(withOwnSettings(file)[key]));
    assert.deepEqual(back.preferredLanguages, ["German", "English"]);
    assert.notEqual(back.languagesSaid.mine, true);
  }
  // And a choice comes back as one.
  localStorage.setItem(key, serializeSettings(german));
  const file = withoutKeys({ [key]: serializeSettings(byHand) });
  assert.deepEqual(load(JSON.parse(withOwnSettings(file)[key])).preferredLanguages, ["English"]);
  localStorage.removeItem(key);
});

test("the settings file read late: a language changed meanwhile makes no choice and undoes none", () => {
  const before = load(null);
  const now = changedSettings(before, { uiLanguage: "de" });
  for (const mine of [["English"], ["French"]]) {
    const file = load({ preferredLanguages: mine, languagesSaid: { mine: true, subs: true } });
    const merged = mergeRecoveredSettings(file, now, before);
    assert.equal(merged.uiLanguage, "de");
    assert.deepEqual(merged.preferredLanguages, mine);
    assert.deepEqual(merged.preferredSubLangs, ["English"]);
    assert.deepEqual(JSON.parse(serializeSettings(merged)).preferredLanguages, mine);
  }
  // Nothing chosen in the file either: it follows the new language.
  const merged = mergeRecoveredSettings(load({ languagesSaid: {} }), now, before);
  assert.deepEqual(merged.preferredLanguages, ["German", "English"]);
  // A choice made meanwhile counts.
  const chosen = changedSettings(now, withLanguages(now, ["Italian"]));
  const kept = mergeRecoveredSettings(load({ languagesSaid: {} }), chosen, before);
  assert.deepEqual([kept.preferredLanguages, kept.languagesSaid.mine], [["Italian"], true]);
  // Only that one: what the file says of the others stays.
  const subs = changedSettings(now, { preferredSubLangs: ["Korean"] });
  const both = mergeRecoveredSettings(
    load({ preferredLanguages: ["French"], languagesSaid: { mine: true } }),
    subs,
    before,
  );
  const again = load(JSON.parse(serializeSettings(both)));
  assert.deepEqual([again.preferredLanguages, again.preferredSubLangs], [["French"], ["Korean"]]);
});

test("the app and its first setup go by the same rule", () => {
  const source = (name: string) => readFileSync(new URL(`../src/${name}`, import.meta.url), "utf8");
  assert.match(source("lib/settings.tsx"), /changedSettings\(s, patchOf\(s\)\)/);
  assert.match(source("views/big-picture/phone/use-link-sync.ts"), /\smyLanguagesLine\(live\.settings/);
  assert.doesNotMatch(source("components/first-run/first-run.tsx"), /preferred\w+Lang/);
});

test("by itself: my language, then what was watched before, but never one that waits", () => {
  const ranked = [
    s("Film 2160p HINDI", { url: "a" }),
    s("Film 1080p ENGLISH", { url: "b" }),
  ] as never[];
  const none = { same: () => false, series: () => false };
  const order = (wish: Wish, remembered = none, cached = true) =>
    autoOrder(ranked, wish, () => cached, remembered)
      .map((x: { url?: string }) => x.url)
      .join("");
  const mine: Wish = { mine: ["English"] };
  assert.equal(order(mine), "ba");
  assert.equal(order(mine, { ...none, same: () => true }), "ab");
  assert.equal(order(mine, { ...none, series: () => true }), "ba");
  assert.equal(order({ mine: ["Hindi"] }, { ...none, series: () => true }), "ab");
  assert.equal(order({ ...mine, only: "English" }, { ...none, same: () => true }), "ba");
  const waiting = [
    s("Film 1080p ENGLISH", { infoHash: "x" }),
    s("Film 720p ENGLISH", { url: "c" }),
  ] as never[];
  assert.equal((autoOrder(waiting, mine, (x) => !!x.url, none)[0] as { url?: string }).url, "c");
});
