import assert from "node:assert/strict";
import test from "node:test";

const stored = new Map<string, string>();
let full = false;
globalThis.localStorage = {
  getItem: (key: string) => stored.get(key) ?? null,
  setItem: (key: string, value: string) => {
    if (full && key.startsWith("harbor.seen.")) throw new Error("QuotaExceededError");
    stored.set(key, String(value));
  },
  removeItem: (key: string) => void stored.delete(key),
  clear: () => stored.clear(),
  key: (index: number) => [...stored.keys()][index] ?? null,
  get length() {
    return stored.size;
  },
} as Storage;

const { watchedShelf, KNOWN_KEY, BEFORE_KEY } = await import("../src/lib/tv-link/watched-store");
const {
  applyRemoteWatched,
  clearManualWatched,
  isManuallyWatched,
  manualWatchedState,
  setManualWatched,
  setManualWatchedUpTo,
  unwatchedAt,
} = await import("../src/lib/manual-watched");
const { isMovieWatchedLocal, setMovieWatchedLocal } = await import("../src/lib/movie-watched");
const { reconcileRemoteWatched } = await import("../src/lib/stremio-watched-pull");
const { isWatchedFlagged, setWatchedFlag } = await import("../src/lib/watched-flag");
const { ticksOf } = await import("../src/lib/tv-link/watched-lines");

const START = 1_800_000_000_000;
let clock = START;
Date.now = () => clock;

type File = Record<string, unknown>;

function open(profile: string): void {
  stored.set(
    "harbor.profiles.v1",
    JSON.stringify({ activeId: profile, profiles: [{ id: profile, isPrimary: true }] }),
  );
}

/** Every test has its own people, since the stores remember what they read. */
let people = 0;
function someone(): string {
  full = false;
  clock += 60_000;
  const id = `person-${++people}`;
  open(id);
  return id;
}

function round(file: File): number {
  const news = watchedShelf.round(file, clock);
  assert.ok(news, "the ticks here can be read");
  Object.assign(file, news);
  return Object.keys(news).length;
}
const ticks = (file: File, key: string) => ticksOf((file[key] as { v: unknown } | undefined)?.v);

test("two devices: each gets what the other ticked, and then nothing more is written", () => {
  const file: File = {};
  const a = someone();
  setManualWatched("tt1", 1, 1, true);
  setMovieWatchedLocal("tt2", true);
  assert.equal(round(file), 2);
  const b = someone();
  setManualWatched("tt1", 1, 2, true);
  assert.equal(round(file), 1);
  assert.equal(isManuallyWatched("tt1", 1, 1), true);
  assert.equal(isMovieWatchedLocal("tt2"), true);
  open(a);
  assert.equal(round(file), 0);
  assert.equal(isManuallyWatched("tt1", 1, 2), true);
  assert.equal(round(file), 0);
  open(b);
  assert.equal(round(file), 0);
});

test("unticking travels, ticking again after it too", () => {
  const file: File = {};
  const a = someone();
  setManualWatchedUpTo("tt1", 1, 3, true);
  setMovieWatchedLocal("tt2", true);
  round(file);
  const b = someone();
  round(file);
  setManualWatched("tt1", 1, 2, false);
  setMovieWatchedLocal("tt2", false);
  round(file);
  open(a);
  round(file);
  assert.equal(manualWatchedState("tt1", 1, 2), false);
  assert.equal(isManuallyWatched("tt1", 1, 3), true);
  assert.equal(isMovieWatchedLocal("tt2"), false);
  clock += 5000;
  setManualWatched("tt1", 1, 2, true);
  setMovieWatchedLocal("tt2", true);
  round(file);
  open(b);
  round(file);
  assert.equal(isManuallyWatched("tt1", 1, 2), true);
  assert.equal(isMovieWatchedLocal("tt2"), true);
});

