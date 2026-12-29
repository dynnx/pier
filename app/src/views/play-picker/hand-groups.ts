import { providerId, serverName, sourceKind, type AudioKind, type Voice } from "@/lib/anime-source";
import { streamVoices, type Voices } from "@/lib/stream-voices";
import { understood, type Wish } from "@/lib/my-languages/choose";
import { originOf } from "@/lib/streams/source-origin";
import { wordsOf } from "@/lib/streams/source-name";
import type { ScoredStream } from "@/lib/streams/types";

export type HandKind = "torrents" | "online";
export type HandGroup = {
  /** By what is heard while anybody says so, otherwise by where it comes from. */
  id: Voices | "unknown" | HandKind | "other" | "foreign";
  /** The language all of a group are spoken in; without one each row says its own. */
  language: string | null;
  streams: ScoredStream[];
};

/** A longer group shows this many first. */
export const FIRST_OF_GROUP = 8;

const ORDER: Record<AudioKind, HandGroup["id"][]> = {
  sub: ["sub", "dual", "dub", "unknown", "online", "torrents", "other", "foreign"],
  dub: ["dub", "dual", "sub", "unknown", "online", "torrents", "other", "foreign"],
};

/** The list as groups, each in the order the list had. Nothing is left out. */
export function handGroups(
  streams: ScoredStream[],
  isAnime: boolean,
  wanted: Voice | null,
  wish: Wish | null = null,
): HandGroup[] {
  const heard = (s: ScoredStream) => streamVoices(s, isAnime)?.kind;
  // Sub and Dub are words for anime; a film is in a language, which each row says.
  const byVoice = isAnime && streams.some(heard);
  const groups = new Map<HandGroup["id"], ScoredStream[]>();
  for (const s of streams) {
    const id = byVoice ? (heard(s) ?? "unknown") : placeOf(s, wish);
    const group = groups.get(id);
    if (group) group.push(s);
    else groups.set(id, [s]);
  }
  // A language that was chosen is a dub, unless it is the one anime is made in.
  const first = !wanted || wanted === "sub" || (isAnime && wanted === "Japanese") ? "sub" : "dub";
  return ORDER[first].flatMap((id) => {
    const of = groups.get(id);
    return of ? [{ id, language: byVoice ? oneLanguage(of, isAnime) : null, streams: of }] : [];
  });
}

/** Usenet and what does not say where it is from are no torrents, so they stand by themselves. */
function placeOf(s: ScoredStream, wish: Wish | null): HandGroup["id"] {
  if (wish && !understood(s, wish)) return "foreign";
  const origin = originOf(s);
  return origin === "torrent" ? "torrents" : origin === "online" ? "online" : "other";
}

export const languageOf = (s: ScoredStream, isAnime: boolean): string | null => {
  const languages = streamVoices(s, isAnime)?.languages ?? [];
  return languages.length === 1 ? languages[0] : null;
};

function oneLanguage(streams: ScoredStream[], isAnime: boolean): string | null {
  const first = languageOf(streams[0], isAnime);
  return first && streams.every((s) => languageOf(s, isAnime) === first) ? first : null;
}

/** The provider's own server, where it has more than one and the names are not just its own. */
export function serversIn(streams: ScoredStream[]): (s: ScoredStream) => string | null {
  const names = new Map<string, Set<string>>();
  for (const s of streams)
    if (sourceKind(s) === "online")
      names.set(providerId(s), (names.get(providerId(s)) ?? new Set()).add(serverName(s)));
  return (s) =>
    sourceKind(s) === "online" &&
    (names.get(providerId(s))?.size ?? 0) > 1 &&
    serverName(s) !== wordsOf(s.addonName)
      ? serverName(s)
      : null;
}
