// Setup's "Pick a few you love" without a TMDB key takes its titles from Cinemeta.
import assert from "node:assert/strict";
import test from "node:test";
import "./_localstorage-stub.ts";

(globalThis as { location?: unknown }).location = new URL("http://localhost/");
const asked: string[] = [];
globalThis.fetch = (async (input: RequestInfo | URL) => {
  const url = String(input instanceof Request ? input.url : input);
  asked.push(url);
  const name = new URL(url).pathname.replace(/\W+/g, "-");
  return Response.json({
    metas: Array.from({ length: 6 }, (_, at) => ({
      id: `tt-${name}-${at}`,
      type: "movie",
      name: `Film ${at}`,
      poster: at === 5 ? undefined : `https://images.invalid/${name}-${at}.jpg`,
    })),
  });
}) as typeof fetch;

const { loadTitles } = await import("../src/components/onboarding/taste-step.tsx");

test("without a key every tile has a picture, and TMDB is not asked", async () => {
  const titles = await loadTitles("");
  assert.ok(titles.length >= 30, `${titles.length} titles`);
  assert.ok(titles.every((title) => title.poster));
  assert.ok(asked.every((url) => !/themoviedb|tmdb/.test(url)));
});
