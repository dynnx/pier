// "Watch the anime" on a manga's page: by AniList's number, else by the very same name, never the first hit.
import assert from "node:assert/strict";
import test from "node:test";
import { mangaAdaptation } from "../src/lib/manga/related.ts";

(globalThis as { window?: unknown }).window ??= { location: { hostname: "localhost" } };
const edge = (id: number, title: string) => ({
  relationType: "ADAPTATION",
  node: { id, idMal: null, type: "ANIME", format: "TV", title: { english: title, romaji: null } },
});
const listing = (id: number, english: string, anime: string) => ({
  id,
  title: { english, romaji: null, native: null },
  synonyms: [],
  relations: { edges: [edge(id + 1000, anime)] },
});
const asked: Record<string, unknown>[] = [];
globalThis.fetch = (async (_: unknown, init?: RequestInit) => {
  const { variables } = JSON.parse(String(init?.body));
  asked.push(variables);
  const other = listing(1, "Harbor Lights Gaiden", "Wrong");
  const right = listing(2, "Harbor Lights", "Harbor Lights");
  const media = variables.id
    ? [listing(variables.id, "Renamed", "By number")]
    : variables.s === "Willow"
      ? [other]
      : [other, right];
  return new Response(JSON.stringify({ data: { Page: { media } } }));
}) as never;

test("a source's manga takes the listing of the same name, not the first one", async () =>
  assert.equal((await mangaAdaptation("Harbor  lights!", "src::9"))?.title, "Harbor Lights"));

test("no listing of that name, no anime", async () =>
  assert.equal(await mangaAdaptation("Willow", "src::9"), null));

test("the catalogue's own manga is asked for by its number", async () => {
  assert.equal((await mangaAdaptation("Harbor Lights", "al::77"))?.title, "By number");
  assert.deepEqual(asked.at(-1), { id: 77 });
});
