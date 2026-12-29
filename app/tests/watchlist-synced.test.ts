import assert from "node:assert/strict";
import test from "node:test";
import "./_localstorage-stub.ts";

(globalThis as { location?: unknown }).location ??= { hostname: "localhost" };
const asked: string[] = [];
globalThis.fetch = (async (input: RequestInfo | URL) => {
  asked.push(String(input));
  return new Response(JSON.stringify({ result: [] }), { status: 200 });
}) as typeof fetch;

localStorage.setItem(
  "harbor.profiles.v1",
  JSON.stringify({ activeId: "p1", profiles: [{ id: "p1", isPrimary: true }] }),
);
localStorage.setItem("harbor.auth.p1", JSON.stringify({ authKey: "made-up", user: { _id: "u1" } }));

const {
  placeSyncedWatchlist,
  readLocalEntries,
  setWatchlistAggregate,
  subscribeWatchlist,
  toggleWatchlist,
  watchlistHas,
} = await import("../src/lib/watchlist");
const settled = () => new Promise((done) => setTimeout(done, 50));
const here = () => readLocalEntries().map((entry) => entry.id);

test("a choice made here still goes to Stremio", async () => {
  toggleWatchlist({ id: "tt9", type: "movie", name: "Nine" });
  await settled();
  assert.ok(
    asked.some((url) => url.includes("strem.io")),
    `this pretend account is really signed in: ${asked}`,
  );
  toggleWatchlist({ id: "tt9", type: "movie", name: "Nine" });
  await settled();
});

test("what another device put on or took off is kept here and told to no service", async () => {
  asked.length = 0;
  let told = 0;
  const stop = subscribeWatchlist(() => void told++);
  placeSyncedWatchlist({ id: "tt1", type: "series", name: "One" }, true);
  placeSyncedWatchlist({ id: "tt1", type: "series", name: "One" }, true);
  assert.equal(told, 1);
  assert.deepEqual(here(), ["tt1"]);
  assert.equal(readLocalEntries()[0].type, "series");
  placeSyncedWatchlist({ id: "tt1", name: "" }, false);
  assert.deepEqual(here(), []);
  stop();
  await settled();
  assert.deepEqual(asked, []);
  assert.equal(localStorage.getItem("harbor.stremio.write-queue.v1"), null);
});

test("a title that Stremio has already is added here too, not taken off there", async () => {
  asked.length = 0;
  setWatchlistAggregate(["tt2"]);
  placeSyncedWatchlist({ id: "tt2", type: "movie", name: "Two" }, true);
  assert.deepEqual(here(), ["tt2"]);
  assert.equal(watchlistHas("tt2"), true);
  await settled();
  assert.deepEqual(asked, []);
});

test("a title goes under every name it is kept under here", () => {
  placeSyncedWatchlist({ id: "tmdb:movie:3", type: "movie", name: "Three", imdbId: "tt3" }, true);
  placeSyncedWatchlist({ id: "tt3", type: "movie", name: "Three" }, true);
  placeSyncedWatchlist({ id: "tt3", name: "" }, false);
  assert.equal(here().includes("tmdb:movie:3"), false);
});
