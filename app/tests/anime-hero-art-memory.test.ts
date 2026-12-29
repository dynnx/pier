// BUG 993: Home's banner and the Anime page share one memory of wide pictures. A lookup that failed
// left the small poster in it for both, and a search by name alone could bring a remake's picture.
import assert from "node:assert/strict";
import test, { beforeEach } from "node:test";
import "./helpers/picker-dom.tsx";
import type { Meta } from "../src/lib/cinemeta.ts";

type Show = { id: number; name: string; first_air_date: string; popularity: number };
const BASKET_2001 = {
  id: 2001,
  name: "Fruits Basket",
  first_air_date: "2001-07-05",
  popularity: 10,
};
const BASKET_2019 = {
  id: 2019,
  name: "Fruits Basket",
  first_air_date: "2019-04-06",
  popularity: 90,
};

let online = false;
let shows: Show[] = [];
beforeEach(() => {
  online = true;
  shows = [BASKET_2019, BASKET_2001];
});
globalThis.fetch = window.fetch = (async (input: string | URL | Request) => {
  const url = String(input instanceof Request ? input.url : input);
  if (url === "/anime-hero-art.json") return new Response("{}");
  if (!online || !url.includes("themoviedb")) throw new TypeError("Failed to fetch");
  const show = /tv\/(\d+)\/images/.exec(url)?.[1];
  if (show) return Response.json({ backdrops: [{ file_path: `/${show}.jpg` }], logos: [] });
  if (!url.includes("search/tv")) return Response.json({ results: [] });
  const year = /first_air_date_year=(\d+)/.exec(url)?.[1] ?? "";
  const results = shows
    .filter((s) => s.first_air_date.startsWith(year))
    .map((s) => ({ ...s, original_language: "ja", genre_ids: [16], origin_country: ["JP"] }));
  return Response.json({ results });
}) as typeof fetch;

const { resolveHeroArt } = await import("../src/lib/anime-backdrop.ts");
const { wideArt } = await import("../src/views/home/studio/hero-art.ts");

const POSTER = "https://example.test/poster.jpg";
const OTHER = "https://example.test/wide.jpg";
let made = 999_000_000;
const saved = (name = "Made up"): Meta => ({
  id: `mal:${(made += 1)}`,
  type: "series",
  name,
  poster: POSTER,
});
const picture = (id: number) => `https://image.tmdb.org/t/p/original/${id}.jpg`;

test("a lookup that found nothing leaves no poster behind for the other pages", async () => {
  online = false;
  const title = saved();
  assert.equal((await resolveHeroArt("", title)).background, POSTER);
  assert.equal((await resolveHeroArt("", { ...title, background: OTHER })).background, OTHER);
});

test("two pages that ask at once each fall back to their own picture", async () => {
  online = false;
  const title = saved();
  const [banner, page] = await Promise.all([
    resolveHeroArt("", title),
    resolveHeroArt("", { ...title, background: OTHER }),
  ]);
  assert.deepEqual([banner.background, page.background], [POSTER, OTHER]);
});

test("a lookup that failed is tried again, and what it then finds is kept", async () => {
  online = false;
  const title = { ...saved("Fruits Basket"), releaseInfo: "2019" };
  await resolveHeroArt("key", title);
  online = true;
  const later = { ...title, id: title.id };
  assert.equal((await resolveHeroArt("key", later)).background, picture(2019));
  online = false;
  assert.equal((await resolveHeroArt("key", title)).background, picture(2019));
});

for (const [year, id] of [
  ["2001", 2001],
  ["2019-2021", 2019],
] as const)
  test(`the banner asks for Fruits Basket of ${year}, not for the other one`, async () => {
    const title = saved("Fruits Basket");
    const art = await wideArt("key", title, Promise.resolve({ ...title, releaseInfo: year }));
    assert.equal(art[0], picture(id));
    assert.ok(!art.includes(picture(id === 2001 ? 2019 : 2001)));
  });

for (const [name, year, listed] of [
  ["the older show is not listed", "2001", [BASKET_2019]],
  ["the remake is not listed", "2019", [BASKET_2001]],
  ["the year is not known", undefined, [BASKET_2019, BASKET_2001]],
] as const)
  test(`${name}: the poster stays`, async () => {
    shows = [...listed];
    const title = saved("Fruits Basket");
    const art = await wideArt("key", title, Promise.resolve({ ...title, releaseInfo: year }));
    assert.deepEqual(art, [POSTER]);
  });

test("a later season still gets the picture of its own show, not of an older one", async () => {
  const title = { ...saved("Fruits Basket Season 3"), releaseInfo: "2021" };
  assert.equal((await resolveHeroArt("key", title)).background, picture(2019));
});
