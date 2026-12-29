import test from "node:test";
import assert from "node:assert/strict";
import { prependMusicSearch } from "../src/lib/music/search-history.ts";

test("recent music searches move repeat selections to the front and keep twelve entries", () => {
  const entries = Array.from({ length: 12 }, (_, index) => ({
    id: String(index),
    query: `Search ${index}`,
  }));
  const repeated = prependMusicSearch(entries, entries[8]);
  assert.equal(repeated.length, 12);
  assert.equal(repeated[0].id, "8");
  assert.equal(repeated.filter((entry) => entry.id === "8").length, 1);
  const added = prependMusicSearch(entries, { id: "new", query: "Kevin Gates" });
  assert.equal(added.length, 12);
  assert.equal(added.at(-1)?.id, "10");
});

test("a music search is only shown to the profile that made it", async () => {
  const values = new Map<string, string>();
  Object.assign(globalThis, {
    localStorage: {
      getItem: (key: string) => values.get(key) ?? null,
      setItem: (key: string, value: string) => void values.set(key, value),
      removeItem: (key: string) => void values.delete(key),
    },
  });
  const use = (activeId: string) =>
    values.set(
      "harbor.profiles.v1",
      JSON.stringify({ activeId, profiles: [{ id: "parent", isPrimary: true }, { id: "child" }] }),
    );
  values.set(
    "harbor.music.search-history.v1",
    JSON.stringify([{ id: "query::old", query: "old", scope: null }]),
  );
  const { musicSearches, rememberMusicSearch } = await import("../src/lib/music/search-history.ts");
  const seen = () => musicSearches().map((entry) => entry.query);
  use("child");
  assert.deepEqual(seen(), []);
  rememberMusicSearch("a song for the child", null);
  use("parent");
  assert.deepEqual(seen(), ["old"], "the shared list goes to the main profile");
  rememberMusicSearch("a present", null);
  assert.deepEqual(seen(), ["a present", "old"]);
  use("child");
  assert.deepEqual(seen(), ["a song for the child"]);
  assert.equal(musicSearches(), musicSearches());
});
