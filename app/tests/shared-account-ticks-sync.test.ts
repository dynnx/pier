// Two people here use one Stremio account. What was ticked in it is shown to both, and only what a
// person ticked or unticked themselves is told to their own other devices (BUG 786).
import assert from "node:assert/strict";
import test from "node:test";

const stored = new Map<string, string>();
globalThis.localStorage = {
  getItem: (key: string) => stored.get(key) ?? null,
  setItem: (key: string, value: string) => void stored.set(key, String(value)),
  removeItem: (key: string) => void stored.delete(key),
  clear: () => stored.clear(),
  key: (index: number) => [...stored.keys()][index] ?? null,
  get length() {
    return stored.size;
  },
} as Storage;

const { watchedShelf } = await import("../src/lib/tv-link/watched-store");
const {
  applyRemoteWatched,
  isTickOfAnother,
  isManuallyWatched,
  resetManualWatchedCache,
  setManualWatched,
  setManualWatchedMany,
  setManualWatchedManyAcknowledged,
  setManualWatchedUpTo,
  subscribeManualWatched,
} = await import("../src/lib/manual-watched");
const {
  isMovieWatchedLocal,
  movieWatchedStoreKey,
  resetMovieWatchedCache,
  setMovieWatchedLocal,
  setMovieWatchedLocalAcknowledged,
  subscribeMovieWatched,
} = await import("../src/lib/movie-watched");
const { isWatchedFlagged, setWatchedFlag } = await import("../src/lib/watched-flag");
const { reconcileRemoteWatched, resetReconciledStremioWatched } =
  await import("../src/lib/stremio-watched-pull");
const { stremioSessionKey } = await import("../src/lib/stremio-session");
const { ticksOf } = await import("../src/lib/tv-link/watched-lines");
const { PROFILES_KEY } = await import("../src/lib/settings/profile-store");

let clock = 1_800_000_000_000;
Date.now = () => (clock += 1000);

type File = Record<string, unknown>;
type Sharing = "Alex's account" | "one account" | "no";

function open(who: "alex" | "sam", sharing: Sharing): void {
  const shareStremioWith = sharing === "Alex's account" ? "alex" : null;
  const profiles = [
    { id: "alex", isPrimary: true },
    { id: "sam", shareStremioWith },
  ];
  localStorage.setItem(PROFILES_KEY, JSON.stringify({ activeId: who, profiles }));
  const signIn = (id: string, account: string) =>
    localStorage.setItem(
      stremioSessionKey(id),
      JSON.stringify({ authKey: `key-${id}`, user: { _id: account } }),
    );
  signIn("alex", "of-alex");
  signIn("sam", sharing === "one account" ? "of-alex" : "of-sam");
}
function begin(sharing: Sharing, who: "alex" | "sam" = "sam"): void {
  stored.clear();
  open(who, sharing);
  resetManualWatchedCache();
  resetMovieWatchedCache();
  resetReconciledStremioWatched();
}

/** The first one of a device only adds, with the time 1. */
function round(file: File): number {
  const news = watchedShelf.round(file, Date.now());
  assert.ok(news, "the ticks here can be read");
  Object.assign(file, news);
  return Object.keys(news).length;
}
const at = (file: File, key: string, episode = "0"): number =>
  ticksOf((file[key] as { v: unknown } | undefined)?.v)[episode] ?? 0;

let change = 1;
/** Films ticked in the account, as Stremio says it. */
const inAccount = (...ids: string[]) =>
  reconcileRemoteWatched(
    ids.map((_id) => ({
      _id,
      _mtime: change++,
      type: "movie",
      state: { timesWatched: 1 },
    })) as never,
  );

test("two people with one account: a tick from it is shown and not told as one's own", () => {
  begin("one account");
  const file: File = {};
  round(file);
  setMovieWatchedLocal("tt1", true);
  inAccount("tt1", "tt2");
  round(file);
  assert.ok(at(file, "seen|tt1") > 1);
  assert.equal(file["seen|tt2"], undefined);
  assert.ok(isMovieWatchedLocal("tt2"), "shown as before");
  assert.equal(round(file), 0);

  // Theirs once they do it themselves, or another device of theirs says so.
  setMovieWatchedLocal("tt2", true);
  inAccount("tt3");
  file["seen|tt3"] = { at: 5000, v: { e: { "0": 5 } } };
  round(file);
  assert.ok(at(file, "seen|tt2") > 1);
  assert.equal(at(file, "seen|tt3"), 5);
  setMovieWatchedLocal("tt3", false);
  round(file);
  assert.ok(at(file, "seen|tt3") < -5);
  assert.equal(isMovieWatchedLocal("tt3"), false);
});

test("a tick that is gone from the account is never told as unticked", async () => {
  begin("one account");
  const file: File = {};
  round(file);
  setManualWatched("tt1", 1, 1, true);
  round(file);
  const { noteFromAccount } = await import("../src/lib/ticks-of");
  noteFromAccount(["tt1|1|2"]);
  applyRemoteWatched("tt1", [{ season: 1, episode: 2 }], []);
  round(file);
  assert.equal(at(file, "seen|tt1|1", "2"), 0);
  assert.ok(isManuallyWatched("tt1", 1, 2));
  applyRemoteWatched("tt1", [], [{ season: 1, episode: 2 }]);
  assert.equal(round(file), 0);
  assert.ok(at(file, "seen|tt1|1", "1") > 1);
  assert.equal(at(file, "seen|tt1|1", "2"), 0);
});

