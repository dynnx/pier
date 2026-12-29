import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import "./_localstorage-stub.ts";

const roster = (activeId: string) =>
  localStorage.setItem(
    "harbor.profiles.v1",
    JSON.stringify({
      activeId,
      profiles: [{ id: "p_main_one", isPrimary: true }, { id: "p_kid_two" }],
    }),
  );
let copy = 0;
/** A fresh copy of the module, as after a restart. */
const start = () => import(`../src/lib/search-recent.ts?start=${++copy}`);

beforeEach(() => localStorage.clear());

test("one profile's searches are not shown to another", async () => {
  roster("p_main_one");
  const recent = await start();
  recent.rememberSearch("heat");
  roster("p_kid_two");
  assert.deepEqual(recent.recentSearches(), []);
  recent.rememberSearch("bluey");
  roster("p_main_one");
  assert.deepEqual(recent.recentSearches(), ["heat"]);
  const again = await start();
  assert.deepEqual(again.recentSearches(), ["heat"]);
  roster("p_kid_two");
  assert.deepEqual(again.recentSearches(), ["bluey"]);
});

test("the list everyone shared goes to the main profile only, and stays cleared", async () => {
  localStorage.setItem("harbor.search.recent", '["dune","heat"]');
  roster("p_kid_two");
  const recent = await start();
  assert.deepEqual(recent.recentSearches(), []);
  roster("p_main_one");
  assert.deepEqual(recent.recentSearches(), ["dune", "heat"]);
  recent.forgetSearches();
  assert.deepEqual((await start()).recentSearches(), []);
});

test("the newest search comes first, once, and links are left out", async () => {
  roster("p_main_one");
  const recent = await start();
  for (let i = 0; i < 10; i++) recent.rememberSearch(`film ${i}`);
  recent.rememberSearch(" FILM 5 ");
  recent.rememberSearch(`magnet:?xt=urn:btih:${"a".repeat(40)}`);
  const list = recent.recentSearches();
  assert.equal(list.length, 8);
  assert.equal(list[0], "FILM 5");
  assert.ok(!list.includes("film 5"));
  assert.ok(!recent.forgetSearch("film 9").includes("film 9"));
});
