import { useCallback, useEffect, useMemo, useState } from "react";
import { applyLyricSync } from "./lyric-sync";
import { getLyricOffset } from "./lyric-offset";
import { loadTrackLyrics, type LyricLine } from "./lyrics";
import { seekMusic } from "./player";
import type { MusicTrack } from "./types";
import { lyricTranslationTrackKey, useLyricTranslation } from "./use-lyric-translation";
import { useLyricSync } from "./use-lyric-sync";

type Loaded = { key: string; lines: LyricLine[] };
const NONE: LyricLine[] = [];

/** The playing song's lines, timed as the listener set them, for the places that only show them. */
export function useTrackLyrics(track: MusicTrack | null | undefined) {
  const key = lyricTranslationTrackKey(track);
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  useEffect(() => {
    if (!track || !key) return;
    const controller = new AbortController();
    let alive = true;
    const done = (lines: LyricLine[] | null) => alive && setLoaded({ key, lines: lines ?? NONE });
    loadTrackLyrics(track, controller.signal).then(done, () => done(null));
    return () => {
      alive = false;
      controller.abort();
    };
    // The key names the song; a new object for the same song must not load it again.
  }, [key]);
  const raw = loaded?.key === key ? loaded.lines : NONE;
  const [points] = useLyricSync(track);
  const lines = useMemo(() => applyLyricSync(raw, points), [raw, points]);
  const offset = getLyricOffset(track);
  const translation = useLyricTranslation(track, raw, raw.length > 0);
  const seek = useCallback(
    (index: number) => {
      const line = lines[index];
      if (line && !line.unsynced) seekMusic(line.at + offset);
    },
    [lines, offset],
  );
  return { lines, offset, translations: translation.lines, loading: loaded?.key !== key, seek };
}
