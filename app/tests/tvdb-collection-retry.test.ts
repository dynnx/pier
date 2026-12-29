import assert from "node:assert/strict";
import test from "node:test";
import "./_localstorage-stub.ts";

// BUG 443: a TheTVDB collection that failed once stayed "Couldn't load" until a restart.
let answer: () => Response = () => new Response("", { status: 503 });
let asked = 0;
globalThis.fetch = (async () => {
  asked += 1;
  return answer();
}) as typeof fetch;
const tvdb = await import("../src/lib/providers/tvdb-collections.ts");

const failures: [string, () => Response][] = [
  ["the server is busy", () => new Response("", { status: 503 })],
  [
    "there is no connection",
    () => {
      throw new TypeError("no internet");
    },
  ],
];
failures.forEach(([why, fail], n) =>
  test(`when ${why} it is asked for again`, async () => {
    answer = fail;
    assert.equal(await tvdb.fetchTvdbCollection(n + 1), null);
    assert.equal(await tvdb.fetchTvdbEntity("movie", n + 1), null);
    assert.equal(await tvdb.searchTvdbCollectionsOrNull(`alien ${n}`), null);
    answer = () =>
      Response.json({ data: { id: n + 1, name: "Alien", entities: [{ movieId: n + 1 }] } });
    assert.equal((await tvdb.fetchTvdbCollection(n + 1))?.entries.length, 1);
    assert.equal((await tvdb.fetchTvdbEntity("movie", n + 1))?.name, "Alien");
    answer = () => Response.json({ data: [{ tvdb_id: "7", name: "Alien" }] });
    assert.equal((await tvdb.searchTvdbCollectionsOrNull(`alien ${n}`))?.length, 1);
  }),
);

test("one that doesn't exist is remembered, and a search without a hit is an answer", async () => {
  answer = () => new Response("", { status: 404 });
  assert.equal(await tvdb.fetchTvdbCollection(90), null);
  asked = 0;
  assert.equal(await tvdb.fetchTvdbCollection(90), null);
  assert.equal(asked, 0);
  answer = () => Response.json({ data: null });
  assert.deepEqual(await tvdb.searchTvdbCollectionsOrNull("nothing"), []);
});
