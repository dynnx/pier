import { useCallback, useEffect, useRef, useState } from "react";
import { isAnimeMeta } from "./anime-id";
import { fillerOf, type EpisodeFiller } from "./anime-entry-filler";
import type { Meta } from "./cinemeta";
import type { PlayEpisode } from "./view";

export type FillerItem = { meta: Meta; episode?: PlayEpisode | null };

const keyOf = (meta: Meta, ep: PlayEpisode) =>
  `${ep.kitsuStreamId ?? meta.id}|${ep.season}|${ep.episode}|${ep.airDate ?? ""}`;

/**
 * The filler mark of each episode in a list of the player. The marks come after the list, so what
 * is asked for says which: undefined for what is no anime, null for no mark or not known yet.
 */
export function useEpisodeFiller(
  items: FillerItem[],
  { on, anime = false }: { on: boolean; anime?: boolean },
): (meta: Meta, episode: PlayEpisode | null | undefined) => EpisodeFiller | null | undefined {
  const [marks, setMarks] = useState<ReadonlyMap<string, EpisodeFiller>>(new Map());
  const isAnime = useCallback(
    (meta: Meta, ep: PlayEpisode) => anime || isAnimeMeta(meta) || !!ep.kitsuStreamId,
    [anime],
  );
  const asked = on ? items.filter((item) => item.episode && isAnime(item.meta, item.episode)) : [];
  const key = asked.map((item) => keyOf(item.meta, item.episode!)).join("\n");
  const askedRef = useRef(asked);
  askedRef.current = asked;

  useEffect(() => {
    if (!key) return;
    let left = false;
    const byShow = new Map<string, Array<{ meta: Meta; episode: PlayEpisode }>>();
    for (const { meta, episode } of askedRef.current) {
      const show = byShow.get(meta.id) ?? [];
      show.push({ meta, episode: episode! });
      byShow.set(meta.id, show);
    }
    for (const [metaId, show] of byShow) {
      void fillerOf(
        metaId,
        show.map((item) => item.episode),
      )
        .then((found) => {
          if (left || found.size === 0) return;
          setMarks((before) => {
            const next = new Map(before);
            for (const [i, mark] of found) next.set(keyOf(show[i].meta, show[i].episode), mark);
            return next;
          });
        })
        .catch(() => {});
    }
    return () => {
      left = true;
    };
  }, [key]);

  return useCallback(
    (meta, ep) => (ep && isAnime(meta, ep) ? (marks.get(keyOf(meta, ep)) ?? null) : undefined),
    [marks, isAnime],
  );
}