test("a change made offline counts from when it was made, not from when it was sent", () => {
  const file: File = {};
  const a = someone();
  setManualWatched("tt1", 1, 1, true);
  round(file);
  const b = someone();
  round(file);
  open(a);
  clock += 10_000;
  setManualWatched("tt1", 1, 1, false);
  open(b);
  clock += 10_000;
  setManualWatched("tt1", 1, 1, false);
  clock += 10_000;
  setManualWatched("tt1", 1, 1, true);
  round(file);
  assert.equal(round(file), 0);
  clock += 60_000;
  open(a);
  round(file);
  assert.equal(isManuallyWatched("tt1", 1, 1), true);
});

test("a first round only adds: an old untick here does not take a tick from the file", () => {
  const a = someone();
  setManualWatched("tt1", 1, 1, false);
  const at = Math.floor(clock / 1000) - 9999;
  const file: File = { "seen|tt1|1": { at: at * 1000, v: { e: { "1": at } } } };
  round(file);
  assert.equal(isManuallyWatched("tt1", 1, 1), true);
  assert.deepEqual(ticks(file, "seen|tt1|1"), { "1": at });
  assert.ok(stored.has(BEFORE_KEY + a));
});

test("the copy of before the first round is made once and never replaced", () => {
  const a = someone();
  setManualWatched("tt1", 1, 1, true);
  round({});
  const copy = stored.get(BEFORE_KEY + a);
  assert.match(copy ?? "", /tt1\|1\|1/);
  setManualWatched("tt1", 1, 2, true);
  round({});
  assert.equal(stored.get(BEFORE_KEY + a), copy);
});

test("no copy possible: nothing is read from or written to the file", () => {
  someone();
  setManualWatched("tt1", 1, 1, true);
  full = true;
  assert.equal(watchedShelf.round({ "seen|tt2": { at: 1000, v: { e: { "0": 1 } } } }, clock), null);
  assert.equal(isMovieWatchedLocal("tt2"), false);
});

test("a damaged list here is 'don't know', not 'nothing watched'", () => {
  const a = someone();
  stored.set(`harbor.manualwatched.v1.${a}`, '["tt1|1|1"');
  assert.deepEqual(watchedShelf.round({}, clock), {});
  const b = someone();
  stored.set(`harbor.moviewatched.v1.${b}`, "{}");
  assert.deepEqual(watchedShelf.round({}, clock), {});
  stored.set(`harbor.manualunwatched.v1.${b}`, "{}");
  assert.equal(watchedShelf.round({}, clock), null);
});

test("a damaged episode list does not stop the films, nor the other way round", async () => {
  const { resetMovieWatchedCache } = await import("../src/lib/movie-watched");
  const file: File = {};
  const a = someone();
  setManualWatchedUpTo("tt1", 1, 3, true);
  setMovieWatchedLocal("tt2", true);
  round(file);
  const b = someone();
  round(file);
  const good = stored.get(`harbor.manualwatched.v1.${b}`)!;
  stored.set(`harbor.manualwatched.v1.${b}`, good.slice(0, 8));
  setMovieWatchedLocal("tt3", true);
  assert.equal(round(file), 1, "a film ticked here goes out");
  open(a);
  round(file);
  assert.equal(isMovieWatchedLocal("tt3"), true);
  setMovieWatchedLocal("tt4", true);
  setManualWatched("tt1", 1, 4, true);
  setManualWatched("tt1", 1, 1, false);
  round(file);
  open(b);
  assert.equal(round(file), 0);
  assert.equal(isMovieWatchedLocal("tt4"), true, "and one from elsewhere arrives");
  assert.equal(stored.get(`harbor.manualwatched.v1.${b}`), good.slice(0, 8), "left as it is");
  // Mended by a new tick, the episodes take part again and nothing was lost.
  setManualWatched("tt1", 1, 9, true);
  round(file);
  assert.deepEqual(
    [1, 2, 3, 4, 9].map((n) => isManuallyWatched("tt1", 1, n)),
    [false, true, true, true, true],
  );
  stored.set(`harbor.moviewatched.v1.${b}`, "{}");
  resetMovieWatchedCache();
  setManualWatched("tt1", 1, 10, true);
  assert.equal(round(file), 1);
  assert.ok(ticks(file, "seen|tt2")["0"] > 0);
});

