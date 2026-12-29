import assert from "node:assert/strict";
import test from "node:test";
import "./_localstorage-stub.ts";
import { settingsLine } from "../src/lib/cloud/settings-lines";
import { myLanguagesLine } from "../src/lib/my-languages/lines";
import { changedSettings, withLanguages } from "../src/lib/my-languages/setting";
import { DEFAULT } from "../src/lib/settings/defaults";
import { parseStoredSettings } from "../src/lib/settings/load";
import { serializeSettings } from "../src/lib/settings/profile-store";
import type { Settings } from "../src/lib/settings/types";
import {
  emptyBook,
  look,
  merge,
  one,
  readBook,
  type Json,
  type SyncLine,
} from "../src/lib/tv-link/sync";
import { syncLines } from "../src/lib/tv-link/sync-lines";

// Devices of one person with Pier in German. `old` is 1060408 with its own lines, which keeps no
// note of who set a list. An iPhone or Apple TV is in apple/Tests/Shared/LanguageSyncTests.swift
// and has the same format: the choice itself, null for "as it started".
type Lists = [mine: string[], sound: string[], subtitles: string[]];
const MINE = "set|web|preferredLanguages";
const PREF = ["pref|audioLanguages", "pref|subtitleLanguages"];
const CODES: Record<string, string> = Object.fromEntries(
  "English:en Japanese:ja German:de French:fr Italian:it Spanish:es Korean:ko"
    .split(" ")
    .map((pair) => pair.split(":")),
);
const codes = (names: string[]) => names.map((name) => CODES[name]);
const names = (value: Json) =>
  (value as string[]).map((code) => Object.keys(CODES).find((name) => CODES[name] === code)!);
let now = 1_790_000_000_000;

function oldLines(settings: () => Settings, update: (patch: Partial<Settings>) => void) {
  const list = (key: string, name: "preferredAudioLangs" | "preferredSubLangs") =>
    one(
      key,
      codes(DEFAULT[name]),
      () => codes(settings()[name]),
      (v) => update({ [name]: v === null ? DEFAULT[name] : names(v) }),
    );
  const family: SyncLine = {
    key: "set|web|",
    read: () => {
      const { preferredLanguages: mine } = settings();
      return mine.join() === "English" ? {} : { [MINE]: mine };
    },
    write: ({ [MINE]: v }) =>
      v !== undefined && update({ preferredLanguages: v === null ? ["English"] : (v as string[]) }),
  };
  return [list(PREF[0], "preferredAudioLangs"), list(PREF[1], "preferredSubLangs"), family];
}

function device({ old = false, uiLanguage = "de" } = {}) {
  const { languagesSaid: _said, ...before } = DEFAULT;
  let saved = JSON.stringify({ ...(old ? before : DEFAULT), uiLanguage });
  let isOld = old;
  let book = emptyBook();
  // Read again after every change, as after a restart.
  let held: { from: string; as: boolean; settings: Settings } | null = null;
  const settings = (): Settings => {
    if (held?.from !== saved || held.as !== isOld)
      held = {
        from: saved,
        as: isOld,
        settings: isOld ? JSON.parse(saved) : parseStoredSettings(saved).settings,
      };
    return held.settings;
  };
  const update = (patch: Partial<Settings>) => {
    saved = isOld
      ? JSON.stringify({ ...settings(), ...patch })
      : serializeSettings(changedSettings(settings(), patch));
  };
  const lines = (): SyncLine[] =>
    isOld
      ? oldLines(settings, update)
      : [
          ...syncLines({ settings, update } as never).filter((line) => PREF.includes(line.key)),
          settingsLine(settings, update),
          myLanguagesLine(settings, update),
        ];
  const see = () => look(book, lines(), (now += 1000));
  return {
    get lists(): Lists {
      const s = settings();
      return [s.preferredLanguages, s.preferredAudioLangs, s.preferredSubLangs];
    },
    items: () => book.items,
    see,
    update,
    /** All settings as they started, on this device. */
    reset: () => {
      saved = JSON.stringify({ ...DEFAULT, uiLanguage });
      see();
    },
    /** By hand in "Languages I understand". */
    choose: (...mine: string[]) => {
      update(withLanguages(settings(), mine));
      see();
    },
    upgrade: () => {
      isOld = false;
      book = readBook(JSON.stringify(book));
      see();
    },
    take: (from: { items: () => typeof book.items }) => {
      see();
      merge(book, lines(), structuredClone(from.items()), now);
      see();
    },
  };
}
type Device = ReturnType<typeof device>;
/** Everybody talks with everybody until nothing is left to tell. */
function meet(...all: Device[]) {
  for (const d of all) d.see();
  for (let i = 0; i < 3; i++) for (const a of all) for (const b of all) if (a !== b) a.take(b);
  const told = structuredClone(all.map((d) => d.items()));
  for (const a of all) for (const b of all) if (a !== b) a.take(b);
  all.forEach((d, i) => {
    const moved = Object.keys(d.items()).filter((k) => d.items()[k].at !== told[i][k]?.at);
    assert.deepEqual(moved, [], "they come to rest");
  });
}
const sees = (d: Device, ...mine: string[]) => assert.deepEqual(d.lists[0], mine);

