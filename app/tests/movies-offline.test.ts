import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import "./helpers/picker-dom.tsx";

globalThis.fetch = async () => {
  throw new TypeError("offline");
};
const { movieSpecs } = await import("../src/views/movies/movie-specs.ts");
const { showSpecs } = await import("../src/views/shows/show-specs.ts");

/** The page says it could not load, and tries again, only when no row came from the internet. */
test("without a connection only the rows that come with Pier count as loaded", async () => {
  const loaded = async (specs: any[]) => {
    const pages = await Promise.all(specs.map((spec) => spec.fetcher(1).catch(() => [])));
    return specs.filter((_, i) => pages[i].length > 0);
  };
  const movies = await loaded(movieSpecs("key", "US"));
  assert.deepEqual(
    movies.map((spec) => spec.key),
    ["black-and-white"],
  );
  assert.ok(movies.every((spec) => spec.builtIn));
  assert.deepEqual(await loaded(showSpecs("key")), []);
  const page = readFileSync(new URL("../src/views/movies.tsx", import.meta.url), "utf8");
  assert.match(page, /return !spec\.builtIn;/);
});
