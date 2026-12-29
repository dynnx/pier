import type { Settings } from "@/lib/settings/types";
import { normalizeLanguage } from "@/lib/i18n/languages";
import { isKnownLanguage, languageName, normalizeLang } from "@/lib/subtitles/language";
import { originalOf } from "./choose";
import { sameLanguage } from "./catalog";

/*
 * "Languages I understand" is `preferredLanguages`, which every version of Pier and every device
 * already keeps. The lists for sound and for subtitles follow it until somebody sets them by hand.
 * In settings from before it only sorted the sources, so an update never changes the other two.
 */
type Lists = Pick<Settings, "preferredLanguages" | "preferredAudioLangs" | "preferredSubLangs">;

const isJapanese = (l: string) => sameLanguage(l, "Japanese");
const same = (a: string[], b: string[]) =>
  a.length === b.length && a.every((l, i) => sameLanguage(l, b[i]));
const list = (l: unknown): string[] =>
  Array.isArray(l) ? l.filter((x) => typeof x === "string") : [];

/** The languages to hear, best first: the list for sound where somebody has set one by hand. */
export function soundOf(s: Lists, original: string | null | undefined): string[] {
  const mine = list(s.preferredLanguages);
  if (audioFollows(s) || soundAsItCame(s)) return mine;
  const made = originalOf({ original });
  const audio = list(s.preferredAudioLangs).flatMap((l) =>
    /^original$/i.test(l) ? (made ?? []) : l,
  );
  return [...audio, ...mine.filter((l) => !audio.some((a) => sameLanguage(a, l)))];
}

/** Sound: their languages, and Japanese after them for anime as from the start. */
export const audioFor = (mine: string[]): string[] =>
  !mine.length ? [] : mine.some(isJapanese) ? mine : [...mine, "Japanese"];

/** Whether the sound goes by the languages somebody understands, or by a list of its own. */
export function audioFollows(s: Lists): boolean {
  const mine = list(s.preferredLanguages);
  const audio = list(s.preferredAudioLangs);
  return !audio.length || same(audio, mine) || same(audio, audioFor(mine));
}
export function subtitlesFollow(s: Lists): boolean {
  const subs = list(s.preferredSubLangs);
  return !subs.length || same(subs, list(s.preferredLanguages));
}

/** The list for sound as Pier came, so nobody has chosen it yet. */
const soundAsItCame = (s: Lists) => same(list(s.preferredAudioLangs), ["English", "Japanese"]);

/** What changes when the languages do. A list that was set by hand stays as it is. */
export function withLanguages(s: Lists, mine: string[]): Partial<Settings> {
  return {
    preferredLanguages: mine,
    ...(audioFollows(s) ? { preferredAudioLangs: audioFor(mine) } : {}),
    ...(subtitlesFollow(s) ? { preferredSubLangs: mine } : {}),
  };
}

/**
 * What somebody understands who has not said it: the language Pier is in, with English behind it.
 * Where Pier does not speak the computer's language, that one. English chosen on a computer in a
 * language Pier does speak is a choice.
 */
function understood(ui: string, computer?: string): string[] {
  const unspoken = normalizeLanguage(computer) === "en" && isKnownLanguage(computer);
  const own = ui !== "en" ? ui : unspoken ? normalizeLang(computer) : "en";
  return own === "en" ? ["English"] : [languageName(own), "English"];
}

/*
 * A list nobody has set is worked out whenever the settings are read. It is never saved and never
 * told to another device, so no version, update or order of devices can take it for a choice.
 * `languagesSaid` keeps, for each list, whether somebody set it (true), or whether it is from
 * before this was kept and stays as it is (false). A list that isn't named there is worked out.
 */
export const LANGUAGE_LISTS = {
  mine: { name: "preferredLanguages", start: ["English"] },
  audio: { name: "preferredAudioLangs", start: ["English", "Japanese"] },
  subs: { name: "preferredSubLangs", start: ["English"] },
} as const;
export type Which = keyof typeof LANGUAGE_LISTS;
export type LanguagesSaid = Partial<Record<Which, boolean>>;
type Held = Lists & Pick<Settings, "uiLanguage" | "languagesSaid">;
const WHICH = Object.keys(LANGUAGE_LISTS) as Which[];
const exactly = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
const isStart = (s: Partial<Lists>, which: Which) =>
  exactly(s[LANGUAGE_LISTS[which].name], LANGUAGE_LISTS[which].start);

