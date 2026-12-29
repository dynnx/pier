import { voicesOf } from "@/lib/stream-voices";
import { isKnownLanguage, languageName, normalizeLang } from "@/lib/subtitles/language";
import { speaks, spokenIn, type Heard } from "./spoken";

/** Who is watching what: everything the order of sources depends on. */
export type Wish = {
  /** The languages somebody understands, best first. */
  mine: string[];
  /** The language a title was made in, as a code or a name; anime is Japanese unless it says so. */
  original?: string | null;
  anime?: boolean;
  /** What somebody mainly watches; "sub" is the original sound with subtitles. */
  voice?: "none" | "sub" | "dub";
  /** Chosen on the page for this one title, before everything else. */
  only?: string | null;
};

export type Fit =
  /** In a language of theirs. */
  | "mine"
  /** It says "Multi", or nothing at all, and nobody knows what the title was made in. */
  | "unsure"
  /** The original sound, to be read along. */
  | "original"
  /** Spoken over in a language they do not understand. */
  | "foreign";

export const originalOf = (w: Pick<Wish, "original" | "anime">): string | null => {
  const code = normalizeLang(w.original);
  return code && isKnownLanguage(code) ? languageName(code) : w.anime ? "Japanese" : null;
};

/** What a source is to somebody, and how far down their list its language stands. */
export function fitOf(s: Heard, w: Wish): { fit: Fit; at: number } {
  const { languages, several } = spokenIn(s);
  const wanted = w.only ? [w.only] : w.mine;
  const original = originalOf(w);
  for (const [at, language] of wanted.entries()) {
    const how = speaks(languages, language);
    if (how) return { fit: "mine", at: how === "yes" ? at : at + 0.5 };
  }
  // Nothing said: a release without a word for it has the voices the title was made with.
  if (!languages.length && !several) {
    const dub = voicesOf(s, w.anime)?.kind === "dub";
    if (dub || !original) return { fit: "unsure", at: 0 };
    const at = wanted.findIndex((l) => speaks([original], l));
    return at < 0 ? { fit: "original", at: 0 } : { fit: "mine", at };
  }
  // "Multi, French" may hold it, but nobody has seen it: after all that surely do.
  if (several) return { fit: "unsure", at: languages.length ? 1 : 0 };
  if (original && speaks(languages, original)) return { fit: "original", at: 0 };
  return { fit: original ? "foreign" : languages.length ? "foreign" : "unsure", at: 0 };
}

/** The place of a source: a better picture never beats a language they understand. */
export function languagePlace(s: Heard, w: Wish): number {
  const { fit, at } = fitOf(s, w);
  const original = originalOf(w);
  const { languages, several } = spokenIn(s);
  const hasOriginal =
    (!!original && !!speaks(languages, original)) ||
    (!languages.length && !several && voicesOf(s, w.anime)?.kind !== "dub") ||
    (several && !!w.anime);
  // With subtitles the original comes first, unless a language was chosen for this title.
  if (w.voice === "sub" && !w.only)
    return hasOriginal ? 0 : fit === "mine" ? 10 + at : fit === "unsure" ? 30 : 50;
  // Anime starts with the voices it was made with as readily as with their own language.
  if (w.anime && w.voice !== "dub" && !w.only && hasOriginal) return 0;
  if (fit === "mine") return w.anime && w.voice !== "dub" && !w.only ? 0 : at;
  // Spoken over, only not in which language: the original is better.
  if (fit === "unsure" && !several && !hasOriginal) return 45;
  if (fit === "unsure") return 20 + at;
  return fit === "original" ? 40 : 60;
}

/** Their languages first, each in the order it had. Nothing is left out. */
export function languageFirst<T extends Heard>(
  streams: T[],
  w: Wish,
  later?: (s: T) => number,
): T[] {
  if (!w.only && !w.mine.length && w.voice !== "sub") return streams;
  return streams
    .map((s, i) => ({ s, i, place: 100 * (later?.(s) ?? 0) + languagePlace(s, w) }))
    .sort((a, b) => a.place - b.place || a.i - b.i)
    .map((x) => x.s);
}

/** Good enough to start with, without waiting for what others may still find. */
export function goodEnough(s: Heard, w: Wish): boolean {
  if (!w.only && !w.mine.length) return true;
  const { languages, several } = spokenIn(s);
  return (
    languagePlace(s, w) < 20 ||
    (!languages.length && !several && voicesOf(s, w.anime)?.kind !== "dub")
  );
}

/** In a language of theirs or the original sound; not another dub, or one that may only have it. */
export const understood = (s: Heard, w: Wish): boolean =>
  goodEnough(s, w) || (!w.only && fitOf(s, w).fit === "original");
