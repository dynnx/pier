import assert from "node:assert/strict";
import test from "node:test";
import { settingsLine } from "../src/lib/cloud/settings-lines";
import { DEFAULT, NEW_INSTALL } from "../src/lib/settings/defaults";
import type { Settings } from "../src/lib/settings/types";
import { emptyBook, look, merge, type Json, type SyncItems } from "../src/lib/tv-link/sync";
import { syncLines, type SyncStores } from "../src/lib/tv-link/sync-lines";

const NOW = 1_790_000_000_000;

/** `shared: false` is an app from before the shared names: it only has `set|web|`. */
function app({ shared = true, settings: from = {} as Partial<Settings> } = {}) {
  let settings = { ...DEFAULT, ...NEW_INSTALL, ...from } as Settings;
  const update = (patch: Partial<Settings>) => void (settings = { ...settings, ...patch });
  const all = syncLines({ settings: () => settings, update } as SyncStores);
  const isSetting = (key: string) => key.startsWith("pref|") && key !== "pref|sublingLanguages";
  const lines = [
    ...(shared ? all.filter((line) => isSetting(line.key)) : []),
    settingsLine(() => settings, update),
  ];
  const book = emptyBook();
  return {
    book,
    update,
    lines,
    settings: () => settings,
    look: (now: number) => look(book, lines, now),
    take: (items: SyncItems, now: number) => {
      look(book, lines, now);
      merge(book, lines, structuredClone(items), now);
    },
  };
}
type App = ReturnType<typeof app>;

const item = (at: number, v: Json) => ({ at, v });

function meet(a: App, b: App, now: number) {
  a.look(now);
  b.take(a.book.items, now);
  a.take(b.book.items, now);
}

test("nothing is sent for a setting nobody chose, whatever this app starts with", () => {
  const mac = app();
  mac.look(NOW);
  mac.look(NOW + 1);
  for (const key of [
    "resume",
    "seasonPacks",
    "preferHDR",
    "hideSpoilerNames",
    "hideSpoilerStories",
  ])
    assert.equal(mac.book.items[`pref|${key}`], undefined, key);
});

test("a choice here goes out under both names, with one time", () => {
  const mac = app();
  mac.look(NOW);
  mac.update({
    resumePlayback: false,
    seekForwardStepSec: 30,
    seekBackStepSec: 15,
    secondarySubLang: "Spanish",
    subHideSdh: true,
    showSkipButton: false,
    streamSeasonPacks: "hide",
    streamMaxSizeGb: 20,
    streamPreferHdr: false,
    spoilerHideTitles: false,
    spoilerHideDescriptions: false,
  });
  mac.look(NOW + 5);
  const sent: Record<string, [Json, string, Json]> = {
    "pref|resume": [false, "resumePlayback", false],
    "pref|seekForward": [30, "seekForwardStepSec", 30],
    "pref|seekBack": [15, "seekBackStepSec", 15],
    "pref|secondSubtitles": ["es", "secondarySubLang", "Spanish"],
    "pref|hideSoundDescriptions": [true, "subHideSdh", true],
    "pref|showSkipButton": [false, "showSkipButton", false],
    "pref|seasonPacks": [false, "streamSeasonPacks", "hide"],
    "pref|maxSizeGB": [20, "streamMaxSizeGb", 20],
    "pref|preferHDR": [false, "streamPreferHdr", false],
    "pref|hideSpoilerNames": [false, "spoilerHideTitles", false],
    "pref|hideSpoilerStories": [false, "spoilerHideDescriptions", false],
  };
  for (const [key, [value, name, own]] of Object.entries(sent)) {
    assert.deepEqual(mac.book.items[key], item(NOW + 5, value), key);
    assert.deepEqual(mac.book.items[`set|web|${name}`], item(NOW + 5, own), name);
  }
  // Another app of this kind ends up the same.
  const pc = app();
  meet(mac, pc, NOW + 100);
  assert.deepEqual(pc.settings(), mac.settings());
});

test("a phone's choice keeps its own time under both names", () => {
  const mac = app();
  mac.look(NOW);
  mac.take({ "pref|seekForward": item(NOW + 10, 30) }, NOW + 60_000);
  mac.look(NOW + 61_000);
  assert.equal(mac.settings().seekForwardStepSec, 30);
  assert.deepEqual(mac.book.items["pref|seekForward"], item(NOW + 10, 30));
  assert.deepEqual(mac.book.items["set|web|seekForwardStepSec"], item(NOW + 10, 30));

  // An app from before heard it from this one, after its owner chose something newer.
  const old = app({ shared: false });
  old.look(NOW);
  old.update({ seekForwardStepSec: 45 });
  old.look(NOW + 30_000);
  meet(mac, old, NOW + 90_000);
  assert.equal(old.settings().seekForwardStepSec, 45);
  assert.equal(mac.settings().seekForwardStepSec, 45);
  assert.deepEqual(mac.book.items["pref|seekForward"], item(NOW + 30_000, 45));
});