test("ticks of before the update have no note and keep going out, as from an older device", () => {
  begin("one account");
  const file: File = { "seen|tt9": { at: 1000, v: { e: { "0": 1 } } } };
  // What 1.6.0 kept of a tick from Stremio.
  setMovieWatchedLocal("tt1", true, undefined, "service");
  applyRemoteWatched("tt2", [{ season: 1, episode: 1 }], []);
  round(file);
  assert.equal(at(file, "seen|tt1"), 1);
  assert.equal(at(file, "seen|tt2|1", "1"), 1);
  assert.equal(at(file, "seen|tt9"), 1);
  assert.ok(isMovieWatchedLocal("tt9"));
});

test("an account nobody else here uses goes on as it was, also once the other one has left it", () => {
  begin("no");
  const file: File = {};
  inAccount("tt1");
  round(file);
  assert.equal(at(file, "seen|tt1"), 1);

  begin("one account");
  const own: File = {};
  inAccount("tt1");
  assert.equal(round(own), 0);
  open("sam", "no");
  round(own);
  assert.equal(at(own, "seen|tt1"), 1);
});

test("who uses Alex's account doesn't tell Alex's ticks, nor get their own on Alex's list", () => {
  begin("Alex's account", "alex");
  const [alexs, sams]: File[] = [{}, { "seen|tt7": { at: 7000, v: { e: { "0": 7 } } } }];
  setMovieWatchedLocal("tt1", true);
  setManualWatched("tt2", 1, 1, true);
  inAccount("tt3");
  round(alexs);
  const before = structuredClone(alexs);
  open("sam", "Alex's account");
  assert.equal(round(sams), 0);
  assert.deepEqual(Object.keys(sams), ["seen|tt7"]);
  assert.ok(isMovieWatchedLocal("tt1") && isMovieWatchedLocal("tt3"), "Alex's ticks are on screen");
  open("alex", "Alex's account");
  assert.equal(round(alexs), 0);
  assert.deepEqual(alexs, before);

  open("sam", "no");
  assert.equal(isMovieWatchedLocal("tt1"), false);
  assert.ok(isMovieWatchedLocal("tt7"), "what Sam's phone ticked");
  assert.equal(round(sams), 0);
});

const presses: Record<string, (on: boolean) => void> = {
  "a film": (on) => setMovieWatchedLocal("tt1", on),
  "a film in the menu": (on) => setMovieWatchedLocalAcknowledged("tt1", on),
  "an episode": (on) => setManualWatched("tt1", 1, 1, on),
  "up to an episode": (on) => setManualWatchedUpTo("tt1", 1, 1, on),
  "a season": (on) => setManualWatchedMany("tt1", [{ season: 1, episode: 1 }], on),
  "a season in the menu": (on) =>
    setManualWatchedManyAcknowledged("tt1", [{ season: 1, episode: 1 }], on),
};
for (const [what, press] of Object.entries(presses))
  test(`${what}: what Sam does in Alex's account is Sam's too`, () => {
    const isFilm = what.startsWith("a film");
    const key = isFilm ? "seen|tt1" : "seen|tt1|1";
    const episode = isFilm ? "0" : "1";
    const shown = () => (isFilm ? isMovieWatchedLocal("tt1") : isManuallyWatched("tt1", 1, 1));
    begin("Alex's account");
    const [alexs, sams]: File[] = [{}, {}];
    const drawn: boolean[] = [];
    const stops = [subscribeManualWatched, subscribeMovieWatched].map((listen) =>
      listen(() => drawn.push(shown())),
    );
    for (const on of [true, false, true]) {
      drawn.length = 0;
      press(on);
      assert.equal(shown(), on);
      assert.ok(
        drawn.length > 0 && drawn.every((seen) => seen === on),
        "the page saw nothing else",
      );
      round(sams);
      assert.equal(at(sams, key, episode) > 0, on);
      open("alex", "Alex's account");
      assert.equal(shown(), on);
      round(alexs);
      assert.equal(at(alexs, key, episode) > 0, on);
      open("sam", "Alex's account");
    }
    stops.forEach((stop) => stop());
    open("sam", "no");
    assert.equal(shown(), true);
    assert.equal(round(sams), 0);
  });

test("a title marked watched, unticked while sharing, isn't marked when that ends", () => {
  begin("no");
  setWatchedFlag("tt1", true);
  setWatchedFlag("tt2", true);
  setManualWatched("tt2", 1, 1, true);
  const file: File = {};
  round(file);
  open("sam", "Alex's account");
  setWatchedFlag("tt1", false);
  const later = Math.floor(Date.now() / 1000) + 60;
  file["seen|tt2|1"] = { at: later * 1000, v: { e: { "1": -later } } };
  round(file);
  open("sam", "no");
  assert.equal(isWatchedFlagged("tt1"), false);
  assert.equal(isWatchedFlagged("tt2"), false);
  assert.equal(isManuallyWatched("tt2", 1, 1), false);
});

