import assert from "node:assert/strict";
import test from "node:test";
import { act, mount, open, twoPeople, wait } from "./helpers/two-people.tsx";

const { AuthProvider, useAuth } = await import("../src/lib/auth.tsx");
const { StremioCard } = await import("../src/views/settings/account/stremio-card.tsx");
const { libraryWithRemovals } = await import("../src/lib/stremio-removals.ts");
const { writeStremioSession, STREMIO_SYNCED_EVENT } = await import("../src/lib/stremio-session.ts");
const { addToWatchlist, readLocalEntries } = await import("../src/lib/watchlist.ts");

/** A pretend Stremio: which account each key belongs to, and what the first one has. */
const ACCOUNTS: Record<string, string> = { "old-key": "acc1", "other-key": "acc2" };
const at = "2026-12-01T00:00:00.000Z";
const THERE = ["tt0000001", "tt0000002"].map((_id) => ({
  _id,
  _mtime: at,
  removed: false,
  temp: false,
}));
globalThis.fetch = window.fetch = async (url, init) => {
  const { authKey } = JSON.parse(String(init?.body ?? "{}"));
  const path = String(url).split("/").pop();
  if (path === "getUser") return Response.json({ result: { _id: ACCOUNTS[authKey], email: "" } });
  if (path === "datastoreMeta") return Response.json({ result: THERE.map(({ _id }) => [_id, at]) });
  if (path === "datastoreGet") return Response.json({ result: THERE });
  return Response.json({ error: { message: "not here" } });
};

let auth: ReturnType<typeof useAuth>;
function Look() {
  auth = useAuth();
  return null;
}
const asked: string[] = [];
let answer = true;
window.confirm = (text) => {
  asked.push(String(text));
  return answer;
};

/** Alex, signed in, with two titles Stremio has as well and one it never had. */
async function start({ heard = true } = {}) {
  asked.length = 0;
  answer = true;
  twoPeople("Pier");
  const session = { authKey: "old-key", user: { _id: "acc1", email: "a@example.com" } };
  writeStremioSession("alex", JSON.stringify(session));
  const close = await mount(
    <AuthProvider>
      <Look />
      <StremioCard />
    </AuthProvider>,
  );
  addToWatchlist({ id: "tt0000001", type: "movie", name: "One" });
  // The same title under its other name.
  addToWatchlist({ id: "tmdb:movie:2", type: "movie", name: "Two", imdbId: "tt0000002" });
  addToWatchlist({ id: "tt0000003", type: "movie", name: "Only here" });
  if (heard) await libraryWithRemovals("old-key");
  return close;
}
const left = () => readLocalEntries().map(({ name }) => name);
const pressSignOut = async () => {
  const buttons = [...document.querySelectorAll("button")];
  await act(async () => buttons.find((one) => one.textContent === "Sign out")!.click());
  await wait();
};

test("signing out asks first, and keeps the titles that are only here", async () => {
  const close = await start();
  try {
    answer = false;
    await pressSignOut();
    assert.equal(auth.authKey, "old-key", "nothing happens on a no");
    assert.equal(left().length, 3);
    assert.match(asked[0], /only on this device are removed/);
    answer = true;
    await pressSignOut();
    assert.equal(auth.authKey, null);
    assert.deepEqual(left(), ["Only here"]);
  } finally {
    await close();
  }
});

test("another account asks first, and keeps the titles that are only here", async () => {
  const close = await start();
  try {
    answer = false;
    await act(() => assert.rejects(auth.signInWithKey("other-key"), /still signed in/));
    assert.equal(auth.authKey, "old-key");
    assert.equal(left().length, 3);
    answer = true;
    await act(() => auth.signInWithKey("other-key"));
    await wait();
    assert.equal(auth.user?._id, "acc2");
    assert.deepEqual(left(), ["Only here"]);
    assert.equal(asked.length, 2);
  } finally {
    await close();
  }
});

test("an account that came from another device takes over without a question", async () => {
  const close = await start();
  try {
    const detail = { profile: "alex", authKey: "other-key" };
    await act(async () => window.dispatchEvent(new CustomEvent(STREMIO_SYNCED_EVENT, { detail })));
    await wait();
    assert.equal(auth.user?._id, "acc2");
    assert.deepEqual(left(), ["Only here"]);
    assert.equal(asked.length, 0);
  } finally {
    await close();
  }
});

test("all of them stay when Stremio never said what it has", async () => {
  const close = await start({ heard: false });
  try {
    await pressSignOut();
    assert.equal(auth.authKey, null);
    assert.equal(left().length, 3);
  } finally {
    await close();
  }
});

