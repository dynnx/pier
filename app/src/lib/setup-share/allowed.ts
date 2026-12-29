import type { NavItemId } from "@/chrome/nav-items";
import type { Settings } from "@/lib/settings";
import { TOP_BAR_STYLES } from "@/lib/theme";

// Everything a shared setup may hold, for the one who sends it and for the one who opens it. What
// is not on one of these lists never travels, so a setting added later stays here by itself.

/** Longer than any real link, short enough to read at once. */
export const MAX_CODE = 24_000;
export const MAX_TEXT = 64 * 1024;
export const MAX_ROWS = 300;

const LETTERBOXD = ["watchlist", "diary", "liked", "liked-films", "friends", "recommended"]
  .concat("popular", "top250")
  .map((id) => `letterboxd-letterboxd-${id}`);

const under = (start: string, ids: string) => ids.split(" ").map((id) => `${start}-${id}`);
/** The rows and sections Pier has itself. Own lists and added sources are nobody else's. */
export const ROW_KEYS: ReadonlySet<string> = new Set([
  "hero",
  "cw",
  "top10",
  "collections",
  "streaming",
  "home-manga",
  "home-sports",
  "new-episodes",
  "coming-up",
  "christmas-picks",
  "because-you-watched",
  "because-you-loved",
  "because-you-finished",
  "mood-now",
  "mood-more",
  "watch-and-learn",
  "library-groups",
  "harbor-favorites",
  "harbor-watchlist",
  ...under("tmdb", "trending-movies now-playing popular-movies trending-tv on-the-air popular-tv"),
  ...under("tmdb", "top-rated-tv top-rated-movies top10-mix airing-today hidden-gems"),
  ...under("tmdb", "anime-crunchyroll anime-netflix anime-manga anime-long"),
  ...under("cm", "top-movies popular drama trending-tv comedy action scifi thriller animation"),
  ...under(
    "cm",
    "horror romance adventure documentary mystery fantasy drama-tv comedy-tv crime-tv",
  ),
  ...under("anime", "airing new popular upcoming season"),
  ...under("trakt", "watchlist upcoming recs-movies recs-shows"),
  ...under("simkl", "watching-shows watching-anime plantowatch-movies plantowatch-shows"),
  ...under("simkl", "plantowatch-anime upcoming trending"),
  ...LETTERBOXD,
  ...under("arabic", "ramadan drama movies khaleeji comedy trending classics"),
  ...under("russian", "movies soviet modern-series drama animation trending new-year"),
]);

/** The pages the menu can show. */
export const PAGES: ReadonlySet<string> = new Set<NavItemId>([
  ...(["home", "anime", "manga", "kids", "movies", "shows", "sports", "live", "vod"] as const),
  ...(["video-sites", "games", "subling", "ebook", "music", "library", "collections"] as const),
  ...(["calendar", "downloads", "catalogs", "discover", "plugins", "addons", "settings"] as const),
]);
/** Without these nobody gets back to where the menu is changed. */
export const ALWAYS_IN_MENU: ReadonlySet<string> = new Set<NavItemId>(["home", "settings"]);

export const MENU_BUTTONS = ["assistant", "notices", "together"] as const;
export const MENU_STYLES = ["classic", "panel", "floating"] as const;
export const MENU_PLACES = ["left", "top"] as const;
export { TOP_BAR_STYLES };

type Check = (value: unknown) => boolean;
const flag: Check = (value) => typeof value === "boolean";
const one =
  (...values: string[]): Check =>
  (value) =>
    values.includes(value as string);
const between =
  (least: number, most: number): Check =>
  (value) =>
    typeof value === "number" && value >= least && value <= most;

/** How Home and its cards are drawn: each setting with the values it can have. */
export const LAYOUT = {
  homeMode: one("harbor", "classic"),
  // The feeds of Trakt and Simkl need a sign-in of their own.
  heroFeed: one("trending", "classic"),
  heroFull: flag,
  heroFullStudio: flag,
  heroShadow: between(0, 100),
  rowCardStyle: one("poster", "tv"),
  tvCardLogoPos: one("center", "bottomStart", "bottomEnd", "off"),
  cardHoverStyle: one("none", "default", "marquee", "elegant", "frosted", "cinema", "spotlight"),
  cardHoverShine: flag,
  hidePosterTitles: flag,
  posterScale: between(0.8, 1.5),
  posterRadius: between(0, 40),
  posterEffect: one("blur", "fade", "off"),
  posterBackdropExpansion: flag,
  posterFocusedCard: flag,
  posterDockMagnification: flag,
  top10Ribbon: flag,
  top10RibbonSide: one("left", "right"),
  rowTitleScale: between(0.8, 1.6),
  cardTitleScale: between(0.8, 1.6),
  episodeLayout: one("list", "strip", "grid"),
  liquidGlass: flag,
  defaultLiquidGlassBlur: between(0, 20),
  defaultLiquidGlassTint: between(0, 100),
} as const satisfies Partial<Record<keyof Settings, Check>>;
export type LayoutKey = keyof typeof LAYOUT;
export const LAYOUT_KEYS = Object.keys(LAYOUT) as LayoutKey[];

/**
 * Where everybody's add-ons live under one and the same address. A row of an add-on from anywhere
 * else stays behind: its names could say whose it is.
 */
const SHARED_HOSTS = /(^|\.)(strem\.io|strem\.fun|baby-beamup\.club)$/;

/** True for an add-on that is the same for everyone who adds it, with nothing of a person in it. */
export function isEverybodysAddon(address: string): boolean {
  let url: URL;
  try {
    url = new URL(address);
  } catch {
    return false;
  }
  return (
    url.protocol === "https:" &&
    SHARED_HOSTS.test(url.hostname) &&
    url.pathname === "/manifest.json" &&
    !/[?#]/.test(address) &&
    !url.username &&
    !url.password &&
    !url.port
  );
}

const PART = "[A-Za-z0-9_][A-Za-z0-9._-]{0,63}";
const ADDON_ROW = new RegExp(`^addon:(${PART}):([a-z]{1,16}):(${PART})$`);

/** `addon:<manifest>:<type>:<catalog>` in its three parts, or null. */
export function addonRowParts(key: string): [string, string, string] | null {
  const found = ADDON_ROW.exec(key);
  if (!found || /\.\.|(^|:)(__proto__|constructor|prototype)(:|$)/.test(key)) return null;
  return [found[1], found[2], found[3]];
}

export const isSharedRow = (key: unknown): key is string =>
  typeof key === "string" && (ROW_KEYS.has(key) || addonRowParts(key) !== null);