/** Whether nobody has set this list, so that it is worked out here. */
export const isWorkedOut = (s: Pick<Settings, "languagesSaid">, which: Which): boolean =>
  !!s.languagesSaid && s.languagesSaid[which] === undefined;

/**
 * What a saved copy says about its lists. One from before says nothing: there the lists for sound
 * and subtitles stay, since English may have been chosen. A list that is not as it started was set
 * by a version that keeps no note of it.
 */
export function saidIn(saved: Partial<Lists> & { languagesSaid?: unknown }): LanguagesSaid {
  const held = saved.languagesSaid;
  const noted = !!held && typeof held === "object" && !Array.isArray(held);
  const said: LanguagesSaid = {};
  for (const which of WHICH) {
    const was = noted ? (held as Record<string, unknown>)[which] : undefined;
    const stays = !noted && which !== "mine";
    if (typeof was === "boolean") said[which] = was;
    else if (stays || (saved[LANGUAGE_LISTS[which].name] != null && !isStart(saved, which)))
      said[which] = false;
  }
  return said;
}

/** The settings with every list that nobody has set worked out. */
export function withWorkedOut<S extends Held>(s: S, computer = computerLanguage()): S {
  if (!s.languagesSaid || WHICH.every((which) => !isWorkedOut(s, which))) return s;
  const mine = isWorkedOut(s, "mine")
    ? understood(normalizeLanguage(s.uiLanguage), computer)
    : list(s.preferredLanguages);
  const next: Partial<Lists> = {};
  const put = (which: Which, value: string[]) => {
    const { name } = LANGUAGE_LISTS[which];
    if (isWorkedOut(s, which) && !exactly(s[name], value)) next[name] = value;
  };
  put("mine", mine);
  put("audio", audioFor(mine));
  put("subs", mine);
  return Object.keys(next).length ? { ...s, ...next } : s;
}
const computerLanguage = () => (typeof navigator === "undefined" ? undefined : navigator.language);

/** The settings as they are saved: a list that was worked out is as it started. */
export function withoutWorkedOut<S extends Held>(s: S): S {
  const next: Partial<Lists> = {};
  for (const which of WHICH) {
    const { name, start } = LANGUAGE_LISTS[which];
    if (isWorkedOut(s, which) && !isStart(s, which)) next[name] = [...start];
  }
  return Object.keys(next).length ? { ...s, ...next } : s;
}

/** Settings after a change. A list that becomes another one was set by somebody. */
export function changedSettings<S extends Held>(now: S, patch: Partial<S>): S {
  const next = { ...now, ...patch };
  if (!now.languagesSaid) return next;
  if (!patch.languagesSaid) {
    const set = WHICH.filter((which) => {
      const { name } = LANGUAGE_LISTS[which];
      return name in patch && !exactly(patch[name], now[name]);
    });
    if (set.length)
      next.languagesSaid = { ...now.languagesSaid, ...Object.fromEntries(set.map((w) => [w, true])) };
  }
  return withWorkedOut(next);
}

/**
 * The change that sets a list as another device has it. Null is "as it started", which is no
 * choice: the list is worked out again, or stays English where it did after the update.
 */
export function heardList(
  s: Pick<Settings, "languagesSaid">,
  which: Which,
  value: string[] | null,
): Partial<Settings> {
  const { [which]: was, ...others } = s.languagesSaid ?? {};
  const stays = was === false && which !== "mine" ? { [which]: false } : {};
  return {
    [LANGUAGE_LISTS[which].name]: value ?? [...LANGUAGE_LISTS[which].start],
    languagesSaid: { ...others, ...(value ? { [which]: true } : stays) },
  };
}

/** Sound or subtitles by the common list again. */
export const followAgain = (s: Lists, which: "audio" | "subtitles"): Partial<Settings> =>
  which === "audio"
    ? { preferredAudioLangs: audioFor(list(s.preferredLanguages)) }
    : { preferredSubLangs: list(s.preferredLanguages) };
