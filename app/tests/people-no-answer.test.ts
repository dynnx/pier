import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import "./_localstorage-stub.ts";

// BUG 375: one failed request to TMDB and that person was "nobody" for good.
let down = new Set<string>();
let asked: string[] = [];
const ids = new Map<string, number>();
const idOf = (name: string) => ids.get(name) ?? (ids.set(name, ids.size + 1), ids.size);
globalThis.fetch = (async (input: RequestInfo | URL) => {
  const url = new URL(String(input instanceof Request ? input.url : input));
  const name = url.searchParams.get("query") ?? "";
  asked.push(name);
  if (down.has(name) || down.has("*")) return new Response("no", { status: 401 });
  if (name === "Nobody") return Response.json({ results: [] });
  return Response.json({ results: [{ id: idOf(name), name }] });
}) as typeof fetch;
const AWARDS = new URL("../src/data/awards.json", import.meta.url);
const { OLD_PERSON_NAME_KEY: OLD_NAMES, ...people } =
  await import("../src/lib/providers/tmdb/tmdb-people");
localStorage.setItem(OLD_NAMES, JSON.stringify({ "old friend": 7, "lost before": null }));

const { setBundledAwards } = await import("../src/lib/awards-history");
setBundledAwards(JSON.parse(readFileSync(AWARDS, "utf8")));
const award = await import("../src/lib/awards/award-page");

test("no answer is asked again, a real 'nobody' is kept", async () => {
  down = new Set(["Ann Lee"]);
  assert.equal(await people.tmdbPersonIdByName("k", "Ann Lee"), null);
  assert.equal(people.tmdbPersonIdCached("Ann Lee"), undefined);
  down = new Set();
  assert.ok(await people.tmdbPersonIdByName("k", "Ann Lee"));
  assert.equal(await people.tmdbPersonIdByName("k", "Nobody"), null);
  assert.equal(people.tmdbPersonIdCached("Nobody"), null);
});

test("names lost by an older Pier are asked again, found ones stay", async () => {
  assert.equal(people.tmdbPersonIdCached("Old Friend"), 7);
  assert.equal(people.tmdbPersonIdCached("Lost Before"), undefined);
});

test("an award page with a missing answer is not kept", async () => {
  const full = await award.loadAwardPeople("k", "bafta");
  assert.ok(full.actors.length > 1);
  assert.ok(localStorage.getItem(award.peopleCacheKey("bafta")));

  asked = [];
  await award.loadAwardPeople("k", "bafta");
  assert.deepEqual(asked, [], "a complete page is kept");

  down = new Set(["*"]);
  const none = await award.loadAwardPeople("k", "oscar");
  assert.equal(none.actors.length, 0);
  down = new Set();
  const first = asked.filter(Boolean)[0];
  down.add(first);
  const part = await award.loadAwardPeople("k", "oscar");
  down = new Set();
  const all = await award.loadAwardPeople("k", "oscar");
  assert.equal(all.actors.length, part.actors.length + 1);
});

test("an older saved page is shown while TMDB does not answer", async () => {
  const old = { actors: [{ id: 1, name: "A" }], directors: [], writers: [] };
  localStorage.setItem(award.oldPeopleCacheKey("golden_globe"), JSON.stringify(old));
  down = new Set(["*"]);
  assert.deepEqual(await award.loadAwardPeople("k", "golden_globe"), old);
  down = new Set();
  assert.ok((await award.loadAwardPeople("k", "golden_globe")).actors.length > 1);
  assert.equal(localStorage.getItem(award.oldPeopleCacheKey("golden_globe")), null);
});
