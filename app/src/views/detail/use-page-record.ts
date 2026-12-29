import { useEffect, useRef, useState } from "react";
import { activeScopedProfileId } from "@/lib/active-profile-id";
import type { LibraryItem } from "@/lib/stremio";

/**
 * What the account says about the open title: its place and its ticks. The page stays open when
 * another profile takes over, and that one must not see, or untick, what the last one watched.
 */
export function usePageRecord(metaId: string, authKey: string | null) {
  const [libraryItem, setLibraryItem] = useState<LibraryItem | null>(null);
  const [stremioWatched, setStremioWatched] = useState<Set<string>>(new Set());
  const [nuvioEpisodeProgress, setNuvioEpisodeProgress] = useState<{
    season: number;
    episode: number;
    t: number;
    /** Written down as the next one, never begun. */
    fresh?: boolean;
  } | null>(null);
  const owner = JSON.stringify([metaId, authKey, activeScopedProfileId()]);
  const held = useRef(owner);
  useEffect(() => {
    if (held.current === owner) return;
    held.current = owner;
    setLibraryItem(null);
    setStremioWatched(new Set());
    setNuvioEpisodeProgress(null);
  }, [owner]);
  return {
    libraryItem,
    setLibraryItem,
    stremioWatched,
    setStremioWatched,
    nuvioEpisodeProgress,
    setNuvioEpisodeProgress,
  };
}
