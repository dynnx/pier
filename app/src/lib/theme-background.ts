import {
  CLASSIC_THEME_ID,
  fontPairForTheme,
  getThemeById,
  type ActiveThemeId,
  type ThemeBackground,
  type ThemeSettings,
} from "@/lib/theme";

type WithBackground = { background?: ThemeBackground } | null | undefined;

export function isThemeOwnedBackground(current: string | null, preset: WithBackground): boolean {
  if (!current) return false;
  return current === preset?.background?.image;
}

export function nextBackgroundImage(
  current: string | null,
  previous: WithBackground,
  next: WithBackground,
): string | null {
  if (isThemeOwnedBackground(current, previous)) return next?.background?.image ?? null;
  return current ?? next?.background?.image ?? null;
}

/**
 * Another theme on: its colours and wallpaper, and nothing else. Only Pier classic also has a
 * typeface of its own, which goes again with it. A typeface or picture somebody picked stays.
 */
export function wearTheme(theme: ThemeSettings, preset: ActiveThemeId): ThemeSettings {
  const of = (id: ActiveThemeId) => (id === "custom" ? null : getThemeById(id));
  const leaves =
    theme.preset === CLASSIC_THEME_ID &&
    preset !== CLASSIC_THEME_ID &&
    theme.fontPair === "sentient-switzer";
  // Studio is one colour among many, so going there keeps a picked typeface too.
  const worn =
    preset === CLASSIC_THEME_ID ? fontPairForTheme(preset, theme.fontPair) : theme.fontPair;
  return {
    ...theme,
    preset,
    fontPair: leaves ? "inter" : worn,
    backgroundImage: nextBackgroundImage(theme.backgroundImage, of(theme.preset), of(preset)),
  };
}