test("a list that is gone is filled again, never taken for unticking", () => {
  const file: File = {};
  const a = someone();
  setManualWatchedUpTo("tt1", 1, 3, true);
  setMovieWatchedLocal("tt2", true);
  round(file);
  clearManualWatched(a);
  assert.equal(isManuallyWatched("tt1", 1, 1), false);
  assert.equal(round(file), 0);
  assert.equal(isManuallyWatched("tt1", 1, 1), true);
  assert.equal(isMovieWatchedLocal("tt2"), true);
});

test("a damaged list gets its old ticks back once something new is ticked", async () => {
  const { resetMovieWatchedCache } = await import("../src/lib/movie-watched");
  const file: File = {};
  const a = someone();
  setManualWatchedUpTo("tt1", 1, 5, true);
  for (let n = 1; n <= 5; n++) setMovieWatchedLocal(`tt10${n}`, true);
  round(file);
  setManualWatched("tt1", 1, 4, false);
  round(file);
  const cut = (key: string) => stored.set(key, stored.get(key)!.slice(0, 12));
  // Opened again after the damage: nothing is remembered from before.
  const b = someone();
  cut(`harbor.manualwatched.v1.${a}`);
  cut(`harbor.moviewatched.v1.${a}`);
  resetMovieWatchedCache();
  isManuallyWatched("tt1", 1, 1);
  open(a);
  resetMovieWatchedCache();
  assert.equal(watchedShelf.round(file, clock), null);
  clock += 1000;
  setManualWatched("tt1", 1, 6, true);
  setMovieWatchedLocal("tt106", true);
  round(file);
  for (const n of [1, 2, 3, 5, 6]) {
    assert.equal(isManuallyWatched("tt1", 1, n), true, `episode ${n}`);
    assert.equal(isMovieWatchedLocal(`tt10${n}`), true, `film ${n}`);
  }
  assert.equal(isManuallyWatched("tt1", 1, 4), false);
  assert.equal(round(file), 0);
  // Only once: a film that is started again afterwards stays off the list.
  setMovieWatchedLocal("tt101", false, undefined, "rewatch");
  round(file);
  assert.equal(isMovieWatchedLocal("tt101"), false);
  open(b);
});

test("the notes of the last round are gone or damaged: nothing is lost on either side", () => {
  const file: File = {};
  const a = someone();
  round(file);
  setManualWatchedUpTo("tt1", 1, 2, true);
  round(file);
  for (const broken of [null, "{", "[]", "{}"]) {
    if (broken === null) stored.delete(KNOWN_KEY + a);
    else stored.set(KNOWN_KEY + a, broken);
    round(file);
    assert.equal(isManuallyWatched("tt1", 1, 2), true);
    assert.ok(ticks(file, "seen|tt1|1")["2"] > 1);
  }
});

test("starting a film again takes it off the list here, but is not an untick for the others", () => {
  const file: File = {};
  someone();
  setMovieWatchedLocal("tt2", true);
  round(file);
  setMovieWatchedLocal("tt2", false, undefined, "rewatch");
  assert.equal(round(file), 0);
  assert.ok(ticks(file, "seen|tt2")["0"] > 0);
  assert.equal(isMovieWatchedLocal("tt2"), false, "and it stays off here while it plays");
});

test("a tick from Stremio has no time, and never wins from an untick", () => {
  const file: File = {};
  const a = someone();
  applyRemoteWatched("tt1", [{ season: 1, episode: 1 }], []);
  round(file);
  assert.deepEqual(ticks(file, "seen|tt1|1"), { "1": 1 });
  const b = someone();
  round(file);
  setManualWatched("tt1", 1, 1, false);
  round(file);
  open(a);
  round(file);
  assert.equal(isManuallyWatched("tt1", 1, 1), false);
  applyRemoteWatched("tt1", [{ season: 1, episode: 1 }], []);
  assert.equal(round(file), 0);
  assert.equal(isManuallyWatched("tt1", 1, 1), false);
  open(b);
  round(file);
  assert.equal(isManuallyWatched("tt1", 1, 1), false);
});

