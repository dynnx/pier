import { useEffect, useMemo, useRef, useState } from "react";
import { localShowEpisodes } from "@/lib/local-library";
import type { PlayerBridge, TrackInfo } from "@/lib/player/bridge";
import { isLocalUrl } from "@/lib/player/local-url";
import type { PlayerSrc } from "@/lib/view";
import {
  episodeSubtitleFiles,
  loadEpisodeScenes,
  type EpisodeScenes,
} from "@/lib/subtitles/scene-episodes";
import { buildSceneIndex, type SceneIndex } from "@/lib/subtitles/scene-search";
import { neighbourEpisode, readSceneCues, sceneTrack } from "@/lib/subtitles/scene-tracks";
import { rememberedLocalSubs } from "@/lib/subtitles/subtitle-memory";

export type SceneText =
  | { state: "loading" }
  | { state: "ready"; index: SceneIndex }
  | { state: "failed"; reason: "none" | "pictures" | "unread" };

/** The lines of the video that plays, in the chosen track. Read once per track. */
export function useSceneText({
  open,
  bridge,
  src,
  tracks,
  preferred,
  chosenId,
}: {
  open: boolean;
  bridge: PlayerBridge | null;
  src: PlayerSrc;
  tracks: readonly TrackInfo[];
  preferred: readonly string[];
  chosenId: string | null;
}): { text: SceneText; track: TrackInfo | null; again: () => void } {
  const track = tracks.find((one) => one.id === chosenId) ?? sceneTrack(tracks, preferred);
  const none = tracks.length === 0;
  // The same place in the list can hold other subtitles after another source was picked.
  const key = JSON.stringify([src.url, track?.id, track?.url, none]);
  const kept = useRef(new Map<string, SceneIndex>());
  const [answer, setAnswer] = useState<{ key: string; text: SceneText } | null>(null);
  const [attempt, setAttempt] = useState(0);
  const latest = useRef({ tracks, track, src });
  latest.current = { tracks, track, src };

  useEffect(() => {
    if (!open || !bridge) return;
    const before = kept.current.get(key);
    if (before) {
      setAnswer({ key, text: { state: "ready", index: before } });
      return;
    }
    if (none) {
      setAnswer({ key, text: { state: "failed", reason: "none" } });
      return;
    }
    let stopped = false;
    setAnswer({ key, text: { state: "loading" } });
    const { tracks, track, src } = latest.current;
    void readSceneCues(bridge, tracks, track, { url: src.url ?? null, headers: src.headers }).then(
      (read) => {
        if (stopped) return;
        if (!read.ok) {
          setAnswer({ key, text: { state: "failed", reason: read.reason } });
          return;
        }
        const index = buildSceneIndex(read.cues);
        kept.current.set(key, index);
        setAnswer({ key, text: { state: "ready", index } });
      },
    );
    return () => {
      stopped = true;
    };
  }, [open, bridge, key, none, attempt]);

  return {
    text: answer?.key === key ? answer.text : { state: "loading" },
    track,
    again: () => setAttempt((n) => n + 1),
  };
}

const NO_SCENES: EpisodeScenes[] = [];

/** The show's other episodes, as far as their subtitles are on this device. */
export function useEpisodeScenes(open: boolean, src: PlayerSrc): EpisodeScenes[] {
  const metaId = src.meta.id;
  const scope = JSON.stringify([metaId, src.episode?.season, src.episode?.episode]);
  const [found, setFound] = useState<{ scope: string; scenes: EpisodeScenes[] } | null>(null);
  const latest = useRef(src);
  latest.current = src;

  useEffect(() => {
    const { episode, imdbId, meta, url } = latest.current;
    if (!open || !episode) return;
    let stopped = false;
    const imdb = imdbId ?? (meta.id.startsWith("tt") ? meta.id : null);
    // By name only for a file of one's own: two shows can share a name.
    const title = !imdb && isLocalUrl(url) ? meta.name : null;
    const files = episodeSubtitleFiles(
      episode,
      rememberedLocalSubs(meta.id).map(({ source, ...sub }) => ({ ...sub, path: source })),
      imdb || title ? localShowEpisodes({ imdbId: imdb, title }) : [],
    ).filter((file) => neighbourEpisode(episode, file.season, file.episode));
    void loadEpisodeScenes(files, { stopped: () => stopped }).then((scenes) => {
      if (!stopped) setFound({ scope, scenes });
    });
    return () => {
      stopped = true;
    };
  }, [open, scope]);

  return useMemo(() => (found?.scope === scope ? found.scenes : NO_SCENES), [found, scope]);
}
