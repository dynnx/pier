import { LANGUAGES, normalizeLanguage, type UiLanguage } from "@/lib/i18n/languages";

/*
 * The first page of setup, without its looks: what it opens with, its keys, where things stand and
 * how fast the water is drawn.
 */

export type TimeOfDay = "day" | "night";

/** The pier from above by day, the word over the dark water by night. */
export function timeOfDay(now: Date): TimeOfDay {
  const hour = now.getHours();
  return hour >= 7 && hour < 19 ? "day" : "night";
}

/** The order of the languages on the page. */
export const WELCOME_LANGUAGES: UiLanguage[] = [
  "en",
  "es",
  "fr",
  "de",
  "pt",
  "it",
  "pl",
  "tr",
  "ru",
  "ar",
  "hi",
  "ja",
  "zh",
  "ko",
  "vi",
  "id",
];

export const languageOption = (code: UiLanguage) =>
  LANGUAGES.find((l) => l.code === code) ?? LANGUAGES[0];

/** What is lit when the page opens: a choice made earlier, else the computer's own language. */
export function startLanguage({
  saved,
  picked,
  system,
}: {
  /** The language in the settings. English is also what they start with. */
  saved: UiLanguage;
  /** Someone chose `saved`, here or in Settings. */
  picked: boolean;
  system: string | undefined;
}): UiLanguage {
  return picked || saved !== "en" ? saved : normalizeLanguage(system);
}

export function stepLanguage(from: UiLanguage, by: number): UiLanguage {
  const count = WELCOME_LANGUAGES.length;
  return WELCOME_LANGUAGES[(WELCOME_LANGUAGES.indexOf(from) + by + count) % count];
}

/** Where a name stands in the line: the picked one in the middle, or first. */
export function rowPlace(
  code: string,
  picked: string,
  align: "center" | "start",
  all: readonly string[] = WELCOME_LANGUAGES,
): number {
  const count = all.length;
  const after = all.indexOf(code) - all.indexOf(picked) + count;
  return (after + (align === "center" ? Math.ceil(count / 2) - 1 : 0)) % count;
}

const plain = (s: string) =>
  s
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "");

/** The first language whose own or English name starts with what was typed. */
export function findLanguage(typed: string): UiLanguage | null {
  const start = plain(typed);
  return (
    WELCOME_LANGUAGES.find((code) => {
      const { label, nativeLabel } = languageOption(code);
      return plain(nativeLabel).startsWith(start) || plain(label).startsWith(start);
    }) ?? null
  );
}

/** Where a key leads in the big list. null when it is not one of its keys. */
export function gridStep(at: number, key: string, cols: number, rtl: boolean): number | null {
  const last = WELCOME_LANGUAGES.length - 1;
  if (key === "Home") return 0;
  if (key === "End") return last;
  const by = {
    ArrowRight: rtl ? -1 : 1,
    ArrowLeft: rtl ? 1 : -1,
    ArrowDown: cols,
    ArrowUp: -cols,
  }[key];
  if (by === undefined) return null;
  return at + by < 0 || at + by > last ? at : at + by;
}

/** Heights over the middle, in window heights, and the pier's measures in units of the water. */
const UNIT = 1.7 / 40;
const EYE = 1.35;
export const DECK = 1.62;
export const LAMP_GAP = 5.4;

export type NightLayout = {
  /** One unit of the water shader at the pier, in pixels. */
  unit: number;
  /** Height of the horizon over the middle, as the shader takes it. */
  lift: number;
  horizon: number;
  /** The pier's boards. */
  deck: number;
  font: number;
  baseline: number;
  pierStart: number;
  lamps: number[];
};

/** Upright windows get a higher horizon and a smaller word. */
export const isTallWindow = (w: number, h: number) => w / h < 0.8;

/**
 * The night picture for a window. `wide` is the word's width at a font size of 1. It shrinks to
 * fit, and the pier always starts just before it.
 */
export function nightLayout(w: number, h: number, wide: number, tallScript: boolean): NightLayout {
  const narrow = isTallWindow(w, h);
  const unit = UNIT * h;
  const lift = narrow ? 0.1 : 0.075;
  const tall = (narrow ? 0.15 : 0.262) * h * (tallScript ? 0.8 : 1);
  const font = Math.min(tall, ((narrow ? 0.8 : 0.62) * w) / wide);
  const horizon = h * (0.5 - lift);
  const deck = horizon - (DECK - EYE) * unit;
  const half = (font * wide) / 2;
  const lamps: number[] = [];
  for (let x = w / 2 + half + 3.2 * unit; x < w + unit && lamps.length < 9; x += LAMP_GAP * unit)
    lamps.push(x);
  return {
    unit,
    lift,
    horizon,
    deck,
    font,
    baseline: deck - 0.24 * font,
    pierStart: w / 2 - half - 1.7 * unit,
    lamps,
  };
}

/**
 * The largest the word may be by day to end before the pier, and in a low window, where it stands
 * higher, before the boat. An upright window has no room beside it.
 */
export function dayWordSize(w: number, h: number, wide: number): number {
  return w / h < 1.2 ? w : Math.round((w - (h < 960 ? 0.655 : 0.551) * h - 110) / wide);
}

/** The size of the question after the welcome: smaller than hello, and by day beside the boat. */
export function questionSize(w: number, h: number, wide: number, time: TimeOfDay): number {
  const largest = Math.min(68, h * 0.09);
  const room = w * (w <= 700 ? 0.86 : 0.8);
  const fits = time === "day" ? Math.min(room / wide, dayWordSize(w, h, wide)) : room / wide;
  return Math.round(Math.max(20, Math.min(largest, fits)) * 10) / 10;
}

/** How large the water is drawn, against its full size. */
export const WATER_SIZES = [1, 0.72, 0.52, 0.38];
/** The average time between two pictures above which it is not smooth, in milliseconds. */
const SLOW_MS = 23;

export type Pace = {
  level: number;
  /** Too slow even at the smallest size: the water stands still. */
  still: boolean;
  slow: number;
  /** How slow it was one size up. */
  before: number | null;
  settled: boolean;
};
export const STEADY: Pace = { level: 0, still: false, slow: 0, before: null, settled: false };

/**
 * Takes the average time between pictures of the last second or so. One slow second is no reason:
 * Pier is starting up behind this page.
 */
export function paceWater(pace: Pace, ms: number): Pace {
  if (pace.settled || pace.still) return pace;
  if (ms <= SLOW_MS) return { ...pace, slow: 0 };
  if (pace.slow === 0) return { ...pace, slow: 1 };
  // Smaller water was no faster, so something else is slow, or the screen shows no more pictures.
  if (pace.before !== null && ms > pace.before * 0.9)
    return { level: pace.level - 1, still: false, slow: 0, before: null, settled: true };
  if (pace.level === WATER_SIZES.length - 1) return { ...pace, still: true };
  return { ...pace, level: pace.level + 1, slow: 0, before: ms };
}
