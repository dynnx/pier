import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import {
  BANNER,
  FULL_HOME_BANNER,
  LIBRARY_BANNER,
  PLAIN_ANIME_BANNER,
  PLAIN_MANGA_BANNER,
} from "../src/lib/banner-size";

const read = (path: string) => readFileSync(new URL(`../src/${path}`, import.meta.url), "utf8");

const PAGES = {
  Home: "views/home/studio/studio-hero.tsx",
  "Movies and TV": "components/cinema-hero.tsx",
  Anime: "components/anime-hero.tsx",
  Manga: "views/manga/manga-hero.tsx",
  Discover: "views/discover/studio-hero.tsx",
};

for (const [page, path] of Object.entries(PAGES)) {
  test(`${page} takes its banner's height and spacing from the one shared size`, () => {
    const source = read(path);
    for (const part of ["under", "dots", "column", "plate", "title", "meta", "about", "buttons"])
      assert.match(source, new RegExp(`(BANNER|size)\\.${part}\\b`), `${page} has its own ${part}`);
    assert.match(source, /(BANNER|size)\.height(Above)?\b/);
    assert.doesNotMatch(source, /h-\[(clamp\([^\]]*vh|\d+vh)/, `${page} has its own height`);
  });
}

test("the banner is the tall one, on every page but Home and Library", () => {
  assert.equal(BANNER.height, "h-[78vh] min-h-[640px]");
  assert.match(BANNER.heightAbove, /78vh_\+_var\(--banner-above,0px\)/);
  assert.match(BANNER.heightAbove, /640px_\+_var\(--banner-above,0px\)/);
});

test("pages whose banner starts above the page tell it by how much", () => {
  assert.match(read("views/harbor-extras/studio-extras.css"), /--banner-above: calc\(7rem - /);
  for (const view of ["views/anime.tsx", "views/manga.tsx"])
    assert.match(read(view), /studio-xt-top flex-1 overflow-y-auto/);
});

test("a title on Home that is being watched keeps the lines the other slides have", () => {
  const source = read(PAGES.Home);
  const watching = source.slice(
    source.indexOf("function WatchingContent"),
    source.indexOf("function FeaturedContent"),
  );
  assert.doesNotMatch(watching, /episodeTitle && \(/);
  assert.match(watching, /size\.about/);
});

test("Full hero banner is taller than the tall one and changes nothing else", () => {
  assert.equal(FULL_HOME_BANNER.height, "h-[92vh] min-h-[720px]");
  assert.deepEqual({ ...FULL_HOME_BANNER, height: "" }, { ...BANNER, height: "" });
});

test("Home is as tall as Movies, TV and Anime unless Full hero banner is on", () => {
  assert.match(
    read(PAGES.Home),
    /page === "home" && settings\.heroFullStudio\s*\? FULL_HOME_BANNER\s*: BANNER;/,
  );
  const home = read("views/home.tsx");
  assert.match(home, /className="-mx-\[var\(--studio-home-x\)\] -mb-2\.5"/);
  assert.match(home, /className="pointer-events-none absolute bottom-2 end-/);
});

test("Library keeps the banner it had", () => {
  assert.equal(LIBRARY_BANNER.height, "h-[clamp(460px,64vh,700px)]");
  assert.equal(LIBRARY_BANNER.under, "pb-7");
  assert.match(LIBRARY_BANNER.dots, /\bbottom-1\.5\b/);
  assert.match(LIBRARY_BANNER.plate, /h-\[104px\]/);
  assert.match(LIBRARY_BANNER.title, /text-\[44px\]/);
  assert.match(LIBRARY_BANNER.about, /text-\[13\.5px\]/);
  assert.match(read("views/library.tsx"), /<StudioHero page="library"/);
  const home = read(PAGES.Home);
  assert.match(home, /<BannerSizes\.Provider value=\{size\}>\s*<HeroContent/);
  assert.doesNotMatch(home, /\bBANNER\./, "a part of the banner skips Library's own size");
});

test("Anime and Manga keep their old heights outside the Studio layout", () => {
  assert.match(PLAIN_ANIME_BANNER.heightAbove, /min-h-\[520px\]/);
  assert.match(PLAIN_MANGA_BANNER.heightAbove, /min-h-\[480px\]/);
  assert.match(read(PAGES.Anime), /useIsStudio\(\) \? BANNER : PLAIN_ANIME_BANNER/);
  assert.match(read(PAGES.Manga), /studio \? BANNER : PLAIN_MANGA_BANNER/);
});
