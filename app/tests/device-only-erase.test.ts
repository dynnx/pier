import assert from "node:assert/strict";
import test from "node:test";
import "./_localstorage-stub.ts";

// Set before anything is loaded: some modules keep the fetch they start with.
const offline = (): Promise<Response> => Promise.reject(new Error("offline"));
let answer = offline;
let asked: string[] = [];
globalThis.fetch = (async (url: unknown) => {
  asked.push(String(url));
  return answer();
}) as typeof globalThis.fetch;
Object.assign(window, { location: { hostname: "localhost", protocol: "http:" } });

const { purgeStremioAccountData } = await import("../src/lib/auth");
const { listLocalCw, saveLocalCw, clearLocalCw, clearAllLocalCw, clearAllNuvioLocalCw } =
  await import("../src/lib/local-cw");
const { saveNuvioState } = await import("../src/lib/nuvio/nuvio-client");
const { addToWatchlist, placeSyncedWatchlist, readLocalEntries, removeFromWatchlist } =
  await import("../src/lib/watchlist");
const stremio = await import("../src/lib/stremio");
const { stremioRemovals } = await import("../src/lib/stremio-listed");
const manual = await import("../src/lib/manual-watched");
const films = await import("../src/lib/movie-watched");
const { emptyBook, look, merge, readBook } = await import("../src/lib/tv-link/sync");
const { syncLines } = await import("../src/lib/tv-link/sync-lines");
const { takenOffHere } = await import("../src/lib/tv-link/taken-off-here");
const { watchedShelf } = await import("../src/lib/tv-link/watched-store");
type SyncStores = Parameters<typeof syncLines>[0];
type SyncItems = import("../src/lib/tv-link/sync").SyncItems;

const ME = "p1";
const FILM = { id: "tt0133093", type: "movie", name: "One" };
const LATER = { id: "tt0234215", type: "movie", name: "Two" };

/** The real watchlist and Continue Watching of this device, with nothing in the other lines. */
const lines = () =>
  syncLines({
    watchlist: readLocalEntries,
    setWatchlist: placeSyncedWatchlist,
    watching: () => listLocalCw(undefined, ME),
    saveWatching: (entry) => saveLocalCw(entry, ME),
    clearWatching: (id) => clearLocalCw(id, ME),
    playing: () => null,
    takenOff: takenOffHere(() => ME),
  } as Partial<SyncStores> as SyncStores).filter(({ key }) =>
    ["watch|", "watchlist|"].includes(key),
  );

const watching = (id: string, at: number) =>
  saveLocalCw(
    { id, type: "movie", name: id, positionMs: 600_000, durationMs: 6_000_000, t: at },
    ME,
  );

function start() {
  localStorage.clear();
  // Kept in memory too, from the test before.
  clearAllLocalCw(ME);
  manual.resetManualWatchedCache();
  films.resetMovieWatchedCache();
  window.dispatchEvent(new Event("harbor:active-profile-changed"));
  localStorage.setItem(
    "harbor.profiles.v1",
    JSON.stringify({ activeId: ME, profiles: [{ id: ME, name: "Me", isPrimary: true }] }),
  );
  addToWatchlist(FILM);
  watching(FILM.id, Date.now() - 5000);
  const book = emptyBook();
  look(book, lines(), Date.now());
  assert.ok(book.items[`watchlist|${FILM.id}`]?.v, "it is synced to begin with");
  assert.ok(book.items[`watch|${FILM.id}|${FILM.id}`]?.v);
  return book;
}

const gone = (items: SyncItems) =>
  Object.keys(items)
    .filter((key) => items[key].v === null)
    .sort();

const signIn = (id: string) =>
  localStorage.setItem(
    `harbor.auth.${ME}`,
    JSON.stringify({ authKey: `made-up-${id}`, user: { _id: id, email: "" } }),
  );

/** Account A leaves. Stremio had said that the film is on its list, unless `heard` is off. */
function leaveA(heard = true) {
  signIn("A");
  const film = { _id: FILM.id, removed: false, temp: false, _mtime: Date.now() - 5000 };
  if (heard) stremioRemovals(`harbor.watchlist.v1.${ME}`, "made-up-A", [film], Date.now());
  purgeStremioAccountData(ME, "made-up-A");
}

test("signing out of Stremio empties this device's lists, not those of the others", () => {
  const book = start();
  leaveA();
  assert.deepEqual(readLocalEntries(), []);
  assert.deepEqual(listLocalCw(undefined, ME), []);
  look(book, lines(), Date.now() + 1);
  assert.deepEqual(gone(book.items), []);

  // It also holds after the app was closed, and nothing comes back by itself either.
  const again = readBook(JSON.stringify(book));
  look(again, lines(), Date.now() + 2);
  merge(again, lines(), structuredClone(again.items), Date.now() + 3);
  assert.deepEqual(gone(again.items), []);
  assert.deepEqual(readLocalEntries(), []);
});

