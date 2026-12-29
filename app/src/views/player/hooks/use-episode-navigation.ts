import { useCallback, useEffect, useRef, useState } from "react";
import type { PlayInvite } from "@/lib/together/protocol";
import type { PlayerSrc, PlayEpisode } from "@/lib/view";
import { isAddonNativeMeta, type Meta } from "@/lib/cinemeta";
import type { Settings } from "@/lib/settings";
import type { DebridStore } from "@/lib/debrid/types";
import { fetchAdjacentEpisodes } from "@/lib/series-episodes";
import { isEpisodeHidden } from "@/lib/hidden-episodes";
import { isFillerEpisode, type SkipEpisode } from "@/lib/skip-filler";
import { findLocalEpisode, localShowEpisodes } from "@/lib/local-library";
import { filesAround, numbersOnFile } from "@/lib/local-library/to-play";
import { isLocalUrl } from "@/lib/player/local-url";
import { skipsLocalAfter } from "@/lib/streams/source-kinds";
import { localPlayerSrc } from "@/views/library/local-tab/show-group";
import { completedEpisodeSource } from "@/lib/download/completed-episode-source";

type OpenPicker = (
  meta: Meta,
  episode?: PlayEpisode,
  opts?: { autoPlay?: boolean; attempt?: number },
) => void;

type MetaVideo = NonNullable<Meta["videos"]>[number];

function orderedAddonVideos(videos: MetaVideo[]): MetaVideo[] {
  const allNumbered = videos.every((v) => v.season != null && (v.episode ?? v.number) != null);
  if (allNumbered) {
    return videos
      .slice()
      .sort(
        (a, b) =>
          (a.season ?? 0) - (b.season ?? 0) ||
          (a.episode ?? a.number ?? 0) - (b.episode ?? b.number ?? 0),
      );
  }
  return videos.slice().sort((a, b) => (a.released ?? "").localeCompare(b.released ?? ""));
}

function videoAsEpisode(video: MetaVideo, index: number): PlayEpisode {
  return {
    season: video.season ?? 0,
    episode: video.episode ?? video.number ?? index + 1,
    name: video.name || video.title || undefined,
    videoId: video.id || undefined,
    still: video.thumbnail || undefined,
    airDate: video.released || video.firstAired,
  };
}

function addonVideoAdjacent(
  meta: Meta,
  current: PlayEpisode,
  skip?: (season: number, episode: number) => boolean,
): { prev: PlayEpisode | null; next: PlayEpisode | null } | null {
  if (!isAddonNativeMeta(meta)) return null;
  const videos = meta.videos;
  if (!videos || videos.length < 2) return null;
  const ordered = orderedAddonVideos(videos);
  let at = current.videoId ? ordered.findIndex((v) => v.id === current.videoId) : -1;
  if (at < 0) {
    at = ordered.findIndex(
      (v) => (v.season ?? 0) === current.season && (v.episode ?? v.number) === current.episode,
    );
  }
  if (at < 0) return null;
  let after = at + 1;
  const video = (i: number) => (ordered[i] ? videoAsEpisode(ordered[i], i) : null);
  for (let ep = video(after); ep && skip?.(ep.season, ep.episode); ep = video(after)) after += 1;
  return {
    prev: at > 0 ? videoAsEpisode(ordered[at - 1], at - 1) : null,
    next: video(after),
  };
}

type AdjacentEpisodes = {
  prev: PlayEpisode | null;
  next: PlayEpisode | null;
  prevMeta?: Meta;
  nextMeta?: Meta;
  byFile?: (PlayEpisode | null)[];
};

