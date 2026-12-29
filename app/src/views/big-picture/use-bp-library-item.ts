import { useEffect, useState } from "react";
import { useAuth } from "@/lib/auth";
import { CLOUD_OK, libraryGetOne, type LibraryItem } from "@/lib/stremio";
import { isNuvioProviderActive, resolveNuvioProfileIndex } from "@/lib/nuvio/nuvio-sync";
import { readCachedNuvioPlaybackItems } from "@/lib/nuvio/nuvio-playback";
import { readCachedNuvioLibrary } from "@/lib/nuvio/nuvio-library";

/**
 * The account's own record of one title. The recency capped Continue Watching list misses
 * anything older than its top slice and is keyed on tt ids, so tmdb metas never match.
 * Resolve per title the way the desktop detail view does. Fails when the account can't answer.
 */
export async function accountRecord(
  authKey: string | null,
  metaId: string,
  imdbId: string | null,
): Promise<LibraryItem | null> {
  if (metaId.startsWith("simkl:")) return null;
  const candidates: string[] = [];
  if (metaId.startsWith("tt")) candidates.push(metaId);
  if (imdbId?.startsWith("tt") && !candidates.includes(imdbId)) candidates.push(imdbId);
  if (!metaId.startsWith("tt") && CLOUD_OK.test(metaId)) candidates.push(metaId);
  if (candidates.length === 0) return null;

  if (isNuvioProviderActive()) {
    try {
      const slot = resolveNuvioProfileIndex();
      const playback = readCachedNuvioPlaybackItems(slot);
      const matchPlayback = playback.find((p) => candidates.includes(p._id));
      if (matchPlayback) return matchPlayback;
      const saved = readCachedNuvioLibrary(slot).find((l) => candidates.includes(l.content_id));
      if (!saved) return null;
      const added = (saved.added_at ? new Date(saved.added_at) : new Date()).toISOString();
      return {
        _id: saved.content_id,
        type: (saved.content_type || "movie") as "movie" | "series",
        name: saved.name,
        poster: saved.poster ?? undefined,
        background: saved.background ?? undefined,
        state: { timeOffset: 0, duration: 0 },
        removed: false,
        temp: false,
        _ctime: added,
        _mtime: added,
        external: "nuvio",
      };
    } catch {
      return null;
    }
  }

  if (!authKey) return null;
  let failure: unknown;
  for (const id of candidates) {
    try {
      const found = await libraryGetOne(authKey, id, true);
      if (found) return found;
    } catch (error) {
      failure ??= error;
    }
  }
  if (failure) throw failure;
  return null;
}

/** `known` is false until the account has answered, and stays false when it could not. */
export function useBpLibraryItem(
  metaId: string,
  imdbId: string | null,
): { item: LibraryItem | null; known: boolean } {
  const { authKey } = useAuth();
  const [answer, setAnswer] = useState<{ asked: string; item: LibraryItem | null } | null>(null);
  const asked = `${authKey}|${metaId}|${imdbId}`;

  useEffect(() => {
    let cancelled = false;
    accountRecord(authKey, metaId, imdbId).then(
      (item) => {
        if (!cancelled) setAnswer({ asked, item });
      },
      () => {},
    );
    return () => {
      cancelled = true;
    };
  }, [authKey, metaId, imdbId]);

  const known = answer?.asked === asked;
  return { item: known ? answer.item : null, known };
}
