// BUG 795: when one person stopped using another one's Stremio sign-in, the other one lost what was
// watched and every place on this device.
import assert from "node:assert/strict";
import test from "node:test";
import { act, mount, twoPeople, wait } from "./helpers/two-people.tsx";

const { AuthProvider, useAuth, purgeStremioAccountData } = await import("../src/lib/auth.tsx");
const { writeStremioSession } = await import("../src/lib/stremio-session.ts");
const { addToWatchlist, placeSyncedWatchlist, readLocalEntries } =
  await import("../src/lib/watchlist.ts");
const { isManuallyWatched, setManualWatchedMany } = await import("../src/lib/manual-watched.ts");
const { isMovieWatchedLocal, setMovieWatchedLocal } = await import("../src/lib/movie-watched.ts");
const { isWatchedFlagged, setWatchedFlag } = await import("../src/lib/watched-flag.ts");
const { readResumeMs, saveResumeMs } = await import("../src/lib/resume.ts");
const { clearLocalCw, forgetLocalCw, listLocalCw, saveLocalCw } =
  await import("../src/lib/local-cw.ts");
const { emptyBook, look, readBook } = await import("../src/lib/tv-link/sync.ts");
const { syncLines } = await import("../src/lib/tv-link/sync-lines.ts");
const { takenOffHere } = await import("../src/lib/tv-link/taken-off-here.ts");
type Stores = Parameters<typeof syncLines>[0];
type Book = ReturnType<typeof emptyBook>;

const PEOPLE = "harbor.profiles.v1";
const session = (key: string) => JSON.stringify({ authKey: key, user: { _id: key, email: "" } });

let auth: ReturnType<typeof useAuth>;
function Look() {
  auth = useAuth();
  return null;
}

/** Whose profile is open, as after the app was started again. */
function be(who: string) {
  const state = JSON.parse(localStorage.getItem(PEOPLE)!);
  localStorage.setItem(PEOPLE, JSON.stringify({ ...state, activeId: who }));
  forgetLocalCw();
  window.dispatchEvent(new Event("harbor:active-profile-changed"));
}

/** This person's real watchlist and Continue Watching, as they are synced. */
const lines = (who: string) =>
  syncLines({
    watchlist: readLocalEntries,
    setWatchlist: placeSyncedWatchlist,
    watching: () => listLocalCw(undefined, who),
    saveWatching: (entry) => saveLocalCw(entry, who),
    clearWatching: (id) => clearLocalCw(id, who),
    playing: () => null,
    takenOff: takenOffHere(() => who),
  } as Partial<Stores> as Stores).filter(({ key }) => ["watch|", "watchlist|"].includes(key));

const has = (who: string) => ({
  episode: isManuallyWatched(`tt5${who.length}`, 1, 2),
  film: isMovieWatchedLocal(`tt6${who.length}`),
  title: isWatchedFlagged(`tt7${who.length}`),
  place: readResumeMs(`tt8${who.length}`),
  going: listLocalCw(undefined, who).some(({ id }) => id === `tt8${who.length}`),
  saved: readLocalEntries().some(({ id }) => id === `tt9${who.length}`),
});
const ALL = { episode: true, film: true, title: true, place: 600_000, going: true, saved: true };
const film = (id: string) => ({ id, type: "movie" as const, name: id });

/** What this person has watched, all through the app's own ways to save it. */
function watch(who: string) {
  const n = who.length;
  setManualWatchedMany(`tt5${n}`, [{ season: 1, episode: 2 }], true);
  setMovieWatchedLocal(`tt6${n}`, true);
  setWatchedFlag(`tt7${n}`, true);
  saveResumeMs(`tt8${n}`, 600_000, undefined, undefined, undefined, undefined, undefined, who);
  const place = { ...film(`tt8${n}`), positionMs: 600_000, durationMs: 6_000_000, t: Date.now() };
  saveLocalCw(place, who);
  addToWatchlist(film(`tt9${n}`));
}