test("a title Stremio never had stays, and is not told as taken off", () => {
  const book = start();
  leaveA(false);
  look(book, lines(), Date.now() + 1);
  assert.deepEqual(gone(book.items), []);
  assert.deepEqual(
    readLocalEntries().map(({ id }) => id),
    [FILM.id],
  );
});

test("signing out of Nuvio says nothing about what is on the other devices", () => {
  const book = start();
  localStorage.setItem("harbor.account-provider", "nuvio");
  saveNuvioState({ session: null, profiles: [], activeProfileIndex: 1, lastSyncedAt: null });
  clearAllNuvioLocalCw();
  const empty = lines().map((line) => ({ ...line, read: () => ({}) }));
  look(book, empty, Date.now() + 1);
  assert.deepEqual(gone(book.items), []);
});

test("what the person takes off is still told, also after signing out", () => {
  const book = start();
  purgeStremioAccountData(ME);
  look(book, lines(), Date.now() + 1);
  addToWatchlist(LATER);
  watching(LATER.id, Date.now());
  look(book, lines(), Date.now() + 2);
  removeFromWatchlist(LATER.id);
  clearLocalCw(LATER.id, ME);
  look(book, lines(), Date.now() + 3);
  assert.deepEqual(gone(book.items), [`watchlist|${LATER.id}`, `watch|${LATER.id}|${LATER.id}`]);
});

test("a sign-out without a connection, with the app closed at once, tells the others nothing", () => {
  const book = start();
  signIn("A");
  const kept = JSON.stringify(book);
  purgeStremioAccountData(ME);
  const next = readBook(kept);
  look(next, lines(), Date.now() + 1);
  assert.deepEqual(gone(next.items), []);
});

test("another account neither gets the titles of the first one nor takes them off", () => {
  const book = start();
  const theirs = structuredClone(book.items);
  leaveA();
  signIn("B");
  addToWatchlist(LATER);
  watching(LATER.id, Date.now());
  look(book, lines(), Date.now() + 1);
  merge(book, lines(), theirs, Date.now() + 2);
  look(book, lines(), Date.now() + 3);
  assert.deepEqual(gone(book.items), []);
  assert.deepEqual(
    readLocalEntries().map(({ id }) => id),
    [LATER.id],
  );
  assert.deepEqual(
    listLocalCw(undefined, ME).map(({ id }) => id),
    [LATER.id],
  );
});

test("a sign-in that is over takes nothing off by itself", async () => {
  const book = start();
  signIn("A");
  asked = [];
  answer = async () =>
    new Response(JSON.stringify({ error: { code: 1, message: "Session does not exist" } }));
  await assert.rejects(stremio.libraryIfChanged("made-up-A"), /Session does not exist/);
  await assert.rejects(stremio.getUser("made-up-A"), /Session does not exist/);
  answer = offline;
  assert.equal(asked.length, 2);
  look(book, lines(), Date.now() + 1);
  assert.deepEqual(gone(book.items), []);
  assert.equal(readLocalEntries().length, 1);
  assert.equal(listLocalCw(undefined, ME).length, 1);
});

test("what another device took off goes from here and is told to no service", async () => {
  const book = start();
  signIn("A");
  const later = Date.now() + 1;
  const removals = Object.fromEntries(
    Object.keys(book.items).map((key) => [key, { at: later, v: null }]),
  );
  asked = [];
  merge(book, lines(), removals, later + 1);
  await new Promise((done) => setTimeout(done, 50));
  assert.deepEqual(readLocalEntries(), []);
  assert.deepEqual(listLocalCw(undefined, ME), []);
  assert.deepEqual(asked, []);
});

/** What a round tells GitHub about each episode and film: true for watched. */
const told = (items: SyncItems) => {
  const news = watchedShelf.round(items, Date.now());
  assert.ok(news);
  return Object.fromEntries(
    Object.entries(news).flatMap(([key, { v }]) =>
      Object.entries((v as { e: Record<string, number> }).e).map(([episode, at]) => [
        `${key}:${episode}`,
        at > 0,
      ]),
    ),
  );
};
const show = [
  { season: 1, episode: 1 },
  { season: 1, episode: 2 },
];

test("signing out unticks nothing on the other devices", () => {
  start();
  manual.setManualWatchedMany("tt0903747", show, true);
  films.setMovieWatchedLocal(FILM.id, true);
  const seen = { "seen|tt0903747|1:1": true, "seen|tt0903747|1:2": true };
  const first = told({});
  assert.deepEqual(first, { ...seen, [`seen|${FILM.id}:0`]: true });
  purgeStremioAccountData(ME);
  assert.deepEqual(
    Object.values(told({})).filter((on) => !on),
    [],
  );
});

test("one episode and one film unticked by hand are still told", () => {
  start();
  manual.setManualWatchedMany("tt0903747", show, true);
  films.setMovieWatchedLocal(FILM.id, true);
  told({});
  manual.setManualWatched("tt0903747", 1, 2, false);
  films.setMovieWatchedLocal(FILM.id, false);
  assert.deepEqual(told({}), {
    "seen|tt0903747|1:1": true,
    "seen|tt0903747|1:2": false,
    [`seen|${FILM.id}:0`]: false,
  });
});
