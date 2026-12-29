import type { InstalledAddon } from "@/lib/addon-store";
import { homeNames } from "@/lib/cloud/home-layout";
import { getCustomThemes, type CustomTheme } from "@/lib/custom-themes";
import type { HomeRowCustomization } from "@/lib/home-customization";
import { keepAside } from "@/lib/kept-homes";
import { DEFAULT } from "@/lib/settings/defaults";
import type { Settings } from "@/lib/settings";
import { getThemeById, isKnownPreset, type ThemeSettings } from "@/lib/theme";
import { isThemeOwnedBackground, nextBackgroundImage } from "@/lib/theme-background";
import { toCustomTheme } from "@/lib/tv-link/theme-share";
import { addonRowParts, isSharedRow, LAYOUT_KEYS } from "./allowed";
import type { SetupParts, SharedHome, SharedMenu, SharedSetup, SharedTheme } from "./read";

// Takes a shared setup, and goes back. Everything it changes is written down first, so what was
// there is one press away, also after a restart.

/** The fields of Home a setup changes. Own lists, added sources and names are never among them. */
const HOME_FIELDS = [
  ...(["order", "hidden", "shown", "numerals", "heroSource", "cwTop"] as const),
  ...(["playButtonSquare", "secondaryMoreInfo", "addonNames", "tiles", "tilesOn"] as const),
];
const THEME_FIELDS = ["preset", "fontPair", "customFontId", "customColors"] as const;
const MENU_THEME_FIELDS = ["menuPosition", "topBarStyle", "ownLayouts"] as const;
const MENU_FIELDS = ["studioMenuStyle", "studioRailHidden", "studioRailRecents"] as const;

type Part = Record<string, unknown>;
export type Before = {
  at: number;
  /** Only the parts that were taken. */
  layout?: Part;
  home?: Part;
  /** The Home that was taken, to see whether it was changed since. */
  taken?: Part;
  theme?: Part;
  /** No background picture was there, not even the theme's own. */
  bare?: boolean;
  menu?: { theme: Part; nav: Part; own: Part };
};

/** Those of the fields that are set. */
const pick = (from: object, names: readonly string[]): Part =>
  Object.fromEntries(
    names.flatMap((name) => {
      const value = (from as Part)[name];
      return value === undefined ? [] : [[name, value]];
    }),
  );
/** `now` with the fields as they were saved. One that was not set then is not set again. */
function putBack<T extends object>(now: T, names: readonly string[], saved: Part): T {
  const out = { ...now } as Part;
  for (const name of names)
    if (Object.hasOwn(saved, name)) out[name] = saved[name];
    else delete out[name];
  return out as T;
}

const themeId = (colors: string[]): string => {
  let hash = 5381;
  for (const char of colors.join("")) hash = (hash * 33 + char.charCodeAt(0)) >>> 0;
  return `user:shared-${hash.toString(36)}`;
};

function takeTheme(shared: SharedTheme, now: ThemeSettings) {
  const known = shared.preset && isKnownPreset(shared.preset) ? shared.preset : null;
  if (!known && !shared.colors) return null;
  let made: CustomTheme | null = null;
  if (!known) {
    const id = themeId(Object.values(shared.colors!));
    const held = getCustomThemes().find((theme) => theme.id === id);
    made = held ?? {
      ...toCustomTheme(
        {
          id,
          name: "Shared look",
          credit: "",
          colors: shared.colors!,
          background: null,
          serif: false,
        },
        undefined,
      ),
      blurb: "Came with a shared setup.",
      ...(shared.fontPair && { fontPair: shared.fontPair }),
    };
  }
  const preset = (known ?? made!.id) as ThemeSettings["preset"];
  return {
    made,
    theme: {
      preset,
      fontPair: shared.fontPair ?? now.fontPair,
      customFontId: null,
      customColors: null,
      backgroundImage: nextBackgroundImage(
        now.backgroundImage,
        getThemeById(now.preset),
        known ? getThemeById(known) : made,
      ),
    } satisfies Partial<ThemeSettings>,
  };
}

function takeHome(
  shared: SharedHome,
  now: Settings["homeRows"],
  addons: readonly InstalledAddon[],
): HomeRowCustomization {
  const { back } = homeNames(addons);
  const here = (key: string) => {
    const parts = addonRowParts(key);
    // Under the name it gets once somebody adds the add-on.
    return back.get(key) ?? (parts ? parts.join("-") : key);
  };
  const rows = (keys: string[]) => [...new Set(keys.map(here))];
  const order = rows(shared.order);
  // What the setup could not know about stays hidden here.
  const mine = (now.hidden ?? []).filter((key) => !isSharedRow(key) && !order.includes(key));
  return {
    ...now,
    order,
    hidden: [...new Set([...rows(shared.hidden), ...mine])],
    shown: rows(shared.shown),
    numerals: rows(shared.numerals),
    heroSource: shared.hero ? here(shared.hero) : null,
    cwTop: shared.cwTop,
    playButtonSquare: shared.square,
    secondaryMoreInfo: shared.moreInfo,
    addonNames: shared.addonNames,
    tiles:
      shared.tiles.length > 0
        ? shared.tiles.map((tile) =>
            tile.source && tile.kind !== "page" ? { ...tile, source: here(tile.source) } : tile,
          )
        : now.tiles,
    tilesOn: shared.tilesOn && shared.tiles.length > 0,
  };
}