for (const damaged of ["[{", '{"a":1}', null])
  test(`an own list that is ${damaged ?? "missing"} while sharing unticks nothing`, () => {
    begin("no");
    const file: File = {};
    round(file);
    setMovieWatchedLocal("tt1", true);
    round(file);
    const key = movieWatchedStoreKey("sam");
    if (damaged === null) localStorage.removeItem(key);
    else localStorage.setItem(key, damaged);
    open("sam", "Alex's account");
    assert.equal(round(file), 0);
    assert.ok(at(file, "seen|tt1") > 1);
    open("sam", "no");
    if (damaged === null) assert.ok(isMovieWatchedLocal("tt1"), "back from the file");
    else assert.equal(localStorage.getItem(key), damaged, "left as it is");
  });

/** While `work` runs there is no room for any list of ticks. */
function withoutRoom(work: () => void): void {
  const { setItem } = localStorage;
  localStorage.setItem = (key, value) => {
    if (/watched|\.seen\./i.test(key)) throw new DOMException("full", "QuotaExceededError");
    setItem(key, value);
  };
  try {
    work();
  } finally {
    localStorage.setItem = setItem;
  }
}

test("with the storage full, no tick made in Alex's account is lost, on either list", () => {
  begin("Alex's account");
  const file: File = {};
  round(file);
  const films = ["tt1", "tt2", "tt3"];
  withoutRoom(() => {
    for (const id of films) {
      setMovieWatchedLocal(id, true);
      setManualWatched("tt5", 1, Number(id.slice(2)), true);
      setWatchedFlag(`tt9${id}`, true);
    }
    for (const id of films) {
      assert.ok(isMovieWatchedLocal(id), `${id} stays on screen`);
      assert.ok(isManuallyWatched("tt5", 1, Number(id.slice(2))));
      assert.ok(isWatchedFlagged(`tt9${id}`));
    }
    round(file);
  });
  for (const id of films) {
    assert.ok(at(file, `seen|${id}`) > 1, `${id} goes to Sam's other devices`);
    assert.ok(at(file, "seen|tt5|1", id.slice(2)) > 1);
    assert.ok(isMovieWatchedLocal(id), `${id} is still on screen after the round`);
  }
  // Room again: the next press takes the others along to the disk.
  setMovieWatchedLocal("tt4", true);
  for (const profile of ["alex", "sam"])
    for (const id of [...films, "tt4"])
      assert.ok(localStorage.getItem(movieWatchedStoreKey(profile))!.includes(`"${id}"`), profile);
});

test("an older value that found no room doesn't come back over a newer one", () => {
  begin("no");
  withoutRoom(() => setMovieWatchedLocal("tt1", true));
  setMovieWatchedLocalAcknowledged("tt1", false);
  resetMovieWatchedCache();
  assert.equal(isMovieWatchedLocal("tt1"), false);
  withoutRoom(() => setManualWatched("tt2", 1, 1, true));
  setManualWatchedManyAcknowledged("tt2", [{ season: 1, episode: 1 }], false);
  resetManualWatchedCache();
  assert.equal(isManuallyWatched("tt2", 1, 1), false);
});

test("with the storage full, what came from the account is still not told as one's own", () => {
  begin("one account");
  const file: File = {};
  round(file);
  withoutRoom(() => {
    inAccount("tt1");
    inAccount("tt2");
    round(file);
    assert.ok(isMovieWatchedLocal("tt1") && isMovieWatchedLocal("tt2"));
  });
  round(file);
  assert.deepEqual(file, {});
});

for (const id of ["movie:tt77", "tmdb:603", "tmdb:movie:603"])
  test(`a film the account has as ${id} is not told as one's own either`, () => {
    begin("one account");
    const file: File = {};
    round(file);
    inAccount(id);
    assert.ok(isMovieWatchedLocal(id));
    round(file);
    assert.deepEqual(file, {});
  });

test("whose tick an episode has", async () => {
  const { noteFromAccount } = await import("../src/lib/ticks-of");
  const fromAccount = () => {
    noteFromAccount(["tt1|1|1"]);
    applyRemoteWatched("tt1", [{ season: 1, episode: 1 }], []);
  };
  for (const sharing of ["one account", "no"] as const) {
    begin(sharing);
    fromAccount();
    assert.equal(isTickOfAnother("tt1", 1, 1), sharing === "one account", sharing);
    setManualWatched("tt1", 1, 1, true);
    assert.equal(isTickOfAnother("tt1", 1, 1), false);
  }
  begin("Alex's account", "alex");
  fromAccount();
  assert.equal(isTickOfAnother("tt1", 1, 1), false, "Alex's own account");
  open("sam", "Alex's account");
  assert.equal(isTickOfAnother("tt1", 1, 1), true);
  setManualWatched("tt1", 1, 1, true);
  assert.equal(isTickOfAnother("tt1", 1, 1), false);
});
