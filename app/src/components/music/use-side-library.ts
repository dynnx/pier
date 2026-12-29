import { useCallback, useEffect, useState } from "react";
import { listMusicPlaylists } from "@/lib/music/library";
import { loadSpotifyLibraryPage, type SpotifyLibraryPlaylist } from "@/lib/music/spotify-library";
import type { MusicPlaylist } from "@/lib/music/types";

/** Enough for a very long library without one visit turning into endless requests. */
const MOST_PAGES = 20;

export function useOwnPlaylists(active: boolean) {
  const [playlists, setPlaylists] = useState<MusicPlaylist[]>([]);
  useEffect(() => {
    if (!active) return;
    let alive = true;
    const load = () =>
      void listMusicPlaylists()
        .then((next) => alive && setPlaylists(next))
        .catch(() => {});
    load();
    window.addEventListener("harbor:music-library-changed", load);
    return () => {
      alive = false;
      window.removeEventListener("harbor:music-library-changed", load);
    };
  }, [active]);
  return playlists;
}

export function useSpotifyPlaylists(active: boolean) {
  const [playlists, setPlaylists] = useState<SpotifyLibraryPlaylist[]>([]);
  const [failed, setFailed] = useState(false);
  const [loading, setLoading] = useState(false);
  const [round, setRound] = useState(0);
  useEffect(() => {
    if (!active) {
      setPlaylists([]);
      return;
    }
    let alive = true;
    setLoading(true);
    setFailed(false);
    void (async () => {
      const all: SpotifyLibraryPlaylist[] = [];
      let offset: number | null = 0;
      try {
        for (let page = 0; page < MOST_PAGES && offset !== null; page++) {
          const next = await loadSpotifyLibraryPage("playlists", offset);
          if (!alive) return;
          all.push(...next.playlists);
          setPlaylists([...all]);
          offset = next.nextOffset;
        }
      } catch {
        if (alive) setFailed(true);
      } finally {
        if (alive) setLoading(false);
      }
    })();
    return () => {
      alive = false;
    };
  }, [active, round]);
  const reload = useCallback(() => setRound((value) => value + 1), []);
  useEffect(() => {
    window.addEventListener("harbor:spotify-library-changed", reload);
    return () => window.removeEventListener("harbor:spotify-library-changed", reload);
  }, [reload]);
  return { playlists, failed, loading, reload };
}

/** How many songs are liked in Spotify, once it has said so. */
export function useSpotifyLikedCount(active: boolean): number | null {
  const [count, setCount] = useState<number | null>(null);
  useEffect(() => {
    if (!active) {
      setCount(null);
      return;
    }
    let alive = true;
    void loadSpotifyLibraryPage("liked", 0)
      .then((page) => {
        if (alive) setCount(page.total ?? null);
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [active]);
  return count;
}
