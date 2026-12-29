import { useCallback, useMemo } from "react";
import { wantedFirst, type Voice } from "@/lib/anime-source";
import type { Meta } from "@/lib/cinemeta";
import type { ScoredStream } from "@/lib/streams/types";
import { goodEnough, languageFirst, understood, type Wish } from "./choose";
import { useWish } from "./use-wish";

type Remembered = {
  /** The very file of this film or episode from before. */
  same: (s: ScoredStream) => boolean;
  /** The source of the episode before this one. */
  series: (s: ScoredStream) => boolean;
};

/** The order in which sources are tried by themselves: the best in a language of theirs first. */
export function autoOrder(
  ranked: ScoredStream[],
  wish: Wish,
  isCached: (s: ScoredStream) => boolean,
  remembered: Remembered,
): ScoredStream[] {
  // What waits for a download, or may be another title, is no answer in whatever language.
  const later = (s: ScoredStream) => (s.nameAbsent ? 2 : 0) + (!isCached(s) && !s.ytId ? 1 : 0);
  const ordered = languageFirst(ranked, wish, later);
  const top = ranked[0];
  // What was watched before goes on, unless another language was chosen for this title since. The
  // next episode keeps its source only in a language they understand.
  const leads =
    !!top &&
    ((!wish.only && remembered.same(top)) || (remembered.series(top) && understood(top, wish)));
  return leads ? [top, ...ordered.filter((s) => s !== top)] : ordered;
}

/** The same for the desktop's list and Big Picture's. */
export function useAutoOrder({
  meta,
  anime,
  live,
  wanted,
  ranked,
  withHost,
  isCached,
  remembered,
}: {
  meta: Meta;
  anime: boolean;
  live: boolean;
  /** Chosen on the page of this title. */
  wanted: Voice | null;
  ranked: ScoredStream[];
  /** Together everybody plays what the host does. */
  withHost: boolean;
  isCached: (s: ScoredStream) => boolean;
  remembered: Remembered;
}) {
  const voice = wanted === "sub" || wanted === "dub" ? (wanted as "sub" | "dub") : null;
  const base = useWish(meta, anime, voice ? null : wanted, !live);
  const wish = useMemo<Wish>(() => (voice ? { ...base, voice } : base), [base, voice]);
  const candidates = useMemo(() => {
    if (live) return ranked;
    const first = wantedFirst(ranked, voice);
    return withHost ? first : autoOrder(first, wish, isCached, remembered);
  }, [ranked, voice, live, withHost, wish, isCached, remembered]);
  const langFits = useCallback((s: ScoredStream) => live || goodEnough(s, wish), [live, wish]);
  return { candidates, langFits, wish };
}