test("an old Stremio answer does not tick a film again that was unticked later", () => {
  someone();
  setMovieWatchedLocal("tt2", true);
  clock += 1000;
  setMovieWatchedLocal("tt2", false);
  const film = (at: number, id = "tt2") => {
    const lastWatched = new Date(at).toISOString();
    return { _id: id, _mtime: at, type: "movie", state: { timesWatched: 1, lastWatched } } as never;
  };
  reconcileRemoteWatched([film(clock - 500)]);
  assert.equal(isMovieWatchedLocal("tt2"), false);
  reconcileRemoteWatched([film(clock + 500)]);
  assert.equal(isMovieWatchedLocal("tt2"), true);
  reconcileRemoteWatched([film(1, "tt3")]);
  assert.equal(isMovieWatchedLocal("tt3"), true);
});

test("only a viewing after the untick ticks a film again, not any other change in Stremio", () => {
  someone();
  setMovieWatchedLocal("tt2", true);
  const seen = clock;
  clock += 1000;
  setMovieWatchedLocal("tt2", false);
  let change = clock;
  const answer = (lastWatched?: unknown, id = "tt2") =>
    reconcileRemoteWatched([
      { _id: id, _mtime: (change += 1000), type: "movie", state: { timesWatched: 1, lastWatched } },
    ] as never);
  // Put on the list, or its picture changed: the film was last watched before the untick.
  answer(new Date(seen).toISOString());
  assert.equal(isMovieWatchedLocal("tt2"), false);
  for (const unknown of [undefined, null, "", "not a date"]) {
    answer(unknown);
    assert.equal(isMovieWatchedLocal("tt2"), false, `no watch date: ${unknown}`);
  }
  answer(new Date(clock + 500).toISOString());
  assert.equal(isMovieWatchedLocal("tt2"), true);
  // A film nobody unticked here needs no date.
  answer(undefined, "tt3");
  assert.equal(isMovieWatchedLocal("tt3"), true);
});

test("ids no other app knows stay here, and one title under several names is one tick", () => {
  const file: File = {};
  someone();
  setMovieWatchedLocal("tmdb:movie:603", true);
  setManualWatched("tmdb:tv:1399", 1, 1, true);
  setManualWatched("series:tt1", 1, 1, true);
  setManualWatched("tt1", 1, 1, true);
  round(file);
  assert.deepEqual(Object.keys(file), ["seen|tt1|1"]);
  clock += 5000;
  const at = Math.floor(clock / 1000);
  file["seen|tt1|1"] = { at: at * 1000, v: { e: { "1": -at } } };
  round(file);
  assert.equal(manualWatchedState("series:tt1", 1, 1), false);
  assert.equal(manualWatchedState("tt1", 1, 1), false);
  assert.equal(isManuallyWatched("tmdb:tv:1399", 1, 1), true);
});

test("anime: kept under the season it has here, sent without one", () => {
  const file: File = {};
  someone();
  setManualWatched("kitsu:7442", 3, 4, true);
  round(file);
  assert.deepEqual(Object.keys(file), ["seen|kitsu:7442|0"]);
  file["seen|kitsu:7442|0"] = { at: 5000, v: { e: { "4": 1, "5": 5 } } };
  file["seen|mal:21|0"] = { at: 5000, v: { e: { "9": 5 } } };
  round(file);
  assert.equal(isManuallyWatched("kitsu:7442", 3, 5), true);
  assert.equal(isManuallyWatched("mal:21", 1, 9), true);
});

test("anime kept under two seasons, neither the first: left alone on both sides", () => {
  const file: File = { "seen|kitsu:1|0": { at: 5000, v: { e: { "7": 5 } } } };
  someone();
  setManualWatched("kitsu:1", 2, 1, true);
  setManualWatched("kitsu:1", 3, 1, true);
  assert.equal(round(file), 0);
  assert.equal(isManuallyWatched("kitsu:1", 1, 7), false);
  setManualWatched("kitsu:1", 1, 1, true);
  round(file);
  assert.equal(isManuallyWatched("kitsu:1", 1, 7), true);
  assert.ok(ticks(file, "seen|kitsu:1|0")["1"] > 0);
});

