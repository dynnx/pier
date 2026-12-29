// The wall under "Pick a few you love": mostly anime first, there without internet too.
import assert from "node:assert/strict";
import test from "node:test";
import "./_localstorage-stub.ts";

(globalThis as { location?: unknown }).location = new URL("http://localhost/");
let online = false;
const asked: string[] = [];
globalThis.fetch = (async (input: RequestInfo | URL) => {
  const url = String(input instanceof Request ? input.url : input);
  asked.push(url);
  if (!online) throw new Error("offline");
  const drawn = /genre=Animation/.test(url);
  const type = /\/movie\//.test(url) ? "movie" : "series";
  return Response.json({
    metas: [1, 2, 3, 4].map((n) => ({
      id: `${type}-${drawn ? "a" : "p"}${n}`,
      type,
      name: `${type} ${drawn ? "drawn" : "played"} ${n}`,
      poster: "https://images.invalid/p.jpg",
      genres: [drawn ? "Animation" : "Drama"],
      country: n === 4 ? "United States" : "Japan",
    })),
  });
}) as typeof fetch;

const { KNOWN_TITLES, addTitles, findTitles, popularTitles } = await import(
  "../src/lib/first-run/taste-titles.ts"
);

const FIRST = "Attack on Titan";

test("Attack on Titan first, then mostly anime, each once and with a kind", () => {
  assert.equal(KNOWN_TITLES[0].name, FIRST);
  const top = KNOWN_TITLES.slice(0, 18);
  assert.ok(top.filter((m) => m.kind === "anime").length > top.length / 2);
  assert.ok(top.some((m) => m.kind === "series") && top.some((m) => m.kind === "movie"));
  assert.equal(new Set(KNOWN_TITLES.map((m) => m.id)).size, KNOWN_TITLES.length);
  assert.ok(KNOWN_TITLES.every((m) => /^tt\d+$/.test(m.id) && m.name && m.poster));
});

test("offline nothing is added and nothing breaks", async () => {
  online = false;
  assert.deepEqual(await popularTitles(""), []);
  assert.deepEqual(await findTitles("frieren", new AbortController().signal), []);
});

test("what is popular now comes after them, with its kind and without a key's service", async () => {
  online = true;
  asked.length = 0;
  const all = addTitles(KNOWN_TITLES, await popularTitles(""));
  assert.equal(all[0].name, FIRST);
  assert.ok(all.length > KNOWN_TITLES.length);
  assert.equal(all.find((m) => m.id === "series-a1")?.kind, "anime");
  assert.equal(all.find((m) => m.id === "series-a4")?.kind, "series");
  assert.equal(all.find((m) => m.id === "movie-p1")?.kind, "movie");
  assert.ok(asked.every((url) => !/tmdb|themoviedb/.test(url)));
});

test("the same title under another id or a longer name is not there twice", () => {
  const known = KNOWN_TITLES.find((m) => m.name === "Frieren")!;
  const more = ["Frieren: Beyond Journey's End", "FRIEREN", "Quite New"].map((name, i) => ({
    ...known,
    id: `tmdb:tv:${i}`,
    name,
  }));
  const all = addTitles(KNOWN_TITLES, more);
  assert.equal(all.length, KNOWN_TITLES.length + 1);
  assert.equal(all.at(-1)!.name, "Quite New");
});