const books = new Map<string, Book>();
/** Nobody's other devices may hear that something was taken off. */
function nothingTakenOff(...who: string[]) {
  for (const one of who) {
    be(one);
    const book = readBook(JSON.stringify(books.get(one)));
    look(book, lines(one), Date.now() + 1000);
    const gone = Object.keys(book.items).filter((key) => book.items[key].v === null);
    assert.deepEqual(gone, [], `told as taken off for ${one}`);
  }
}

/** Alex is the main person with a sign-in. The others use it, unless they are in `own`. */
function start(people: string[], { own = [] as string[], kid = false } = {}) {
  twoPeople("Pier");
  const state = JSON.parse(localStorage.getItem(PEOPLE)!);
  const [alex, sam] = state.profiles;
  const others = people.slice(1).map((id) => ({
    ...sam,
    id,
    name: id,
    kid: kid ? sam.kid : null,
    shareStremioWith: own.includes(id) ? null : "alex",
  }));
  localStorage.setItem(PEOPLE, JSON.stringify({ ...state, profiles: [alex, ...others] }));
  for (const id of ["alex", ...own]) writeStremioSession(id, session(`${id}-key`));
  for (const one of people) {
    be(one);
    watch(one);
  }
  for (const one of people) {
    be(one);
    const book = emptyBook();
    look(book, lines(one), Date.now());
    books.set(one, book);
  }
}

async function leave(who: string) {
  be(who);
  const close = await mount(
    <AuthProvider>
      <Look />
    </AuthProvider>,
  );
  await act(async () => auth.signOut());
  await wait();
  await close();
}

for (const [what, people, kid] of [
  ["", ["alex", "sam"], false],
  [" and is a child", ["alex", "sam"], true],
  [" and somebody else uses it too", ["alex", "sam", "robin"], false],
] as const)
  test(`who stops using a sign-in${what} takes nothing from the others`, async () => {
    start([...people], { kid });
    const before = localStorage.getItem("harbor.resume");
    assert.ok(before);
    await leave("sam");
    be("sam");
    assert.deepEqual(
      [
        listLocalCw(undefined, "sam").length,
        readLocalEntries().map(({ id }) => id),
        isMovieWatchedLocal("tt64"),
      ],
      [0, ["tt93"], false],
      "Sam keeps only the title Sam added",
    );
    assert.equal(readResumeMs("tt83"), 0, "Sam's own place is gone");
    for (const one of people.filter((id) => id !== "sam")) {
      be(one);
      assert.deepEqual(has(one), ALL, one);
    }
    nothingTakenOff(...people);
  });

test("the same when the one with the sign-in had signed out before", async () => {
  start(["alex", "sam"]);
  be("alex");
  writeStremioSession("alex", null);
  await leave("sam");
  be("alex");
  assert.deepEqual(has("alex"), ALL);
  nothingTakenOff("alex", "sam");
});

test("the same when the app closes before the sharing has ended", () => {
  start(["alex", "sam"]);
  be("sam");
  purgeStremioAccountData("sam", null);
  assert.equal(JSON.parse(localStorage.getItem(PEOPLE)!).profiles[1].shareStremioWith, "alex");
  nothingTakenOff("alex", "sam");
  be("alex");
  assert.deepEqual(has("alex"), ALL);
});

test("who leaves with an own sign-in takes only what is theirs", async () => {
  // Robin has an account too, and Sam uses the one of Alex, who leaves.
  start(["alex", "sam", "robin"], { own: ["robin"] });
  await leave("alex");
  be("alex");
  assert.deepEqual(
    { ...has("alex"), saved: false },
    { episode: false, film: false, title: false, place: 0, going: false, saved: false },
  );
  be("robin");
  assert.deepEqual(has("robin"), ALL);
  be("sam");
  assert.deepEqual([has("sam").place, has("sam").going], [600_000, true], "Sam's own places");
  nothingTakenOff("alex", "sam", "robin");
});
