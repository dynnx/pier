import {
  cssOf,
  readColor,
  themeLight,
  themeLightAt,
  tonesOf,
  type GroundTune,
  type Tones,
} from "@/lib/ground-color";
import { lightLimit } from "@/lib/theme-contrast";

/**
 * What lies behind everything, for every theme: the page, the menu and the bars that stay in view.
 * Every theme is lit in its own hue by the one recipe in ground-color.ts; GROUNDS bends it for a
 * theme. One that comes with a gradient of its own shows that, except where a title's picture does.
 *
 * `page` is a CSS background and is painted once, behind the window; pages, and the bars that stay
 * in view, show that same picture. `side` and `bar` are its colour at the menu and at the top.
 */
export type ThemeGround = {
  page: string;
  side: string;
  bar: string;
  tones: Tones;
  /** The lightest (in a light theme: the darkest) the ground may get, in OKLab lightness. */
  limit?: number;
};

export const GROUNDS: Readonly<Record<string, GroundTune>> = {
  // Neutral and a little warm: his charcoal, not a blue one.
  studio: { tint: 0.5, warm: [0.0025, 0.0085] },
  nord: { tint: 1.12 },
  // Black lends no hue of its own.
  crunch: { warm: [0.006, 0.012] },
};

const own = (preset: string) => (Object.hasOwn(GROUNDS, preset) ? GROUNDS[preset] : undefined);

/** The two ends of a theme's light, for judging the text on it. */
export function groundEnds(preset: string, tokens: Record<string, string>): string[] {
  const canvas = readColor(tokens["--color-canvas"]);
  if (!canvas) return [];
  const { hi, lo } = tonesOf(canvas, own(preset));
  return [cssOf(hi), cssOf(lo)];
}

const BLACK = /^linear-gradient\(180deg, #000 0%, #000 100%\)$/;

/**
 * `fitted`: the quiet inks were already moved to suit groundEnds, so the light keeps its strength.
 * `wallpaper`: the gradient the theme comes with; plain black counts as none.
 */
export function groundOf(
  preset: string,
  tokens: Record<string, string>,
  { fitted = false, wallpaper }: { fitted?: boolean; wallpaper?: string } = {},
): ThemeGround | null {
  const canvas = readColor(tokens["--color-canvas"]);
  if (!canvas) return null;
  const tune = own(preset);
  const full = tonesOf(canvas, tune);
  const end = full.light ? full.lo[0] : full.hi[0];
  const limit = fitted ? end : lightLimit(tokens, full.light);
  const tones = tonesOf(canvas, tune, limit);
  // Its own gradient may be see-through at the end, and a bar must not be.
  const page =
    wallpaper && !BLACK.test(wallpaper)
      ? `${wallpaper}, linear-gradient(${cssOf(canvas)}, ${cssOf(canvas)})`
      : undefined;
  return {
    page: page ?? themeLight(tones),
    side: cssOf(page ? tones.mid : themeLightAt(tones, 0.04, 0.35)),
    bar: cssOf(page ? tones.mid : themeLightAt(tones, 0.5, 0.03)),
    tones,
    limit,
  };
}

const VARS = { page: "--ground-page", side: "--ground-side", bar: "--ground-bar" } as const;

let laid: ThemeGround | null = null;
let lent: string | null = null;
const listeners = new Set<() => void>();

function write(root: HTMLElement): void {
  for (const key of ["page", "side", "bar"] as const) {
    const value = key === "page" && laid && lent ? lent : laid?.[key];
    if (value) root.style.setProperty(VARS[key], value);
    else root.style.removeProperty(VARS[key]);
  }
}

/** Puts a ground on the page; without one everything goes back to the theme's canvas (studio.css). */
export function layGround(root: HTMLElement, ground: ThemeGround | null): void {
  const same = laid?.page === ground?.page && laid?.limit === ground?.limit;
  if (!same) laid = ground;
  write(root);
  if (!same) for (const listener of listeners) listener();
}

/** A title's picture stands in for the theme's light: the bars and the menu follow it. */
export function lendGround(root: HTMLElement, background: string | null): void {
  lent = background;
  write(root);
}

export const laidGround = (): ThemeGround | null => laid;

export function subscribeGround(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