test("of the two names the newer one counts, in either order", () => {
  for (const flip of [false, true]) {
    const mac = app();
    mac.look(NOW);
    const rows: Array<[string, { at: number; v: Json }]> = [
      ["pref|hideSoundDescriptions", item(NOW + 10, true)],
      ["set|web|subHideSdh", item(NOW + 20, null)],
      ["pref|showSkipButton", item(NOW + 20, true)],
      ["set|web|showSkipButton", item(NOW + 10, false)],
    ];
    mac.take(Object.fromEntries(flip ? rows.reverse() : rows), NOW + 100);
    mac.look(NOW + 200);
    assert.equal(mac.settings().subHideSdh, false);
    assert.deepEqual(mac.book.items["pref|hideSoundDescriptions"], item(NOW + 20, false));
    assert.equal(mac.settings().showSkipButton, true);
    assert.deepEqual(mac.book.items["set|web|showSkipButton"], item(NOW + 20, null));
  }
});

test("the first round with the shared names keeps the time of an earlier choice", () => {
  const before = app({ shared: false });
  before.look(NOW);
  before.update({ streamMaxSizeGb: 15, spoilerHideTitles: false });
  before.look(NOW + 1000);
  before.update({ spoilerHideTitles: true });
  before.look(NOW + 2000);
  // The update: the same book and settings, now with the shared names too.
  const after = app({ settings: before.settings() });
  look(before.book, after.lines, NOW + 90_000);
  const { items } = before.book;
  assert.deepEqual(items["pref|maxSizeGB"], item(NOW + 1000, 15));
  // Put back to how it starts here is a choice, and the Apple apps start with the other one.
  assert.deepEqual(items["pref|hideSpoilerNames"], item(NOW + 2000, true));
  assert.equal(items["pref|hideSpoilerStories"], undefined);
});

test("a newer choice from a phone that waited for the update is taken, an older one is not", () => {
  const before = app({ shared: false, settings: { streamMaxSizeGb: 15 } });
  before.look(NOW);
  before.update({ streamMaxSizeGb: 20, seekBackStepSec: 5 });
  before.look(NOW + 1000);
  merge(
    before.book,
    before.lines,
    { "pref|maxSizeGB": item(NOW + 2000, 50), "pref|seekBack": item(NOW + 500, 60) },
    NOW + 3000,
  );
  const after = app({ settings: before.settings() });
  look(before.book, after.lines, NOW + 90_000);
  assert.equal(after.settings().streamMaxSizeGb, 50);
  assert.deepEqual(before.book.items["set|web|streamMaxSizeGb"], item(NOW + 2000, 50));
  assert.equal(after.settings().seekBackStepSec, 5);
  assert.deepEqual(before.book.items["pref|seekBack"], item(NOW + 1000, 5));
});

test("what has more choices here than on a phone keeps the finer one", () => {
  const mac = app({ settings: { streamSeasonPacks: "episodes", resumePrompt: true } });
  mac.look(NOW);
  const on = { "pref|seasonPacks": item(NOW + 1, true), "pref|resume": item(NOW + 1, true) };
  mac.take(on, NOW + 2);
  assert.equal(mac.settings().streamSeasonPacks, "episodes");
  assert.equal(mac.settings().resumePrompt, true);
  const off = { "pref|seasonPacks": item(NOW + 3, false), "pref|resume": item(NOW + 3, false) };
  mac.take(off, NOW + 4);
  const { streamSeasonPacks, resumePrompt, resumePlayback } = mac.settings();
  assert.deepEqual([streamSeasonPacks, resumePrompt, resumePlayback], ["hide", false, false]);
});

test("values that make no sense change nothing", () => {
  const mac = app();
  mac.look(NOW);
  const same = JSON.stringify(mac.settings());
  mac.take(
    {
      "pref|seekForward": item(NOW + 1, 0),
      "pref|seekBack": item(NOW + 1, "far"),
      "pref|maxSizeGB": item(NOW + 1, 5000),
      "pref|secondSubtitles": item(NOW + 1, "zz-nothing"),
      "pref|resume": item(NOW + 1, 1),
    },
    NOW + 2,
  );
  assert.equal(JSON.stringify(mac.settings()), same);
});

test("both names waiting for an update are taken as one setting, the newer one", () => {
  for (const [older, newer] of [
    ["pref|showSkipButton", "set|web|showSkipButton"],
    ["set|web|showSkipButton", "pref|showSkipButton"],
  ]) {
    const mac = app();
    mac.book.items = { [older]: item(NOW + 10, true), [newer]: item(NOW + 20, false) };
    mac.look(NOW + 100);
    mac.look(NOW + 200);
    assert.equal(mac.settings().showSkipButton, false);
    assert.deepEqual(mac.book.items[older], item(NOW + 20, false), `${newer} is newer`);
    assert.deepEqual(mac.book.items[newer], item(NOW + 20, false));
  }
});
