import { childIsOpen } from "@/lib/child-open";
import { subtitleClassificationLabels } from "@/lib/subtitles/classification-labels";
import {
  isKnownLanguage,
  isUndeterminedLang,
  languageName,
  trackLanguageName,
} from "@/lib/subtitles/language";

/** A sound or subtitle track, or a subtitle found online. */
type Track = {
  kind?: "audio" | "subtitle";
  lang?: string;
  title?: string;
  label?: string;
  channels?: string;
  channelCount?: number;
  forced?: boolean;
  hearingImpaired?: boolean;
  foreignOnly?: boolean;
  machineTranslated?: boolean;
};

const COMMENTARY = /\bcomment|\bkommentar|\bcomentario|\bcomentário|コメンタリー|评论|解说/i;
const FORCED = /\bforced\b/i;
const HARD_OF_HEARING = /\b(sdh|cc)\b|hearing|hörgesch|malentendant/i;
const LAYOUTS: Record<number, string> = { 6: "5.1", 7: "6.1", 8: "7.1" };

function sound(track: Track, t: (key: string) => string): string | undefined {
  if (track.kind !== "audio") return undefined;
  if (track.channelCount === 2 || /^stereo/i.test(track.channels ?? "")) return t("Stereo");
  if (track.channelCount) return LAYOUTS[track.channelCount];
  return /^[5-7]\.1/.exec(track.channels ?? "")?.[0];
}

/**
 * What a child reads for each of these: the language and what kind it is. The words in the file can
 * carry the name of a group or a website. A language that is there again gets a number.
 */
export function namesForChild(tracks: readonly Track[], t: (key: string) => string): string[] {
  const seen = new Map<string, number>();
  return tracks.map((track) => {
    const isKnown = isKnownLanguage(track.lang) && !isUndeterminedLang(track.lang);
    const language = isKnown
      ? trackLanguageName(track.lang, track.title)
      : t(track.kind === "audio" ? "Track" : "Subtitle");
    const nth = (seen.get(language) ?? 0) + 1;
    seen.set(language, nth);
    const words = `${track.title ?? ""} ${track.label ?? ""}`;
    const written = track.kind !== "audio";
    const kinds = subtitleClassificationLabels(
      {
        ...track,
        forced: written && (track.forced || FORCED.test(words)),
        hearingImpaired: track.hearingImpaired || (written && HARD_OF_HEARING.test(words)),
      },
      t,
    ).map(({ label }) => label);
    return [
      nth > 1 ? `${language} ${nth}` : language,
      ...kinds,
      COMMENTARY.test(words) && t("Commentary"),
      sound(track, t),
    ]
      .filter(Boolean)
      .join(" · ");
  });
}

type Names = { t: (key: string) => string; size: number; names: string[] };

/** The names of the last lists, so a long list isn't gone through again for each of its rows. */
const lists = new WeakMap<readonly Track[], Names>();

function namesOf(tracks: readonly Track[], t: Names["t"]): string[] {
  const last = lists.get(tracks);
  if (last?.t === t && last.size === tracks.length) return last.names;
  const names = namesForChild(tracks, t);
  lists.set(tracks, { t, size: tracks.length, names });
  return names;
}

/** A language as a heading. What a file calls one can be any words, so a child reads known ones. */
export function shownLanguageName(lang: string): string {
  return childIsOpen() && !isKnownLanguage(lang) ? "Unknown" : languageName(lang);
}

/** The name of one of `all` in a child's profile, and null for everyone else. */
export function childTrackName<T extends Track>(
  track: T,
  all: readonly T[],
  t: (key: string) => string,
): string | null {
  if (!childIsOpen()) return null;
  const at = all.indexOf(track);
  return at < 0 ? namesForChild([track], t)[0] : namesOf(all, t)[at];
}
