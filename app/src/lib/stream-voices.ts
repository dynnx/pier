import { parseLanguages } from "@/lib/streams/parser/parser-language";
import type { ScoredStream } from "@/lib/streams/types";

/** What is heard: the original voices with subtitles, other voices, or both in one file. */
export type Voices = "sub" | "dub" | "dual";
export type KnownVoices = { kind: Voices; languages: string[] };

type Said = {
  name?: string | null;
  title?: string | null;
  description?: string | null;
  audioLanguages?: string[] | null;
  behaviorHints?: { filename?: string };
  resolvedFilename?: string | null;
};

const word = (words: string, flags = "iu") =>
  new RegExp(`(?<![\\p{L}\\d])(?:${words})(?![\\p{L}\\d])`, flags);
const LANGUAGE =
  "arabic|chinese|english|eng|en|french|fre|fr|german|ger|de|hindi|hin|indonesian|italian|ita|it|japanese|jpn|jp|korean|polish|portuguese|por|pt(?:-br)?|russian|rus|spanish|spa|es|turkish|vietnamese";
const SUBS = "sub(?:s|bed|titled|titles?)?";
/** Not there at all, so it may not count as there. */
const WITHOUT = word(
  `(?:no|not|non|without|w/o)[\\s._-]*(?:english[\\s._-]*)?(?:dub(?:s|bed)?|${SUBS})`,
  "giu",
);
/** "Subs: English, Spanish" or a speech bubble: what follows it is written, not spoken. */
const SUBS_LIST =
  /(?:(?<![\p{L}\d])(?:sub(?:s|titles?)?|legendas?)\s*[:：]|legendas(?![\p{L}])|💬)[^\n|]*/giu;
/** "English Subs", "Sub English": that language is the one of the subtitles. */
const SUBS_IN = new RegExp(
  // "ITA SUB ENG" is heard in the first and read in the second; "ENG SUB GERMAN DUB" the other way.
  `(?<![\\p{L}\\d])(?:(?:${LANGUAGE})[\\s._-]*(?=${SUBS}(?![\\p{L}\\d])(?![\\s._-]+(?:${LANGUAGE})(?![\\p{L}\\d])(?![\\s._-]*(?:dub|audio|sub))))|(?<=(?<!\\p{L})${SUBS}[\\s._(-]*)(?:${LANGUAGE})(?![\\p{L}\\d])(?![\\s._-]*(?:dub|audio)))`,
  "giu",
);
const BOTH = word(
  "(?:dual|multi)[\\s._-]*audio|sub(?:bed)?\\s*(?:and|&|\\+|\\/|\\|)\\s*dub(?:bed)?|dub(?:bed)?\\s*(?:and|&|\\+|\\/|\\|)\\s*sub(?:bed)?",
);
const VOST = "vostfr|vosta?";
/** "Multi" or "Dual" by itself; before "sub" it is about subtitles. */
const SEVERAL =
  /(?<![\p{L}\d])(?:dual(?!!)|multi)(?![\p{L}\d]|[\s._-]*(?:(?:lang(?:uage)?|eng(?:lish)?)[\s._-]*)?(?:[em][\s._-]?)?sub|[\s._-]*vost)/iu;
const DUB = word(
  `(?:(?:${LANGUAGE})[\\s._-]*)?dub(?:s|bed)?|dublado|doblad[oa]|synchronisiert|truefrench|vff|vfq`,
);
const SUBBED = `${VOST}|legendado|subtitulado|omu`;
/** Not "E-Sub": beside a list of languages it only adds that there are subtitles too. */
const SUB = word(
  `(?:(?:soft|hard|multi|eng|english)[\\s._-]*)?(?<![\\s._[(-][em][\\s._-])${SUBS}|${SUBBED}`,
);
/** Says nothing about the voices of a film, which are the original ones without a word for it. */
const FOREIGN_SUB = word(SUBBED);
const FOREIGN_SUBS = word(SUBBED, "giu");
const WITH_SUBS = word("[em][\\s._-]?subs?");
const AUDIO = word("audio");
const FLAG = /\p{RI}\p{RI}/u;
const NO_LANGUAGE = /^(?:multi|unknown|)$/i;
const ORIGINAL = /^ja(?:pan|$)/i;
/** Anime made in China or Korea is spoken like that from the start. */
const MAYBE_ORIGINAL = /^(?:chinese|korean)$/i;

/**
 * The languages that are spoken in it. A short word of a title can look like one ("Dan Da Dan"),
 * so the rarer ones count only where they are written out or shown as a flag.
 */
function languagesOf(spoken: string[], whole: string, text: string): string[] {
  const named = [...new Set(spoken.filter((l) => !NO_LANGUAGE.test(l)))];
  if (!whole) return named;
  const left = text === whole ? null : new Set(parseLanguages(text));
  const low = text.toLowerCase();
  return named.filter(
    (l) =>
      (!left || left.has(l)) &&
      (ORIGINAL.test(l) || l === "English" || FLAG.test(text) || low.includes(l.toLowerCase())),
  );
}

/**
 * What is spoken in a source, as far as it says so itself. null is "not known", and then nothing
 * may be claimed. Only anime can be read from its languages alone: its original one is known.
 */
export function voicesOf(s: Said, isAnime = true): KnownVoices | null {
  const whole = [s.name, s.title, s.description, s.behaviorHints?.filename, s.resolvedFilename]
    .filter(Boolean)
    .join("\n");
  const text = whole.replace(WITHOUT, " ").replace(SUBS_LIST, " ");
  const spoken = s.audioLanguages ?? [];
  const named = languagesOf(spoken, whole, text.replace(SUBS_IN, " "));
  const others = named.filter((l) => !ORIGINAL.test(l));
  const both = named.length > others.length && others.length > 0;
  const dub = DUB.test(text);
  const several = whole ? SEVERAL.test(text) : spoken.includes("Multi");

  if (BOTH.test(text) || (several && (isAnime || dub))) return { kind: "dual", languages: others };
  if (dub) return { kind: both ? "dual" : "dub", languages: others.length ? others : named };
  if (!isAnime) return FOREIGN_SUB.test(text) ? { kind: "sub", languages: [] } : null;
  const sub = SUB.test(text);
  if (both) return { kind: "dual", languages: others };
  if (named.length > others.length) return { kind: "sub", languages: [] };
  // A language beside "Sub" is the one of the subtitles, unless it is called the audio.
  if (sub && !(others.length && AUDIO.test(text))) return { kind: "sub", languages: [] };
  if (others.length)
    return others.some((l) => MAYBE_ORIGINAL.test(l)) ? null : { kind: "dub", languages: others };
  return WITH_SUBS.test(text) ? { kind: "sub", languages: [] } : null;
}

/** The words of a source without those about its subtitles: "Eng Subs", "VOSTFR", "Subs: French". */
export const withoutSubtitleWords = (text: string): string =>
  text
    .replace(WITHOUT, " ")
    .replace(SUBS_LIST, " ")
    .replace(SUBS_IN, " ")
    .replace(FOREIGN_SUBS, " ");

const read = new WeakMap<ScoredStream, KnownVoices | null>();
/** The same for a source of a list, read once however often the list is drawn. */
export function streamVoices(s: ScoredStream, isAnime: boolean): KnownVoices | null {
  if (!isAnime) return voicesOf(s, false);
  let known = read.get(s);
  if (known === undefined) read.set(s, (known = voicesOf(s)));
  return known;
}
