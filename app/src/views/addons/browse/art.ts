import bannerAnime from "./art/banner-anime.svg";
import bannerLive from "./art/banner-live.svg";
import bannerManga from "./art/banner-manga.svg";
import bannerMerge from "./art/banner-merge.svg";
import bannerSubs from "./art/banner-subs.svg";
import birds from "./art/birds.svg";
import crossing from "./art/crossing.svg";
import lighthouse from "./art/lighthouse.svg";
import posters from "./art/posters.svg";
import shelf from "./art/shelf.svg";
import stadium from "./art/stadium.svg";
import talk from "./art/talk.svg";
import alice from "./covers/alice.webp";
import callOfTheWild from "./covers/call-of-the-wild.webp";
import frankenstein from "./covers/frankenstein.webp";
import mobyDick from "./covers/moby-dick.webp";
import phantom from "./covers/phantom.webp";
import safetyLast from "./covers/safety-last.webp";
import secretGarden from "./covers/secret-garden.webp";
import sunrise from "./covers/sunrise.webp";
import theKid from "./covers/the-kid.webp";
import treasureIsland from "./covers/treasure-island.webp";

/** One of Pier's own drawings, and the colour it is on the whole: what stands there until it shows. */
export type Picture = { src: string; tone: string };

const picture = (src: string, tone: string): Picture => ({ src, tone });

/** Covers by Standard Ebooks, which gives them away under CC0. */
export const BOOKS = [treasureIsland, frankenstein, callOfTheWild, secretGarden, mobyDick, alice];
/** Posters of films from 1921 to 1927, in the public domain, from Wikimedia Commons. */
export const FILMS = [theKid, safetyLast, phantom, sunrise];

export const SCENES = {
  birds: picture(birds, "#d09b71"),
  crossing: picture(crossing, "#cf9686"),
  lighthouse: picture(lighthouse, "#3f545c"),
  posters: picture(posters, "#765754"),
  shelf: picture(shelf, "#795942"),
  stadium: picture(stadium, "#2d5449"),
  talk: picture(talk, "#535a64"),
};

/** The wide ones, with room for words on one side. */
export const BANNERS = {
  anime: picture(bannerAnime, "#3979ab"),
  live: picture(bannerLive, "#32595f"),
  manga: picture(bannerManga, "#c8776c"),
  merge: picture(bannerMerge, "#263c4e"),
  subs: picture(bannerSubs, "#442f46"),
};
