import type { AddonCover } from "@/lib/addons-store/link-kind";
import { brandOf, type Banner } from "@/lib/addons-store/brand-pictures";
import type { T } from "../studio/words";
import { BANNERS, BOOKS, FILMS, type Picture } from "./art";
import type { Thing } from "./things";

/**
 * One picture of the banner. Only what Pier itself comes with or the person's own lists have is ever
 * named here; every other kind speaks for itself and leads to its own section, or to adding a link
 * while that is empty.
 */
export type Slide = {
  id: string;
  cover: AddonCover;
  /** One of Pier's drawings. */
  picture?: Picture;
  /** Real covers or posters, side by side. */
  covers?: readonly string[];
  /** A service one of the person's add-ons is about, with its own picture. */
  brand?: { banner: Banner; ground: string; dark: boolean };
  /** The plain colour of the drawing where the words stand. */
  ground: string;
  /** Dark words, for the light ones. */
  dark?: boolean;
  /** The words stand at the far side, for a drawing that leaves room there. */
  far?: boolean;
  title: string;
  text: string;
  go: { to: "add-on"; thing: Thing } | { to: "section" } | { to: "link" };
};

type Look = Pick<Slide, "cover" | "picture" | "covers" | "ground" | "dark" | "far">;
const LOOKS: Look[] = [
  {
    cover: "books",
    covers: BOOKS,
    ground: "#394450",
  },
  {
    cover: "manga",
    picture: BANNERS.manga,
    ground: "#e6e2d9",
    dark: true,
    far: true,
  },
  {
    cover: "anime",
    picture: BANNERS.anime,
    ground: "#2c70ab",
  },
  {
    cover: "video",
    covers: FILMS,
    ground: "#2d313c",
  },
  {
    cover: "live",
    picture: BANNERS.live,
    ground: "#22555f",
  },
  {
    cover: "subtitles",
    picture: BANNERS.subs,
    ground: "#3a2550",
  },
];

function kindTitle(t: T, cover: AddonCover): string {
  switch (cover) {
    case "books":
      return t("Books that stay free");
    case "manga":
      return t("Find your next manga");
    case "anime":
      return t("Find your next anime");
    case "live":
      return t("Live TV without the box");
    case "subtitles":
      return t("Read along in your language");
    default:
      return t("A cinema of your own");
  }
}

function kindLine(t: T, cover: AddonCover): string {
  switch (cover) {
    case "manga":
      return t("Chapters, from the add-ons you choose.");
    case "anime":
      return t("Episodes, from the add-ons you choose.");
    case "live":
      return t("Channels, from the lists you add.");
    case "subtitles":
      return t("Subtitles in your own language, while you watch.");
    default:
      return t("Films and shows, from the add-ons you choose.");
  }
}

/** Light enough for dark words. */
const isLight = (hex: string): boolean => {
  const n = Number.parseInt(hex.slice(1), 16);
  return 0.299 * (n >> 16) + 0.587 * ((n >> 8) & 255) + 0.114 * (n & 255) > 150;
};

export const slidesOf = (t: T, things: Thing[]): Slide[] =>
  LOOKS.map((look): Slide => {
    const { cover } = look;
    for (const thing of look.covers ? [] : things) {
      const banner =
        thing.item!.covers[0] === cover ? brandOf(thing.item!.name)?.banner : undefined;
      if (!banner) continue;
      return {
        ...look,
        id: cover,
        brand: { banner, ground: banner.ground, dark: isLight(banner.ground) },
        title: kindTitle(t, cover),
        text: t("{name}, from your lists.", { name: thing.item!.name }),
        go: { to: "add-on", thing },
      };
    }
    const library =
      cover === "books" ? things.find((thing) => thing.item!.from === "free") : undefined;
    return {
      ...look,
      id: cover,
      title: kindTitle(t, cover),
      text: library
        ? t("The great old ones, from {name}.", { name: library.item!.name })
        : kindLine(t, cover),
      go: library
        ? { to: "add-on", thing: library }
        : things.some((thing) => thing.item!.covers.includes(cover))
          ? { to: "section" }
          : { to: "link" },
    };
  });