test("who shares a sign-in is told that the shared list stays with the other one", async () => {
  await (
    await start()
  )();
  const state = JSON.parse(localStorage.getItem("harbor.profiles.v1")!);
  Object.assign(state.profiles[1], { kid: null, shareStremioWith: "alex" });
  localStorage.setItem("harbor.profiles.v1", JSON.stringify({ ...state, activeId: "sam" }));
  const own = JSON.stringify([{ id: "tt0000009", type: "movie", name: "Sam's own" }]);
  localStorage.setItem("harbor.watchlist.v1.sam", own);
  const alex = localStorage.getItem("harbor.watchlist.v1.alex");
  const close = await mount(
    <AuthProvider>
      <Look />
      <StremioCard />
    </AuthProvider>,
  );
  try {
    assert.equal(left().length, 3, "Alex's list, which Sam shares");
    await pressSignOut();
    assert.match(asked[0], /goes back to its own watchlist/);
    assert.doesNotMatch(asked[0], /stay on your watchlist/);
    assert.deepEqual(left(), ["Sam's own"]);
    assert.equal(localStorage.getItem("harbor.watchlist.v1.alex"), alex);
  } finally {
    await close();
  }
});

test("a title added while the storage is full stays too, and nobody else sees it", async () => {
  const close = await start();
  const store = Object.getPrototypeOf(localStorage);
  const setItem = store.setItem;
  try {
    let full = true;
    store.setItem = function (key: string, value: string) {
      if (full && key.startsWith("harbor.watchlist.v1"))
        throw new DOMException("full", "QuotaExceededError");
      setItem.call(this, key, value);
    };
    addToWatchlist({ id: "tt0000004", type: "movie", name: "Only in memory" });
    const state = localStorage.getItem("harbor.profiles.v1")!;
    localStorage.setItem(
      "harbor.profiles.v1",
      state.replace('"activeId":"alex"', '"activeId":"sam"'),
    );
    assert.deepEqual(left(), []);
    localStorage.setItem("harbor.profiles.v1", state);
    await pressSignOut();
    assert.deepEqual(left(), ["Only here", "Only in memory"]);
    full = false;
    addToWatchlist({ id: "tt0000005", type: "movie", name: "Room again" });
    assert.match(localStorage.getItem("harbor.watchlist.v1.alex")!, /Only in memory.*Room again/);
  } finally {
    store.setItem = setItem;
    await close();
  }
});

test("a title added with the storage full stays with its owner after the sharing ends", async () => {
  await (
    await start()
  )();
  const state = JSON.parse(localStorage.getItem("harbor.profiles.v1")!);
  Object.assign(state.profiles[1], { kid: null, shareStremioWith: "alex" });
  localStorage.setItem("harbor.profiles.v1", JSON.stringify({ ...state, activeId: "sam" }));
  const close = await mount(
    <AuthProvider>
      <Look />
      <StremioCard />
    </AuthProvider>,
  );
  const store = Object.getPrototypeOf(localStorage);
  const setItem = store.setItem;
  try {
    store.setItem = function (key: string, value: string) {
      if (key.startsWith("harbor.watchlist.v1"))
        throw new DOMException("full", "QuotaExceededError");
      setItem.call(this, key, value);
    };
    addToWatchlist({ id: "tt0000004", type: "movie", name: "Only in memory" });
    await pressSignOut();
    assert.deepEqual(left(), ["Only in memory"], "Sam keeps only what Sam added");
    await open("Alex");
    assert.deepEqual(left(), ["One", "Two", "Only here", "Only in memory"]);
  } finally {
    store.setItem = setItem;
    await close();
  }
});

test("everyone else is told what they were told before", async () => {
  const today =
    "Sign out of Stremio?\n\nTitles that are only on this device stay on your watchlist. Places and watched marks that are only on this device are removed.";
  const close = await start();
  try {
    answer = false;
    await pressSignOut();
    // Also who lends a sign-in, and who borrowed from somebody that is gone.
    const before = localStorage.getItem("harbor.profiles.v1")!;
    const lends = JSON.parse(before);
    Object.assign(lends.profiles[1], { kid: null, shareStremioWith: "alex" });
    localStorage.setItem("harbor.profiles.v1", JSON.stringify(lends));
    await pressSignOut();
    const alone = JSON.parse(before);
    alone.profiles[0].shareStremioWith = "nobody";
    localStorage.setItem("harbor.profiles.v1", JSON.stringify(alone));
    await pressSignOut();
    assert.deepEqual(asked, [today, today, today]);
    localStorage.setItem("harbor.profiles.v1", before);
    await act(() => assert.rejects(auth.signInWithKey("other-key"), /still signed in/));
    assert.ok(asked[3].endsWith(today.split("\n\n")[1]), asked[3]);
  } finally {
    await close();
  }
});