test("what was worked out is told to nobody", () => {
  const [german, english, older] = [device(), device({ uiLanguage: "en" }), device({ old: true })];
  english.update({ uiLanguage: "en" });
  meet(german, older);
  sees(german, "German", "English");
  sees(older, "English");
  const told = Object.keys(german.items()).filter((k) => /anguages/.test(k) && german.items()[k].v);
  assert.deepEqual(told, []);
  assert.deepEqual(older.lists[2], ["English"]);
});

for (const [name, order] of [["the first", [0, 1]], ["the second", [1, 0]]] as const)
  for (const mine of [["English"], ["French"], ["English", "German"]]) {
    test(`updated one after the other, ${name} first, ${mine} by hand in between: it stays`, () => {
      const both = [device({ old: true }), device({ old: true })];
      const [a, b] = order.map((i) => both[i]);
      meet(a, b);
      a.upgrade();
      meet(a, b);
      sees(a, "German", "English");
      a.choose(...mine);
      meet(a, b);
      sees(b, ...mine);
      b.upgrade();
      sees(b, ...mine);
      meet(b, a);
      for (const d of both) sees(d, ...mine);
      // Chosen once more after both are new.
      b.choose("Italian", "English");
      meet(a, b);
      b.choose("English");
      meet(a, b);
      for (const d of both) sees(d, "English");
    });

    test(`${mine} by hand before the first update, ${name} first`, () => {
      const both = [device({ old: true }), device({ old: true })];
      const [a, b] = order.map((i) => both[i]);
      meet(a, b);
      a.choose("Spanish");
      meet(a, b);
      a.choose(...mine);
      meet(a, b);
      a.upgrade();
      meet(a, b);
      b.upgrade();
      meet(b, a);
      // Only English, from a version that kept no note of it, is what nobody has chosen.
      const want = mine.join() === "English" ? ["German", "English"] : mine;
      for (const d of both) sees(d, ...want);
    });
  }

test("a hand choice reaches three devices beside one that is never updated, whoever makes it", () => {
  const [a, b, older] = [device(), device({ old: true }), device({ old: true })];
  meet(a, b, older);
  a.choose("English");
  meet(a, older);
  // The second one hears of it only from the old one, and only after its own update.
  b.upgrade();
  sees(b, "German", "English");
  meet(b, older);
  sees(b, "English");
  older.choose("French", "English");
  meet(older, b);
  meet(b, a);
  for (const d of [a, b, older]) sees(d, "French", "English");
  // An older version says "as it started" there, which is no choice.
  older.choose("English");
  meet(older, a, b);
  sees(older, "English");
  for (const d of [a, b]) sees(d, "German", "English");
  b.choose("English");
  meet(b, older, a);
  for (const d of [a, b, older]) sees(d, "English");
  const fresh = device();
  fresh.take(older);
  meet(fresh, older, a, b);
  for (const d of [a, b, older, fresh]) sees(d, "English");
});

test("sound and subtitles: English by hand wins over what was worked out, and only that list", () => {
  const [a, b, older] = [device(), device(), device({ old: true })];
  meet(a, b, older);
  a.update({ preferredSubLangs: ["English"] });
  meet(a, older, b);
  for (const d of [a, b]) {
    assert.deepEqual(d.lists[2], ["English"]);
    sees(d, "German", "English");
    assert.deepEqual(d.lists[1], ["German", "English", "Japanese"]);
  }
  b.update({ preferredSubLangs: ["French"] });
  meet(b, older, a);
  for (const d of [a, b, older]) assert.deepEqual(d.lists[2], ["French"]);
  older.update({ preferredAudioLangs: ["Korean"] });
  meet(older, a, b);
  for (const d of [a, b, older]) assert.deepEqual(d.lists[1], ["Korean"]);
  // The same list as was worked out, chosen elsewhere: now it is a choice.
  const c = device();
  a.update({ preferredSubLangs: ["German", "English"] });
  meet(a, b, c, older);
  for (const d of [a, b, c, older]) assert.deepEqual(d.lists[2], ["German", "English"]);
});

test("an older device that never chose changes nothing on a new one, and the other way round", () => {
  const [a, older] = [device(), device({ old: true })];
  meet(a, older);
  older.upgrade();
  meet(older, a);
  assert.deepEqual(a.lists, [
    ["German", "English"],
    ["German", "English", "Japanese"],
    ["German", "English"],
  ]);
  // From before: sound and subtitles as they were.
  assert.deepEqual(older.lists, [["German", "English"], ["English", "Japanese"], ["English"]]);
});

test("a reset stays on the device it was done on, and a later choice still arrives", () => {
  const [a, b] = [device(), device()];
  a.choose("French");
  meet(a, b);
  a.reset();
  meet(a, b);
  sees(a, "German", "English");
  sees(b, "French");
  b.choose("English");
  meet(b, a);
  sees(a, "English");
});

test("an iPhone's choice, also only its own language, arrives, and null keeps nothing", () => {
  const a = device();
  const say = (v: Json) => a.take({ items: () => ({ [MINE]: { at: (now += 1000), v } }) });
  for (const mine of [["German"], ["English"], [], ["Tagalog", "French"]]) {
    say(mine);
    sees(a, ...mine);
    assert.deepEqual(a.items()[MINE].v, mine);
  }
  say(null);
  sees(a, "German", "English");
  assert.equal(a.items()[MINE].v, null);
  for (const odd of ["German", 7, [7], {}]) {
    say(odd as Json);
    sees(a, "German", "English");
  }
});
