// "What are you into?" is Pier's own menu: what is not chosen is hidden, and nothing else changes.
import assert from "node:assert/strict";
import test from "node:test";
import "./_localstorage-stub.ts";

const { FIRST_INTERESTS, INTERESTS, interestsOf, navWithInterests, touchedNav } = await import(
  "../src/lib/first-run/interests.ts"
);
const plain = { order: [], hidden: [], renamed: {} };

test("only what was offered and not chosen is hidden", () => {
  const offered = INTERESTS.filter((id) => id !== "games");
  const nav = navWithInterests({ ...plain, hidden: ["calendar", "anime"] }, offered, ["anime", "movies"]);
  assert.deepEqual([...nav.hidden].sort(), ["calendar", "ebook", "live", "manga", "music", "shows", "sports"]);
  assert.ok(!nav.hidden.includes("games"), "not offered here, so not touched");
});

test("chosen again, it comes back, with its place and its name", () => {
  const was = { order: ["movies", "home"], hidden: ["manga", "movies"], renamed: { movies: "Films" } };
  const nav = navWithInterests(was, INTERESTS, ["movies", "manga"]);
  assert.deepEqual(nav.order, was.order);
  assert.deepEqual(nav.renamed, was.renamed);
  assert.ok(!nav.hidden.includes("movies") && !nav.hidden.includes("manga"));
  assert.deepEqual(was.hidden, ["manga", "movies"], "what was there is not changed in place");
});

test("a new Pier starts with three; a menu somebody made keeps what it shows", () => {
  assert.equal(touchedNav(plain), false);
  assert.deepEqual(interestsOf(plain, INTERESTS, false), FIRST_INTERESTS);
  assert.deepEqual(interestsOf(plain, INTERESTS, true), INTERESTS, "setup run again: all of it is there now");
  const own = { ...plain, hidden: ["anime", "sports", "games", "music"] };
  assert.equal(touchedNav(own), true);
  assert.deepEqual(interestsOf(own, INTERESTS, false), ["movies", "shows", "manga", "ebook", "live"]);
});
