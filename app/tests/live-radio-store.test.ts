import "./_localstorage-stub.ts";
import assert from "node:assert/strict";
import test from "node:test";
import type { Json, SyncItems } from "../src/lib/tv-link/sync";
import type { Station } from "../src/lib/live-radio/stations";

let clock = 1_800_000_000_000;
Date.now = () => clock;
const open = (activeId: string) =>
  localStorage.setItem(
    "harbor.profiles.v1",
    JSON.stringify({ activeId, profiles: [{ id: "p1", isPrimary: true }, { id: "p2" }] }),
  );
open("p1");

const store = await import("../src/lib/live-radio/store");
const { ownShelf } = await import("../src/lib/tv-link/own-store");
const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const station = (n: number): Station => ({
  id: uuid(n),
  name: `Harbor FM ${n}`,
  url: `https://stream.example/${n}`,
  logo: `https://stream.example/${n}.png`,
  country: "DE",
  language: "german",
  tags: ["jazz"],
});
const file: SyncItems = {};
const round = () => {
  clock += 1000;
  const news = ownShelf.round(file, clock);
  Object.assign(file, news);
  return Object.keys(news);
};
const elsewhere = (key: string, v: Json) => {
  clock += 1000;
  file[key] = { at: clock, v };
};
const favorites = () => store.favoriteStations().map((one) => one.id);

test("a favorite travels by its id, without an address", () => {
  assert.ok(store.toggleStationFavorite(station(1)));
  assert.deepEqual(round(), [`radio|${uuid(1)}`]);
  assert.deepEqual(file[`radio|${uuid(1)}`].v, {
    name: "Harbor FM 1",
    country: "DE",
    language: "german",
    tags: ["jazz"],
  });
  assert.doesNotMatch(JSON.stringify(file), /:\/\//);
  assert.deepEqual(round(), []);
});

test("one from another device comes in and gets its address later", () => {
  elsewhere(`radio|${uuid(2)}`, { name: "North Pier", country: "NO", language: "", tags: [] });
  assert.deepEqual(round(), []);
  assert.deepEqual(favorites(), [uuid(2), uuid(1)]);
  assert.equal(store.favoriteStations()[0].url, "");
  store.refreshSavedStations([{ ...station(2), name: "North Pier (new name)" }]);
  assert.equal(store.favoriteStations()[0].url, "https://stream.example/2");
  assert.equal(store.favoriteStations()[0].name, "North Pier");
  assert.deepEqual(round(), [], "what the directory says is no change of the person");
});

test("taken off here and there", () => {
  clock += 1000;
  store.toggleStationFavorite(station(1));
  assert.deepEqual(round(), [`radio|${uuid(1)}`]);
  assert.equal(file[`radio|${uuid(1)}`].v, null);
  elsewhere(`radio|${uuid(2)}`, null);
  round();
  assert.deepEqual(favorites(), []);
  assert.deepEqual(round(), []);
});

test("nonsense from the file changes nothing", () => {
  elsewhere("radio|https://evil.example", { name: "x" });
  elsewhere(`radio|${uuid(3)}`, { name: "" });
  elsewhere(`radio|${uuid(4)}`, "x");
  round();
  assert.deepEqual(favorites(), []);
});

test("a store that can't be read is neither synced as empty nor written over", () => {
  store.toggleStationFavorite(station(5));
  round();
  localStorage.setItem("harbor.radio.favorites.v1.p1", "{broken");
  assert.deepEqual(round(), []);
  assert.ok(file[`radio|${uuid(5)}`].v);
  assert.equal(store.toggleStationFavorite(station(6)), false);
  assert.equal(localStorage.getItem("harbor.radio.favorites.v1.p1"), "{broken");
  localStorage.removeItem("harbor.radio.favorites.v1.p1");
});

test("everybody has their own, and what was played stays here", () => {
  store.rememberStation(station(1));
  store.rememberStation(station(2));
  store.rememberStation(station(1));
  assert.deepEqual(
    store.recentStations().map((one) => one.id),
    [uuid(1), uuid(2)],
  );
  for (let n = 10; n < 60; n++) store.rememberStation(station(n));
  assert.equal(store.recentStations().length, 24);
  round();
  assert.ok(!(`radio|${uuid(10)}` in file));
  open("p2");
  assert.deepEqual(store.recentStations(), []);
  assert.deepEqual(store.favoriteStations(), []);
});

test("a play is counted unless that was switched off", () => {
  assert.equal(store.countsPlays(), true);
  store.setCountsPlays(false);
  assert.equal(store.countsPlays(), false);
  store.setCountsPlays(true);
  assert.equal(store.countsPlays(), true);
});
