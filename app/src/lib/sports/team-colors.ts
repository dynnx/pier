import type { SportsGame, SportsSide } from "./espn-types";

/** A team's color on the page, with the text that can be read on it. */
export type TeamPaint = {
  color: string;
  ink: "#ffffff" | "#000000";
  /** No usable color of its own: a quiet dark stands in. */
  neutral?: true;
};

const READABLE = 4.5;
const NEUTRAL: TeamPaint = { color: "#2b2e35", ink: "#ffffff", neutral: true };

/** `#rrggbb` for a published color, or nothing when the feed sent something else. */
export function hexColor(value: unknown): string | undefined {
  const hex = typeof value === "string" ? /^#?([\da-f]{6})$/i.exec(value.trim())?.[1] : undefined;
  return hex && `#${hex.toLowerCase()}`;
}

const channels = (hex: string) => [1, 3, 5].map((at) => parseInt(hex.slice(at, at + 2), 16));
const linear = (value: number) => {
  const part = value / 255;
  return part <= 0.04045 ? part / 12.92 : ((part + 0.055) / 1.055) ** 2.4;
};
const encoded = (value: number) =>
  Math.floor(255 * (value <= 0.0031308 ? value * 12.92 : 1.055 * value ** (1 / 2.4) - 0.055));
const luminance = (hex: string) => {
  const [r, g, b] = channels(hex).map(linear);
  return r * 0.2126 + g * 0.7152 + b * 0.0722;
};

export function contrast(a: string, b: string): number {
  const [light, dark] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (light + 0.05) / (dark + 0.05);
}

export const inkOn = (hex: string): TeamPaint["ink"] =>
  contrast(hex, "#ffffff") >= READABLE ? "#ffffff" : "#000000";

/** The same color, dark enough for white text once a photo is printed in it. */
export function photoTone(hex: string): string {
  const light = luminance(hex);
  const limit = 1.05 / READABLE - 0.05;
  if (light <= limit) return hex;
  return `#${channels(hex)
    .map((value) => encoded(linear(value) * (limit / light)).toString(16))
    .map((value) => value.padStart(2, "0"))
    .join("")}`;
}

/** Black, white and gray say nothing about a team. */
const colored = (value: unknown): string | undefined => {
  const hex = hexColor(value);
  if (!hex) return;
  const parts = channels(hex);
  return Math.max(...parts) - Math.min(...parts) >= 40 ? hex : undefined;
};

/** Published colors as fields to keep, without empty ones. */
export function publishedColors(
  first: unknown,
  second: unknown,
): { color?: string; altColor?: string } {
  const [color, altColor] = [hexColor(first), hexColor(second)].map((hex) => hex?.slice(1));
  return { ...(color ? { color } : {}), ...(altColor ? { altColor } : {}) };
}

const paint = (color: string): TeamPaint => ({ color, ink: inkOn(color) });

export function teamPaint(...colors: unknown[]): TeamPaint | null {
  const hex = colors.map(colored).find(Boolean);
  return hex ? paint(hex) : null;
}

/** Whether two colors would pass for one, weighed the way the eye does. */
export function tooClose(a: string, b: string): boolean {
  const [x, y] = [channels(a), channels(b)];
  const red = (x[0] + y[0]) / 2;
  const [r, g, blue] = x.map((value, i) => (value - y[i]) ** 2);
  return Math.sqrt((2 + red / 256) * r + 4 * g + (2 + (255 - red) / 256) * blue) < 110;
}

const own = (side: SportsSide) =>
  [side.color, side.altColor].map(colored).filter((hex): hex is string => !!hex);

/** Both teams' colors, or null when neither has one and a photo should stand in. */
export function pairPaint(
  game: Pick<SportsGame, "home" | "away">,
): { home: TeamPaint; away: TeamPaint } | null {
  const [homes, aways] = [own(game.home), own(game.away)];
  if (!homes.length && !aways.length) return null;
  const home = homes[0];
  const away = home ? aways.find((hex) => !tooClose(hex, home)) : aways[0];
  return { home: home ? paint(home) : NEUTRAL, away: away ? paint(away) : NEUTRAL };
}

/** `a` with a share of `b` in it. */
const mixed = (a: string, b: string, share: number): string => {
  const other = channels(b);
  return `#${channels(a)
    .map((value, i) => Math.round(value + (other[i] - value) * share).toString(16).padStart(2, "0"))
    .join("")}`;
};

/** Pure black and pure white are kept off large fields. */
const field = (hex: string): string =>
  luminance(hex) < 0.008 ? mixed(hex, "#2a2c33", 0.75) : luminance(hex) > 0.86 ? mixed(hex, "#dfe2e8", 0.75) : hex;

const DARK = "#14151a";
const LIGHT = "#eef0f3";

/** Deeper and deeper shades of one colour, for places that have none of their own. */
export const shade = (hex: string, step: number): string => mixed(hex, DARK, [0, 0.4, 0.85][step % 3]);

/** The same colour moved just far enough to stand beside `next`. */
export function apart(hex: string, next: string): string {
  if (!tooClose(hex, next)) return hex;
  for (let share = 0.3; share <= 1; share += 0.1)
    for (const end of [DARK, LIGHT]) {
      const moved = mixed(hex, end, Math.min(1, share));
      if (!tooClose(moved, next)) return moved;
    }
  return tooClose(DARK, next) ? LIGHT : DARK;
}

/** Colours before greys, each fit to fill half a panel. */
const usable = (colors: unknown[]): string[] => {
  const all = colors.map(hexColor).filter((hex): hex is string => !!hex);
  return [...new Set([...all.filter(colored), ...all].map(field))];
};

/**
 * Two halves that always differ, whatever the feed sent: the home side keeps its first colour, the
 * away side takes its second when the first is too close, then a shade of its own. A side without a
 * colour takes the sport's.
 */
export function splitPaint(
  aways: unknown[],
  homes: unknown[],
  sport: readonly [string, string],
): { away: TeamPaint; home: TeamPaint } {
  const [away, home] = [usable(aways), usable(homes)];
  if (!away.length && !home.length) return { away: paint(sport[0]), home: paint(apart(sport[1], sport[0])) };
  const [first, second] = [away.length ? away : [...sport], home.length ? home : [...sport]];
  for (const h of home.length ? second.slice(0, 1) : second)
    for (const a of first) if (!tooClose(a, h)) return { away: paint(a), home: paint(h) };
  for (const h of second.slice(1))
    for (const a of first.slice(0, 1)) if (!tooClose(a, h)) return { away: paint(a), home: paint(h) };
  return { away: paint(apart(first[0], second[0])), home: paint(second[0]) };
}

export const paintOf = paint;
export const fieldColor = (value: unknown): string | undefined => usable([value])[0];
