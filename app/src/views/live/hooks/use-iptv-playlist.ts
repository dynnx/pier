import { useCallback, useEffect, useRef, useState } from "react";
import { getCachedPlaylist, loadPlaylist, subscribePlaylists } from "@/lib/iptv/store";
import type { IptvPlaylist, IptvPlaylistSource } from "@/lib/iptv/types";

type PlaylistState =
  | { kind: "idle" }
  | { kind: "loading" }
  | { kind: "ready"; playlist: IptvPlaylist }
  | { kind: "error"; message: string };

export function useIptvPlaylist(source: IptvPlaylistSource | null): {
  state: PlaylistState;
  /** A new copy is on its way while the list from before stays. */
  refreshing: boolean;
  /** Why the last new copy didn't come, while the list from before stays. */
  failed: string | null;
  refresh: () => void;
} {
  const [state, setState] = useState<PlaylistState>({ kind: "idle" });
  const [tick, setTick] = useState(0);
  const [refreshing, setRefreshing] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);
  /** One press is one download, not one for every playlist opened after it. */
  const answered = useRef(0);

  useEffect(() => {
    setRefreshing(false);
    setFailed(null);
    if (!source) {
      setState({ kind: "idle" });
      return;
    }
    const id = source.id;
    let cancelled = false;
    const force = tick > answered.current;
    answered.current = tick;
    const before = force ? getCachedPlaylist(id) : null;
    setState(before ? { kind: "ready", playlist: before } : { kind: "loading" });
    setRefreshing(!!before);
    loadPlaylist(source, { force })
      .then((pl) => {
        if (cancelled) return;
        setState({ kind: "ready", playlist: pl });
      })
      .catch((e) => {
        if (cancelled) return;
        // A provider that doesn't answer now doesn't take away the channels from before.
        const kept = getCachedPlaylist(id);
        const message = e instanceof Error ? e.message : String(e);
        setState(kept ? { kind: "ready", playlist: kept } : { kind: "error", message });
        setFailed(kept ? message : null);
      })
      .finally(() => {
        if (!cancelled) setRefreshing(false);
      });
    const unsub = subscribePlaylists(() => {
      if (cancelled) return;
      const cached = getCachedPlaylist(id);
      if (cached) setState({ kind: "ready", playlist: cached });
    });
    return () => {
      cancelled = true;
      unsub();
    };
  }, [source?.id, source?.url, tick]);

  const refresh = useCallback(() => setTick((n) => n + 1), []);
  return { state, refreshing, failed, refresh };
}
