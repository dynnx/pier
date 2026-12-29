import "./_indexeddb-stub.ts";
import assert from "node:assert/strict";
import test from "node:test";
import {
  canGoBack,
  flushMet,
  forgetMet,
  journeyOf,
  metCounts,
  noteMet,
  swapMet,
  type MetPlace,
} from "../src/lib/subling/met.ts";

const film = (id: string, name = id): MetPlace => ({
  kind: "video",
  title: { id, type: "movie", name },
});
const episode = (id: string, season: number, number: number): MetPlace => ({
  kind: "video",
  title: { id, type: "series", name: id },
  episode: { season, episode: number },
});
const line = (pos: number, text: string, at: number) => ({
  pos,
  text,
  at,
  words: text.split(" ").map((w) => [w.toLowerCase(), w] as [string, string]),
});

test("a word's journey is every place in the order it was met, with its line and moment", async () => {
  noteMet("a", "fr", episode("tt1", 1, 2), line(30, "la Maison bleue", 2000));
  noteMet("a", "fr", film("tt2"), line(90, "une maison", 1000));
  noteMet("a", "fr", film("tt2"), line(95, "encore une maison", 1500));
  await flushMet();
  const found = await journeyOf("a", "fr", ["maison"]);
  assert.deepEqual(
    found.map((m) => [m.place.kind === "video" && m.place.title.id, m.pos, m.text, m.spelling]),
    [
      ["tt2", 90, "une maison", "maison"],
      ["tt1", 30, "la Maison bleue", "Maison"],
    ],
  );
});

test("watched again, the first meeting stays and new words of the place come in", async () => {
  noteMet("b", "fr", film("tt3"), line(5, "bonjour", 100));
  await flushMet();
  noteMet("b", "fr", film("tt3"), line(5, "bonjour", 9000));
  noteMet("b", "fr", film("tt3"), line(8, "bonjour madame", 9001));
  await flushMet();
  assert.deepEqual(
    (await journeyOf("b", "fr", ["bonjour"])).map((m) => m.at),
    [100],
  );
  assert.deepEqual(
    (await journeyOf("b", "fr", ["madame"])).map((m) => m.text),
    ["bonjour madame"],
  );
});

test("profiles, languages and words named like code stay apart", async () => {
  noteMet("c", "en", film("tt4"), line(1, "constructor __proto__", 1));
  noteMet("d", "en", film("tt4"), line(1, "other", 1));
  await flushMet();
  assert.equal((await journeyOf("c", "en", ["constructor"])).length, 1);
  assert.equal((await journeyOf("c", "en", ["__proto__"])).length, 1);
  assert.equal((await journeyOf("c", "en", ["tostring", "other"])).length, 0);
  assert.equal((await journeyOf("c", "fr", ["constructor"])).length, 0);
});

test("a saved word counts the places of all its forms", async () => {
  noteMet("e", "fr", film("tt5"), line(1, "vais", 1));
  noteMet("e", "fr", film("tt6"), line(1, "allons vais", 2));
  await flushMet();
  const forms = (word: string) => (word === "aller" ? ["aller", "vais", "allons"] : [word]);
  assert.deepEqual(await metCounts("e", "fr", ["aller", "vais", "nuit"], forms), {
    aller: 2,
    vais: 2,
  });
  // Counted again once more was met.
  noteMet("e", "fr", film("tt7"), line(1, "vais", 3));
  assert.deepEqual(await metCounts("e", "fr", ["aller"], forms), { aller: 3 });
  await forgetMet("e");
  assert.deepEqual(await metCounts("e", "fr", ["aller"], forms), {});
});

test("only so many places are kept: the ones seen longest ago go first", async () => {
  for (let i = 0; i < 405; i++) noteMet("f", "fr", film(`tt9${i}`), line(1, "oui", i + 1));
  await flushMet();
  const left = await journeyOf("f", "fr", ["oui"]);
  assert.equal(left.length, 400);
  assert.equal(left[0].at, 6);
});

test("a deleted profile takes its journey along, a swapped Nuvio place keeps its own", async () => {
  noteMet("nuvio-1@x", "fr", film("tt7"), line(1, "un", 1));
  noteMet("nuvio-3@x", "fr", film("tt7"), line(1, "trois", 1));
  noteMet("nuvio-31", "fr", film("tt7"), line(1, "autre", 1));
  await flushMet();
  noteMet("nuvio-3@y", "fr", film("tt7"), line(1, "autre", 1));
  await swapMet("nuvio-1@x", "nuvio-3@x");
  assert.equal((await journeyOf("nuvio-3@x", "fr", ["un"])).length, 1);
  assert.equal((await journeyOf("nuvio-1@x", "fr", ["trois"])).length, 1);
  // Waiting lines go too.
  noteMet("nuvio-3@x", "fr", film("tt8"), line(1, "un", 2));
  await forgetMet("nuvio-3@x");
  await flushMet();
  assert.equal((await journeyOf("nuvio-3@x", "fr", ["un"])).length, 0);
  assert.equal((await journeyOf("nuvio-31", "fr", ["autre"])).length, 1);
  assert.equal((await journeyOf("nuvio-3@y", "fr", ["autre"])).length, 1, "another account");
});

test("a press goes back only where the source can be found again", () => {
  assert.equal(canGoBack(film("tt1")), true);
  assert.equal(canGoBack(film("tmdb:movie:5")), true);
  assert.equal(canGoBack(film("local:abc")), false);
  assert.equal(canGoBack(film("vod:site:1")), false);
  const book = { id: "b", title: "B" };
  assert.equal(canGoBack({ kind: "book", book, chapter: { id: "1" } }), true);
});