function takeMenu(shared: SharedMenu, now: Settings) {
  return {
    theme: {
      menuPosition: shared.place ?? undefined,
      topBarStyle: shared.bar ?? undefined,
      ownLayouts: shared.ownLayouts ?? undefined,
    } satisfies Partial<ThemeSettings>,
    patch: {
      navCustomization: { ...now.navCustomization, order: shared.order, hidden: shared.hidden },
      studioMenuStyle: shared.style,
      studioRailHidden: shared.buttons,
      studioRailRecents: shared.recents,
    } satisfies Partial<Settings>,
  };
}

export type Taken = {
  patch: Partial<Settings>;
  /** Has to be saved before the patch, which uses it. */
  theme: CustomTheme | null;
  before: Before;
};

/** What changes in `now` when `parts` of the setup are taken. Changes nothing itself. */
export function takeSetup(
  now: Settings,
  setup: SharedSetup,
  parts: SetupParts,
  addons: readonly InstalledAddon[],
  at: number,
): Taken {
  const patch: Partial<Settings> = {};
  const before: Before = { at };
  let made: CustomTheme | null = null;
  if (parts.layout && setup.layout) {
    before.layout = pick(now, LAYOUT_KEYS);
    Object.assign(patch, pick(DEFAULT, LAYOUT_KEYS), setup.layout);
  }
  if (parts.home && setup.home) {
    before.home = pick(now.homeRows, HOME_FIELDS);
    patch.homeRows = takeHome(setup.home, now.homeRows, addons);
    before.taken = pick(patch.homeRows, HOME_FIELDS);
  }
  if (parts.menu && setup.menu) {
    const { theme, patch: menu } = takeMenu(setup.menu, now);
    before.menu = {
      theme: pick(now.theme, MENU_THEME_FIELDS),
      nav: pick(now.navCustomization, ["order", "hidden"]),
      own: pick(now, MENU_FIELDS),
    };
    Object.assign(patch, menu);
    patch.theme = { ...now.theme, ...theme };
  }
  const look = parts.theme && setup.theme ? takeTheme(setup.theme, now.theme) : null;
  if (look) {
    before.theme = pick(now.theme, THEME_FIELDS);
    before.bare = !now.theme.backgroundImage;
    made = look.made;
    patch.theme = { ...(patch.theme ?? now.theme), ...look.theme };
  }
  return { patch, theme: made, before };
}

/**
 * Back to what was there. A taken Home that was changed since is kept under "Kept Homes". Colours that
 * came with a setup stay under "Your themes": another profile may use them, or somebody changed them.
 */
export function goBack(now: Settings, before: Before, at: number): Partial<Settings> {
  const patch: Partial<Settings> = { ...before.layout };
  if (before.home) {
    patch.homeRows = putBack(now.homeRows, HOME_FIELDS, before.home);
    if (JSON.stringify(pick(now.homeRows, HOME_FIELDS)) !== JSON.stringify(before.taken))
      patch.keptHomes = keepAside(now.homeRows, now.keptHomes, patch.homeRows, at);
  }
  if (before.menu) {
    Object.assign(patch, before.menu.own);
    patch.navCustomization = {
      ...now.navCustomization,
      ...before.menu.nav,
    } as Settings["navCustomization"];
    patch.theme = putBack(now.theme, MENU_THEME_FIELDS, before.menu.theme);
  }
  if (before.theme) {
    const theme = putBack(patch.theme ?? now.theme, THEME_FIELDS, before.theme);
    const was = getThemeById(theme.preset);
    const image = now.theme.backgroundImage;
    const themes = !image || isThemeOwnedBackground(image, getThemeById(now.theme.preset));
    theme.backgroundImage = !themes ? image : before.bare ? null : (was?.background?.image ?? null);
    patch.theme = theme;
  }
  return patch;
}

// ── what was there, on this device ───────────────────────────────────────────────────────

export const BEFORE_KEY = "harbor.setup.before.v1.";
/** How many setups in a row can be taken back. */
const MOST = 5;
const EVENT = "harbor:setup-before";

function readAll(profile: string): Before[] {
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(BEFORE_KEY + profile) ?? "[]");
    return Array.isArray(saved)
      ? saved.filter((one) => !!one && typeof one === "object" && typeof one.at === "number")
      : [];
  } catch {
    return [];
  }
}

/** What to go back to, or null. */
export const readBefore = (profile: string): Before | null => readAll(profile).at(-1) ?? null;

/** Adds one, or takes the last one away with null. False when there is no room to write it down. */
export function saveBefore(profile: string, before: Before | null): boolean {
  const all = readAll(profile);
  const next = before ? [...all, before].slice(-MOST) : all.slice(0, -1);
  try {
    if (next.length > 0) localStorage.setItem(BEFORE_KEY + profile, JSON.stringify(next));
    else localStorage.removeItem(BEFORE_KEY + profile);
  } catch {
    return false;
  }
  if (typeof window !== "undefined") window.dispatchEvent(new Event(EVENT));
  return true;
}

export function onBeforeChange(tell: () => void): () => void {
  window.addEventListener(EVENT, tell);
  return () => window.removeEventListener(EVENT, tell);
}
