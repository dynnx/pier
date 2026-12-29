import { Inflate, strFromU8 } from "fflate";
import { MIX_BANNER, PICKS_BANNER, readTiles, type HomeTile } from "@/lib/home-tiles";
import { FONT_PAIRS, type FontPairId, type TopBarStyle } from "@/lib/theme";
import { readPortable, type PortableTheme } from "@/lib/tv-link/theme-share";
import type { Settings } from "@/lib/settings";
import {
  ALWAYS_IN_MENU,
  isSharedRow,
  LAYOUT,
  LAYOUT_KEYS,
  MAX_CODE,
  MAX_ROWS,
  MAX_TEXT,
  MENU_BUTTONS,
  MENU_PLACES,
  MENU_STYLES,
  PAGES,
  TOP_BAR_STYLES,
  type LayoutKey,
} from "./allowed";

// A setup somebody shared. It is read as if it was made to do harm: nothing of it is passed on, each
// value is looked up on the lists of what may travel and written anew.

export const SETUP_LINK = "harbor://setup/";
/** What this version writes, and the newest it can read whole. */
export const SETUP_VERSION = 1;
/** The first character of a code says how it is packed. */
export const PACKING = "1";

export type SetupPart = "theme" | "home" | "layout" | "menu";
export type SetupParts = Record<SetupPart, boolean>;
export const SETUP_PARTS: readonly SetupPart[] = ["theme", "home", "layout", "menu"];
export const ALL_PARTS: SetupParts = { theme: true, home: true, layout: true, menu: true };

export type SharedTheme = {
  /** The name of a built-in theme, which this version may not have. */
  preset: string | null;
  colors: PortableTheme["colors"] | null;
  fontPair: FontPairId | null;
};
export type SharedHome = {
  order: string[];
  hidden: string[];
  shown: string[];
  numerals: string[];
  hero: string | null;
  cwTop: boolean;
  square: boolean;
  moreInfo: boolean;
  addonNames: boolean;
  tiles: HomeTile[];
  tilesOn: boolean;
};
export type SharedMenu = {
  order: string[];
  hidden: string[];
  place: (typeof MENU_PLACES)[number] | null;
  bar: TopBarStyle | null;
  ownLayouts: boolean | null;
  style: Settings["studioMenuStyle"];
  buttons: string[];
  recents: boolean;
};
export type SharedSetup = {
  /** Made by a newer Pier, so there may be more in it than is shown here. */
  newer: boolean;
  theme?: SharedTheme;
  home?: SharedHome;
  layout?: Partial<Pick<Settings, LayoutKey>>;
  menu?: SharedMenu;
};
export type ReadSetup = { ok: true; setup: SharedSetup } | { ok: false; why: "broken" | "newer" };

type Bag = Record<string, unknown>;
const isBag = (value: unknown): value is Bag =>
  !!value && typeof value === "object" && !Array.isArray(value);
/** Only what the object holds itself, never what it inherits. */
const own = (bag: Bag, name: string): unknown => (Object.hasOwn(bag, name) ? bag[name] : undefined);
const oneOf = <T>(values: readonly T[], value: unknown): T | null =>
  values.find((one) => one === value) ?? null;

/** Known names, each once, never more than there can be. */
function names(value: unknown, known: (name: unknown) => boolean, most = MAX_ROWS): string[] {
  if (!Array.isArray(value)) return [];
  const out = new Set<string>();
  for (const name of value.slice(0, most * 4)) {
    if (out.size >= most) break;
    if (known(name)) out.add(name as string);
  }
  return [...out];
}

export const COLOR_NAMES = [
  ...(["canvas", "surface", "elevated", "raised", "ink", "inkMuted"] as const),
  ...(["inkSubtle", "edge", "edgeSoft", "accent", "danger"] as const),
];

function readTheme(value: unknown): SharedTheme | undefined {
  if (!isBag(value)) return undefined;
  const preset = own(value, "p");
  const written = own(value, "c");
  const parts = typeof written === "string" && written.length < 200 ? written.split(" ") : [];
  const colors =
    parts.length === COLOR_NAMES.length
      ? (readPortable({
          id: "user:shared",
          name: "Shared",
          colors: Object.fromEntries(COLOR_NAMES.map((name, i) => [name, parts[i]])),
        })?.colors ?? null)
      : null;
  const theme: SharedTheme = {
    preset: typeof preset === "string" && /^[a-z][a-z0-9-]{0,39}$/.test(preset) ? preset : null,
    colors,
    fontPair: oneOf(Object.keys(FONT_PAIRS) as FontPairId[], own(value, "f")),
  };
  return theme.preset || theme.colors ? theme : undefined;
}

