// @ts-expect-error Node test types are intentionally outside the browser-only tsconfig.
import assert from "node:assert/strict";
// @ts-expect-error Node test types are intentionally outside the browser-only tsconfig.
import test from "node:test";
import { getSearchDisplayState } from "../src/lib/search-display-state.ts";
import { normalizeSearchQuery } from "../src/lib/search-query.ts";
import type { SearchResults } from "../src/lib/search.ts";

function results(query: string, tmdbUnavailable = false): SearchResults {
  return {
    query,
    topMatch: null,
    people: [],
    movies: [],
    series: [],
    liveTv: [],
    anime: [],
    manga: [],
    comics: [],
    characters: [],
    addonGroups: [],
    addons: [],
    music: [],
    ebooks: [],
    sports: [],
    intent: null,
    tmdbUnavailable,
  };
}

test("normalizes cache and result comparisons consistently", () => {
  assert.equal(normalizeSearchQuery("  Ｂａｔｍａｎ   "), "batman");
  assert.equal(normalizeSearchQuery("Batman"), normalizeSearchQuery("batman"));

  const state = getSearchDisplayState(results("Batman"), "  batman  ", "done");
  assert.equal(state.currentResults?.query, "Batman");
});

test("does not present a TMDB outage as no matches", () => {
  const state = getSearchDisplayState(results("Batman", true), "batman", "done");

  assert.equal(state.tmdbUnavailable, true);
  assert.equal(state.hasResults, false);
  assert.equal(state.noResults, false);
});

test("shows no matches only after a complete successful search", () => {
  const state = getSearchDisplayState(results("Batman"), "batman", "done");

  assert.equal(state.tmdbUnavailable, false);
  assert.equal(state.noResults, true);
});

test("ignores results for a superseded query", () => {
  const state = getSearchDisplayState(results("Batman"), "superman", "done");
  assert.equal(state.currentResults, null);
  assert.equal(state.hasResults, false);
  assert.equal(state.noResults, false);
});

test("an album, a book or a match on its own is a result", () => {
  for (const list of ["music", "ebooks", "sports"] as const) {
    const found = { ...results("Batman"), [list]: [{}] } as unknown as SearchResults;
    const state = getSearchDisplayState(found, "batman", "done");
    assert.equal(state.hasResults, true, list);
    assert.equal(state.noResults, false, list);
  }
});