export function useEpisodeNavigation(params: {
  src: PlayerSrc;
  settings: Settings;
  debrids: DebridStore[];
  authKey: string | null;
  inRoom: boolean;
  isHost: boolean;
  sendInvite: (invite: PlayInvite) => void;
  claimHost: (fresh: boolean) => void;
  replacePlayerSrc: (src: PlayerSrc) => void;
  openPicker: OpenPicker;
}) {
  const { src, settings, inRoom, isHost, openPicker } = params;
  // The next episode stays where this one plays: in the page, or large.
  const replacePlayerSrc = useCallback(
    (next: PlayerSrc) =>
      params.replacePlayerSrc(
        src.pageDocked === undefined ? next : { ...next, pageDocked: src.pageDocked },
      ),
    [params.replacePlayerSrc, src.pageDocked],
  );

  const [plain, setAdjacent] = useState<AdjacentEpisodes>({ prev: null, next: null });
  // The next episode past the filler, once that is known. Until then the plain one stands.
  const [past, setPast] = useState<{ from: PlayEpisode; next: AdjacentEpisodes } | null>(null);
  const adjacent =
    settings.skipFiller && past && past.from === plain.next
      ? { ...plain, next: past.next.next, nextMeta: past.next.nextMeta }
      : plain;
  const adjacentRef = useRef(adjacent);
  adjacentRef.current = adjacent;
  const latestSrcRef = useRef(src);
  latestSrcRef.current = src;
  const navigationRevisionRef = useRef(0);
  useEffect(
    () => () => {
      navigationRevisionRef.current += 1;
    },
    [],
  );

  const localShowKey = isLocalUrl(src.url)
    ? {
        imdbId: src.imdbId ?? (src.meta.id.startsWith("tt") ? src.meta.id : null),
        title: src.meta.name,
      }
    : null;

  const lookup = (skip?: SkipEpisode): Promise<AdjacentEpisodes> => {
    const playing = src.episode;
    if (!playing) return Promise.resolve({ prev: null, next: null });
    if (src.meta.type !== "series")
      return Promise.resolve(
        addonVideoAdjacent(src.meta, playing, skip) ?? { prev: null, next: null },
      );
    const cur = { season: playing.season, episode: src.episodeEnd ?? playing.episode };
    const hidden: SkipEpisode | undefined = settings.episodeHiding
      ? (s, e, metaId) => isEpisodeHidden(metaId ?? src.meta.id, s, e)
      : undefined;
    return fetchAdjacentEpisodes(src.meta, cur, {
      tmdbKey: settings.tmdbKey,
      episodeSources: settings.metadataSources?.episodes,
      tvdbKey: settings.tvdbKey,
      tvdbSeasonType: settings.tvdbSeasonType,
      kitsuStreamId: playing.kitsuStreamId,
      sourceMetaId: playing.sourceMetaId,
      imdbSeason: playing.imdbSeason,
      imdbEpisode: playing.imdbEpisode,
      episodeEndOffset: Math.max(0, (src.episodeEnd ?? playing.episode) - playing.episode),
      skip: skip ? (s, e, metaId) => !!hidden?.(s, e, metaId) || skip(s, e, metaId) : hidden,
      ...(skip ? { pastSkippedSeasons: true } : {}),
    });
  };

  useEffect(() => {
    if (src.meta.type !== "series" || !src.episode) {
      const fromVideos = src.episode ? addonVideoAdjacent(src.meta, src.episode) : null;
      setAdjacent(fromVideos ?? { prev: null, next: null });
      return;
    }
    let cancelled = false;
    setAdjacent({ prev: null, next: null });
    lookup()
      .then((r) => {
        if (cancelled) return;
        if (localShowKey) {
          const files = filesAround(src, localShowEpisodes(localShowKey));
          setAdjacent({
            ...r,
            prev: r.prev ?? files.prev,
            next: r.next ?? files.next,
            byFile: [r.prev ? null : files.prev, r.next ? null : files.next],
          });
          return;
        }
        setAdjacent(r);
      })
      .catch(() => {
        if (!cancelled) setAdjacent({ prev: null, next: null });
      });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    src.meta.id,
    src.meta.type,
    src.meta.videos,
    src.episode,
    src.episodeEnd,
    src.url,
    settings.tmdbKey,
    settings.tvdbKey,
    settings.tvdbSeasonType,
    settings.metadataSources?.episodes,
    settings.episodeHiding,
  ]);

  // The host decides for the room, so a guest's own switch changes nothing.
  const guest = inRoom && !isHost;
  useEffect(() => {
    const from = plain.next;
    // A file past the end of the list has no place in it to go on from.
    if (!settings.skipFiller || guest || !from || plain.byFile?.includes(from)) return;
    let cancelled = false;
    void (async () => {
      const fillers = new Set<string>();
      let next: AdjacentEpisodes = plain;
      while (next.next) {
        const ep = next.next;
        const meta = next.nextMeta ?? src.meta;
        if (!(await isFillerEpisode({ id: meta.id, anime: src.isAnime }, ep))) break;
        if (cancelled) return;
        // The next part of an anime counts from 1 again and is asked for by its own id.
        const key = `${ep.sourceMetaId ?? ""}|${ep.season}|${ep.episode}`;
        if (fillers.has(key)) return;
        fillers.add(key).add(`|${ep.season}|${ep.episode}`);
        next = await lookup((s, e, metaId) => fillers.has(`${metaId ?? ""}|${s}|${e}`));
      }
      // Offline nothing after it can be found, which is not the end of the show.
      if (!next.next && navigator.onLine === false) return;
      if (!cancelled && next !== plain) setPast({ from, next });
    })().catch(() => {});
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [plain, settings.skipFiller, guest]);

  const goToEpisode = useCallback(
    (ep: PlayEpisode | null) => {
      if (!ep) return;
      if (inRoom && !isHost) return;
      // Found as a file past the ends of the list: it isn't in the anime entry that plays.
      const outsideList = !!adjacentRef.current.byFile?.includes(ep);
      const carried =
        src.meta.id.startsWith("tt") &&
        src.episode?.sourceMetaId &&
        !ep.sourceMetaId &&
        !outsideList
          ? { ...ep, sourceMetaId: src.episode.sourceMetaId }
          : ep;
      const targetMeta =
        ep.sourceMetaId && adjacentRef.current.nextMeta?.id === ep.sourceMetaId
          ? adjacentRef.current.nextMeta
          : ep.sourceMetaId && adjacentRef.current.prevMeta?.id === ep.sourceMetaId
            ? adjacentRef.current.prevMeta
            : src.meta;
      const changesEntry = targetMeta.id !== src.meta.id;
      // Split cours may share an IMDb ID while restarting their local numbering.
      const targetLocalKey = localShowKey
        ? changesEntry
          ? { title: targetMeta.name }
          : localShowKey
        : null;
      const request = ++navigationRevisionRef.current;
      const stillCurrent = () =>
        navigationRevisionRef.current === request && latestSrcRef.current === src;
      const fallback = () => {
        if (!stillCurrent()) return;
        if (targetLocalKey) {
          const files = localShowEpisodes(targetLocalKey);
          const on = outsideList ? ep : numbersOnFile(targetMeta, carried, src, files);
          // Files kept under the name of a later part may count from 1 themselves.
          const ownCount =
            on &&
            changesEntry &&
            targetMeta.name !== src.meta.name &&
            (on.season !== ep.season || on.episode !== ep.episode);
          const local =
            (on && findLocalEpisode(targetLocalKey, on.season, on.episode)) ??
            (ownCount ? findLocalEpisode(targetLocalKey, ep.season, ep.episode) : null);
          if (local) {
            const localSrc = localPlayerSrc(local, src.isAnime, carried);
            replacePlayerSrc(
              changesEntry ? { ...localSrc, meta: targetMeta, episode: carried } : localSrc,
            );
            return;
          }
        }
        openPicker(targetMeta, carried, { autoPlay: true });
      };
      // Watch-together peers cannot access the host's private downloaded file.
      if (inRoom || skipsLocalAfter(src.url, settings)) {
        fallback();
        return;
      }
      void completedEpisodeSource(targetMeta, carried, {
        imdbId: changesEntry ? ep.imdbId : src.imdbId,
        isAnime: src.isAnime,
        startFromZero: true,
      }).then((download) => {
        if (!stillCurrent()) return;
        if (download) replacePlayerSrc(download);
        else fallback();
      }, fallback);
    },
    [openPicker, replacePlayerSrc, src, inRoom, isHost, settings],
  );

  return { adjacent, swappingEp: false, goToEpisode };
}
