import { deflateSync, strToU8 } from "fflate";
import type { InstalledAddon } from "@/lib/addon-store";
import { homeNames } from "@/lib/cloud/home-layout";
import { HOME_ROWS_OFF_AT_FIRST } from "@/lib/home-customization";
import { MIX_BANNER, PICKS_BANNER, readTiles, type HomeTile } from "@/lib/home-tiles";
import { DEFAULT } from "@/lib/settings/defaults";
import type { Settings } from "@/lib/settings";
import { FONT_PAIRS, isKnownPreset, resolveTokens, type ThemeSettings } from "@/lib/theme";
import { portableColors } from "@/lib/tv-link/theme-share";
import {
  isEverybodysAddon,
  isSharedRow,
  LAYOUT,
  LAYOUT_KEYS,
  MAX_ROWS,
  MENU_BUTTONS,
  MENU_PLACES,
  MENU_STYLES,
  PAGES,
  ROW_KEYS,
  TOP_BAR_STYLES,
} from "./allowed";
import {
  canTravel,
  COLOR_NAMES,
  PACKING,
  SETUP_LINK,
  SETUP_VERSION,
  type SetupParts,
} from "./read";

const list = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);
/** Without what says nothing, so the link stays short. */
const slim = (bag: Record<string, unknown>) =>
  Object.fromEntries(
    Object.entries(bag).filter(
      ([, value]) =>
        value !== undefined &&
        value !== null &&
        value !== false &&
        !(Array.isArray(value) && value.length === 0),
    ),
  );

/** A theme somebody made goes only as its colours: its name, pictures and code stay here. */
function shareTheme(theme: ThemeSettings) {
  const builtIn =
    typeof theme.preset === "string" &&
    theme.preset !== "custom" &&
    !theme.preset.startsWith("user:") &&
    isKnownPreset(theme.preset);
  const colors = portableColors(resolveTokens(theme));
  return slim({
    p: builtIn ? theme.preset : undefined,
    c: colors ? COLOR_NAMES.map((name) => colors[name]).join(" ") : undefined,
    f: Object.hasOwn(FONT_PAIRS, theme.fontPair) ? theme.fontPair : undefined,
  });
}

function shareHome(rows: Settings["homeRows"], addons: readonly InstalledAddon[]) {
  const { out } = homeNames(addons.filter((addon) => isEverybodysAddon(addon.transportUrl)));
  const nameOf = (key: unknown): string | null => {
    if (typeof key !== "string") return null;
    // Sync keeps the row of an add-on that is not here under its name. Nobody can tell whose it is.
    const name = out.get(key) ?? (ROW_KEYS.has(key) ? key : null);
    return isSharedRow(name) ? name : null;
  };
  const shared = (keys: unknown) =>
    [...new Set(list(keys).flatMap((key) => nameOf(key) ?? []))].slice(0, MAX_ROWS);
  const tiles = readTiles(rows.tiles).flatMap((tile): Omit<HomeTile, "id" | "name">[] => {
    const isRow =
      tile.kind === "row" ||
      (tile.kind === "banner" && tile.source !== MIX_BANNER && tile.source !== PICKS_BANNER);
    const source = isRow ? nameOf(tile.source) : tile.source;
    if (source === null || !canTravel({ ...tile, source })) return [];
    return [{ kind: tile.kind, size: tile.size, look: tile.look, source }];
  });
  const left = rows.tilesOn
    ? readTiles(rows.tiles).length - tiles.length
    : new Set(list(rows.order).filter((key) => nameOf(key) === null)).size;
  const home = slim({
    order: shared(rows.order),
    hidden: shared(rows.hidden),
    shown: shared(rows.shown).filter((key) => HOME_ROWS_OFF_AT_FIRST.has(key)),
    numerals: shared(rows.numerals),
    hero: nameOf(rows.heroSource),
    cwTop: rows.cwTop === true,
    square: rows.playButtonSquare === true,
    moreInfo: rows.secondaryMoreInfo === true,
    addonNames: rows.addonNames === true,
    tiles,
    tilesOn: rows.tilesOn === true,
  });
  return { home, left };
}

/** Only what differs from a new Pier. */
const shareLayout = (settings: Settings) =>
  Object.fromEntries(
    LAYOUT_KEYS.filter((key) => settings[key] !== DEFAULT[key] && LAYOUT[key](settings[key])).map(
      (key) => [key, settings[key]],
    ),
  );

function shareMenu(settings: Settings) {
  const { navCustomization: nav, theme } = settings;
  const pages = (ids: unknown) => list(ids).filter((id) => PAGES.has(id as string));
  return slim({
    order: pages(nav.order),
    hidden: pages(nav.hidden),
    place: MENU_PLACES.find((place) => place === theme.menuPosition),
    bar: TOP_BAR_STYLES.find((bar) => bar === theme.topBarStyle),
    own: theme.ownLayouts === true,
    style: MENU_STYLES.find((style) => style === settings.studioMenuStyle),
    buttons: MENU_BUTTONS.filter((id) => list(settings.studioRailHidden).includes(id)),
    recents: settings.studioRailRecents === true,
  });
}

function pack(value: unknown): string {
  const bytes = deflateSync(strToU8(JSON.stringify(value)), { level: 9 });
  let text = "";
  for (const byte of bytes) text += String.fromCharCode(byte);
  return PACKING + btoa(text).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

export type MadeSetup = {
  code: string;
  link: string;
  /** How many rows stay here because they are only this person's. */
  left: number;
};

/** This person's look as one link, with nothing in it that says who they are. */
export function makeSetup(
  settings: Settings,
  addons: readonly InstalledAddon[],
  parts: SetupParts,
): MadeSetup {
  const { home, left } = shareHome(settings.homeRows, addons);
  const code = pack({
    v: SETUP_VERSION,
    ...(parts.theme && { theme: shareTheme(settings.theme) }),
    ...(parts.home && { home }),
    ...(parts.layout && { layout: shareLayout(settings) }),
    ...(parts.menu && { menu: shareMenu(settings) }),
  });
  return { code, link: SETUP_LINK + code, left: parts.home ? left : 0 };
}
