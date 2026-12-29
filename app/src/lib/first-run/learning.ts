import type { Settings } from "@/lib/settings";
import { languageName } from "@/lib/subtitles/language";
import { sublingCode as supportedCode, sublingTvOf } from "@/lib/subling/tv/config";
import { NO_SUBLING_YET } from "@/lib/subling/shown";
import { filmLanguageOf, sublingCode, type FilmLanguage } from "./films";

/** What the first run saves about subtitles and learning. */
export type LearningChoice = {
  /** The viewer's own language, which is Pier's. There may be no preview in it. */
  native: string;
  /** The language of the film they picked, which is what they would learn. */
  film: FilmLanguage;
  learning: boolean;
  /** They pressed a film. Otherwise it is only the one the preview started with. */
  picked?: boolean;
};

/**
 * Whether the language learned until now stays: the welcome has films in nine languages, and
 * somebody learning another one who only goes on has not chosen the film that happened to play.
 */
function keepsLanguage(was: Settings["sublingTv"] | undefined, choice: LearningChoice): boolean {
  if (!was?.on || !choice.learning || was.learning === sublingCode(choice.native)) return false;
  const film = filmLanguageOf(was.learning);
  if (film && film === filmLanguageOf(choice.native)) return false;
  return !choice.picked || film === choice.film;
}

/**
 * The settings the choice changes. Learning turns Subling on for the film's language (in the
 * player and on the TV); not learning turns that off but leaves the player's Subling overlay as it
 * was before the question: on for whoever had it, off on a new Pier (`startedWithout`), also when
 * they first said yes. The viewer's own language joins the front of the subtitle list when it is
 * missing, since that is what the preview showed.
 */
export function learningPatch(
  settings: Pick<Settings, "sublingTv" | "preferredSubLangs">,
  choice: LearningChoice,
  startedWithout = false,
): Partial<Settings> {
  const own = languageName(choice.native);
  // A list that already has the viewer's language keeps its order (an older install chose it).
  const preferredSubLangs = settings.preferredSubLangs.includes(own)
    ? settings.preferredSubLangs
    : [own, ...settings.preferredSubLangs];
  if (!choice.learning) {
    return {
      sublingTv: { ...settings.sublingTv, on: false },
      preferredSubLangs,
      ...(startedWithout ? NO_SUBLING_YET : {}),
    };
  }
  if (keepsLanguage(settings.sublingTv, choice))
    return { sublingInPlayer: true, preferredSubLangs };
  return {
    sublingInPlayer: true,
    sublingTv: {
      ...settings.sublingTv,
      on: true,
      learning: sublingCode(choice.film),
      changed: true,
    },
    preferredSubLangs,
  };
}

/** Setup skipped before the question was answered: plain subtitles, in Pier's own language. */
export function skippedLanguages(
  settings: Pick<Settings, "preferredSubLangs">,
  native: string,
): Partial<Settings> | null {
  if (settings.preferredSubLangs.join() !== "English") return null;
  const own = languageName(native);
  return { preferredSubLangs: own === "English" ? ["English"] : [own, "English"] };
}

/**
 * The pair Subling itself is told about, or null when learning is off or both stay as they were.
 * Pier in another language than Subling translates into is told, also when the learned one stays.
 */
export function sublingPair(
  choice: LearningChoice,
  was?: Settings["sublingTv"],
): { learning: string; native: string } | null {
  if (!choice.learning) return null;
  if (!was || !keepsLanguage(was, choice))
    return { learning: sublingCode(choice.film), native: sublingCode(choice.native) };
  const now = sublingTvOf({ sublingTv: was });
  const native = supportedCode(choice.native);
  return !native || native === now.native ? null : { learning: now.learning, native };
}

/**
 * What going on from the question saves. Somebody can go on, come back and choose again, so without
 * a new pick the language learned `before` the first run counts, not what the last try saved.
 */
export function savedLearning(
  settings: Pick<Settings, "sublingTv" | "preferredSubLangs">,
  before: Settings["sublingTv"],
  choice: LearningChoice,
  startedWithout = false,
): { patch: Partial<Settings>; pair: { learning: string; native: string } | null } {
  const now = settings.sublingTv;
  const changed = now.on !== before.on || now.learning !== before.learning;
  if (choice.picked || !choice.learning || !changed || !keepsLanguage(before, choice))
    return { patch: learningPatch(settings, choice, startedWithout), pair: sublingPair(choice, now) };
  const was = sublingTvOf({ sublingTv: before });
  return {
    patch: {
      ...learningPatch({ ...settings, sublingTv: before }, choice),
      sublingTv: { ...now, on: true, learning: before.learning, changed: true },
    },
    pair: { learning: was.learning, native: supportedCode(choice.native) || was.native },
  };
}

/**
 * Learning-only parts of Pier (the Cards item, Watch and learn) follow Subling's learning switch,
 * which is off until someone turns it on. The player overlay (sublingInPlayer) is on for everyone
 * who used Pier before it had to be chosen, so it says nothing about learning.
 */
export function learningOn(settings: Pick<Settings, "sublingTv">, kid: boolean): boolean {
  return !kid && settings.sublingTv.on;
}