function readHome(value: unknown): SharedHome | undefined {
  if (!isBag(value)) return undefined;
  const hero = own(value, "hero");
  const raw = own(value, "tiles");
  const tiles = (Array.isArray(raw) ? raw.slice(0, MAX_ROWS) : []).flatMap((tile, i) =>
    isBag(tile)
      ? [
          {
            id: `t${i + 1}`,
            kind: own(tile, "kind"),
            size: own(tile, "size"),
            look: own(tile, "look"),
            source: own(tile, "source"),
          },
        ]
      : [],
  );
  return {
    order: names(own(value, "order"), isSharedRow),
    hidden: names(own(value, "hidden"), isSharedRow),
    shown: names(own(value, "shown"), isSharedRow),
    numerals: names(own(value, "numerals"), isSharedRow),
    hero: isSharedRow(hero) ? hero : null,
    cwTop: own(value, "cwTop") === true,
    square: own(value, "square") === true,
    moreInfo: own(value, "moreInfo") === true,
    addonNames: own(value, "addonNames") === true,
    tiles: readTiles(tiles).filter(canTravel),
    tilesOn: own(value, "tilesOn") === true,
  };
}

/** Whether a tile shows something everybody can have. */
export function canTravel(tile: HomeTile): boolean {
  if (tile.kind === "page") return PAGES.has(tile.source ?? "");
  if (tile.kind === "banner" && (tile.source === MIX_BANNER || tile.source === PICKS_BANNER))
    return true;
  return tile.source === undefined || isSharedRow(tile.source);
}

function readLayout(value: unknown): SharedSetup["layout"] {
  if (!isBag(value)) return undefined;
  const out: Bag = {};
  for (const key of LAYOUT_KEYS) if (LAYOUT[key](own(value, key))) out[key] = own(value, key);
  return out as SharedSetup["layout"];
}

function readMenu(value: unknown): SharedMenu | undefined {
  if (!isBag(value)) return undefined;
  const page = (name: unknown) => PAGES.has(name as string);
  const ownLayouts = own(value, "own");
  return {
    order: names(own(value, "order"), page),
    hidden: names(
      own(value, "hidden"),
      (name) => page(name) && !ALWAYS_IN_MENU.has(name as string),
    ),
    place: oneOf(MENU_PLACES, own(value, "place")),
    bar: oneOf(TOP_BAR_STYLES, own(value, "bar")),
    ownLayouts: typeof ownLayouts === "boolean" ? ownLayouts : null,
    style: oneOf(MENU_STYLES, own(value, "style")),
    buttons: names(own(value, "buttons"), (name) => oneOf(MENU_BUTTONS, name) !== null),
    recents: own(value, "recents") === true,
  };
}

/** The text inside a code. Stops as soon as it gets too long, however short the code is. */
function unpack(code: string): string | null {
  const base = code.replace(/-/g, "+").replace(/_/g, "/");
  try {
    const packed = Uint8Array.from(atob(base), (char) => char.charCodeAt(0));
    const parts: Uint8Array[] = [];
    let length = 0;
    let done = false;
    const open = new Inflate((part, last) => {
      length += part.length;
      if (length > MAX_TEXT) throw new Error("too long");
      parts.push(part);
      done = last;
    });
    const STEP = 64;
    for (let at = 0; at < packed.length; at += STEP)
      open.push(packed.subarray(at, at + STEP), at + STEP >= packed.length);
    if (!done) return null;
    const all = new Uint8Array(length);
    let to = 0;
    for (const part of parts) {
      all.set(part, to);
      to += part.length;
    }
    return strFromU8(all);
  } catch {
    return null;
  }
}

/** The code in a link, or in what somebody pasted. Chats break long lines. */
export function codeIn(text: string): string | null {
  if (text.length > MAX_CODE * 2) return null;
  const bare = text.replace(/\s+/g, "");
  const code = bare.toLowerCase().startsWith(SETUP_LINK) ? bare.slice(SETUP_LINK.length) : bare;
  const found = /^([1-9][A-Za-z0-9_-]{8,})\/?$/.exec(code)?.[1];
  return found && found.length <= MAX_CODE ? found : null;
}

export const isSetupLink = (url: string): boolean => /^harbor:\/\/setup(\/|$)/i.test(url);

export function readSetup(text: string): ReadSetup {
  const code = codeIn(text);
  if (!code) return { ok: false, why: "broken" };
  if (code[0] !== PACKING) return { ok: false, why: code.length > 40 ? "newer" : "broken" };
  const inside = unpack(code.slice(1));
  let value: unknown;
  try {
    value = JSON.parse(inside ?? "");
  } catch {
    return { ok: false, why: "broken" };
  }
  const version = isBag(value) ? own(value, "v") : undefined;
  if (!isBag(value) || typeof version !== "number" || !(version >= 1))
    return { ok: false, why: "broken" };
  const newer = version > SETUP_VERSION;
  const least = own(value, "min");
  if (typeof least === "number" && least > SETUP_VERSION) return { ok: false, why: "newer" };
  const theme = readTheme(own(value, "theme"));
  const home = readHome(own(value, "home"));
  const layout = readLayout(own(value, "layout"));
  const menu = readMenu(own(value, "menu"));
  if (!theme && !home && !layout && !menu) return { ok: false, why: newer ? "newer" : "broken" };
  return {
    ok: true,
    setup: {
      newer,
      ...(theme && { theme }),
      ...(home && { home }),
      ...(layout && { layout }),
      ...(menu && { menu }),
    },
  };
}