test("an untick from elsewhere takes the watched mark off the title and tells when", () => {
  const file: File = {};
  someone();
  setManualWatched("tt1", 1, 1, true);
  setWatchedFlag("tt1", true);
  round(file);
  clock += 5000;
  const at = Math.floor(clock / 1000);
  file["seen|tt1|1"] = { at: at * 1000, v: { e: { "1": -at } } };
  round(file);
  assert.equal(isWatchedFlagged("tt1"), false);
  assert.equal(unwatchedAt("tt1", 1, 1), at * 1000);
});

test("a file that would untick far too much changes nothing here", () => {
  const file: File = {};
  someone();
  for (let n = 1; n <= 30; n++) setMovieWatchedLocal(`tt${n}`, true);
  round(file);
  const later = Math.floor(clock / 1000) + 100;
  for (let n = 1; n <= 30; n++)
    file[`seen|tt${n}`] = { at: (later + n) * 1000, v: { e: { "0": -(later + n) } } };
  const before = JSON.stringify(file);
  const warn = console.warn;
  let warned = 0;
  console.warn = () => void warned++;
  try {
    assert.equal(round(file), 0);
  } finally {
    console.warn = warn;
  }
  assert.equal(warned, 1);
  assert.equal(JSON.stringify(file), before);
  assert.equal(isMovieWatchedLocal("tt30"), true);
});

test("too many unticks are held back, everything else goes on in both directions", () => {
  const file: File = {};
  const a = someone();
  for (let n = 1; n <= 31; n++) setMovieWatchedLocal(`tt${n}`, true);
  round(file);
  const b = someone();
  round(file);
  open(a);
  for (let n = 1; n <= 24; n++) {
    clock += 2000;
    setMovieWatchedLocal(`tt${n}`, false);
  }
  setMovieWatchedLocal("tt50", true);
  round(file);
  open(b);
  clock += 2000;
  setMovieWatchedLocal("tt60", true);
  setManualWatched("tt70", 1, 1, true);
  const warn = console.warn;
  console.warn = () => {};
  try {
    assert.equal(round(file), 2);
    assert.equal(isMovieWatchedLocal("tt1"), true, "held back");
    assert.equal(isMovieWatchedLocal("tt50"), true, "the rest arrives");
    assert.equal(round(file), 0);
    assert.equal(isMovieWatchedLocal("tt1"), true, "still held back");
    assert.ok(ticks(file, "seen|tt1")["0"] < 0, "and the other device is not overruled");
    // Out of it by hand: once few enough are left, those go too.
    for (let n = 1; n <= 6; n++) setMovieWatchedLocal(`tt${n}`, false);
    round(file);
  } finally {
    console.warn = warn;
  }
  assert.equal(isMovieWatchedLocal("tt24"), false);
  open(a);
  round(file);
  assert.equal(isMovieWatchedLocal("tt60"), true);
  assert.equal(isMovieWatchedLocal("tt1"), false);
});

test("a clock that runs ahead elsewhere: what is done here afterwards still counts", () => {
  const ahead = Math.floor(clock / 1000) + 10 * 86_400;
  const file: File = { "seen|tt2": { at: ahead * 1000, v: { e: { "0": ahead } } } };
  someone();
  round(file);
  assert.equal(isMovieWatchedLocal("tt2"), true);
  setMovieWatchedLocal("tt2", false);
  round(file);
  assert.deepEqual(ticks(file, "seen|tt2"), { "0": -(ahead + 1) });
  assert.equal(isMovieWatchedLocal("tt2"), false);
});

test("Nuvio keeps its own list: none of it is read or changed", () => {
  someone();
  stored.set("harbor.account-provider", "nuvio");
  assert.equal(watchedShelf.round({ "seen|tt2": { at: 1000, v: { e: { "0": 1 } } } }, clock), null);
  stored.delete("harbor.account-provider");
});
