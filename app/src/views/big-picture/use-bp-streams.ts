import { isSure, sureFirst } from "@/lib/streams/unsure";
import { useCallback, useEffect, useMemo, useState } from "react";
import { resolveAddonLogo } from "@/components/addon-logo";
import type { Addon } from "@/lib/addons";
import type { SourceKind } from "@/lib/anime-source";
import type { AddonProgress } from "@/lib/streams/addons";
import { useAuth } from "@/lib/auth";
import type { Meta } from "@/lib/cinemeta";
import { useDebridClients } from "@/lib/debrid/registry";
import type { DebridStore } from "@/lib/debrid/types";
import { completedDownloadFor, pathKey, type DownloadItem } from "@/lib/download/downloads-store";
import { downloadLocalEntry, downloadPlayerSrc } from "@/lib/download/player-src";
import type { LocalEntry } from "@/lib/local-library";
import { localPlayerSrc } from "@/lib/local-library/player-src";
import { localEpisodesToPlay } from "@/lib/local-library/to-play";
import { findLocalMovieVersions } from "@/lib/local-library/versions";
import { mediaServerConnections } from "@/lib/media-server/connections";
import { serverPlayableCopies } from "@/lib/media-server/selectors";
import { findOnServers } from "@/lib/media-server/to-play";
import type {
  MediaServerConnection,
  MediaServerItem,
  PlayableCopy,
} from "@/lib/media-server/types";
import {
  readPlayback,
  findRememberedSourceMatch,
  streamMatchesSource,
  type PlaybackEntry,
} from "@/lib/playback-history";
import { readSeasonLock } from "@/lib/season-lock";
import { useActiveKid } from "@/lib/profiles";
import { useSettings } from "@/lib/settings";
import type { PipelineResult } from "@/lib/streams/pipeline";
import type { ScoredStream } from "@/lib/streams/types";
import { localOff } from "@/lib/streams/source-kinds";
import { streamLimitsHide, streamLimitsOf } from "@/lib/streams/limits";
import { useTogether } from "@/lib/together/provider";
import { hostSourceMatchesMedia } from "@/lib/together/room-derive";
import { buildMatchScores, matchBadge } from "@/lib/together/source-match";
import type { PlayEpisode, PlayerSrc } from "@/lib/view";
import { streamIsCached } from "@/views/play-picker/picker-utils";
import { useAddons } from "@/views/play-picker/use-addons";
import { useAnimeAltTitles } from "@/views/play-picker/use-anime-alt-titles";
import { useImdbId } from "@/views/play-picker/use-imdb-id";
import { usePipelineResult } from "@/views/play-picker/use-pipeline-result";
import { useStreamIds } from "@/views/play-picker/use-stream-ids";
import { playableFirst } from "@/lib/player/exo-video";
import { useBpStreamFilters, type BpStreamFilters } from "./bp-stream-filters";

const ANIME_ID_RE = /^(kitsu|mal|anilist|anidb):/;

export type BpCachedOn = { name: string; owned: boolean };

const DISK_WAIT_MS = 5000;

export type BpStreams = BpStreamFilters & {
  loading: boolean;
  done: boolean;
  error: string | null;
  refresh: () => void;
  result: PipelineResult | null;
  addons: Addon[] | null;
  pendingAddonCount: number;
  firstResultAt: number | null;
  autoSettleReady: boolean;
  addonQuorum: AddonProgress;
  pipelineStartedAt: number | null;
  setAutoSettleReady: (v: boolean) => void;
  previousPlayback: PlaybackEntry | null;
  sourceEntry: PlaybackEntry | null;
  animeTitles: string[] | null;
  isAnimeRequest: boolean;
  filterDisabled: boolean;
  isCached: (s: ScoredStream) => boolean;
  cachedOn: (s: ScoredStream) => BpCachedOn | null;
  addonLogo: (s: ScoredStream) => string | null;
  addonLogoFor: (key: string) => string | null;
  hostMatchFor: (s: ScoredStream) => "same" | "close" | null;
  debrids: DebridStore[];
  imdbId: string | null;
  imdbIdVerified: boolean;
  isAnime: boolean;
  /** A finished download of this title first, then the files of the library. */
  localFiles: LocalEntry[];
  localSrc: (entry: LocalEntry) => PlayerSrc;
  downloadsLoaded: boolean;
  homeServerCopies: PlayableCopy[];
  homeServerConnections: MediaServerConnection[];
  homeServerItems: MediaServerItem[];
  homeServersLoaded: boolean;
  noSources: boolean;
  addonsUnread: boolean;
  readAgain: () => void;
  rememberedStream: ScoredStream | null;
  strictMode: boolean;
  forceShowAll: boolean;
  canLoosen: boolean;
  searchWider: () => void;
  showEverything: () => void;
};

export function useBpStreams(params: {
  meta: Meta;
  episode?: PlayEpisode;
  kind?: SourceKind;
}): BpStreams {
  const { meta, episode, kind = "all" } = params;
  const { settings } = useSettings();
  const { authKey } = useAuth();
  const debrids = useDebridClients();
  const { addons, unread: addonsUnread, readAgain } = useAddons(authKey, settings);
  const resolvedImdb = useImdbId(meta, settings.tmdbKey);
  const streamIds = useStreamIds(meta, episode, resolvedImdb.id);
  const animeTitles = useAnimeAltTitles(meta);
  const { hostSource, snapshot: roomSnapshot, clientId } = useTogether();
  const child = useActiveKid() !== null;
  const [strictPicked, setStrictMode] = useState(settings.streamFilterLevel === "strict");
  const [showAllPicked, setForceShowAll] = useState(false);
  // In a child's profile only the grown-up's settings count.
  const strictMode = child ? settings.streamFilterLevel === "strict" : strictPicked;
  const forceShowAll = showAllPicked && !child;
  const filterDisabled = settings.streamFilterLevel === "off" || forceShowAll;

  useEffect(() => {
    setStrictMode(settings.streamFilterLevel === "strict");
    setForceShowAll(false);
  }, [meta.id, episode?.season, episode?.episode, settings.streamFilterLevel]);

  const {
    result,
    loading,
    pipelineDone,
    firstResultAt,
    autoSettleReady,
    addonQuorum,
    pipelineStartedAt,
    resolveError,
    refresh: askAgain,
    setAutoSettleReady,
  } = usePipelineResult({
    meta,
    episode,
    imdbId: resolvedImdb.id,
    imdbSettled: resolvedImdb.settled,
    streamIds,
    addons,
    debrids,
    settings,
    strictMode,
    filterDisabled,
    showEverything: forceShowAll,
    animeTitles,
  });

  const isCached = useCallback((s: ScoredStream) => streamIsCached(s, debrids), [debrids]);

  const cachedOn = useCallback(
    (s: ScoredStream): BpCachedOn | null => {
      for (const d of debrids) {
        if (s.inLibrary[d.slug] === true) return { name: d.name, owned: true };
      }
      for (const d of debrids) {
        if (s.cached[d.slug] === true) return { name: d.name, owned: false };
      }
      return null;
    },
    [debrids],
  );

  const hostSourceForMedia = useMemo(() => {
    const foreignHost =
      Boolean(roomSnapshot.hostClientId) && roomSnapshot.hostClientId !== clientId;
    if (roomSnapshot.state !== "joined" || !foreignHost) return null;
    return hostSourceMatchesMedia(hostSource, meta.id, episode ?? null)
      ? (hostSource?.descriptor ?? null)
      : null;
  }, [roomSnapshot.state, roomSnapshot.hostClientId, clientId, hostSource, meta.id, episode]);

  // The host's own pick has to win the ordering, otherwise a guest picking by
  // position desyncs the room.
  const hostMatch = useMemo(
    () =>
      hostSourceForMedia && result ? buildMatchScores(result.picker.all, hostSourceForMedia) : null,
    [hostSourceForMedia, result],
  );
  const hostMatchFor = useCallback(
    (s: ScoredStream) => (hostMatch ? matchBadge(hostMatch.get(s)) : null),
    [hostMatch],
  );

  // Keyed by transport url as well as manifest id: two installs of the same
  // addon share an id, and only the url tells their logos apart.
  const logos = useMemo(() => {
    const m = new Map<string, string | null>();
    for (const a of addons ?? []) {
      const logo = resolveAddonLogo(a.manifest.logo, a.transportUrl);
      if (a.transportUrl) m.set(a.transportUrl, logo);
      if (!m.has(a.manifest.id)) m.set(a.manifest.id, logo);
    }
    return m;
  }, [addons]);

  const addonLogo = useCallback(
    (s: ScoredStream) => logos.get(s.addonUrl ?? "") ?? logos.get(s.addonId) ?? null,
    [logos],
  );

  const addonLogoFor = useCallback((key: string) => logos.get(key) ?? null, [logos]);

  const isAnime = useMemo(
    () =>
      ANIME_ID_RE.test(meta.id) ||
      (streamIds ?? []).some((id) => id.startsWith("kitsu:") || id.startsWith("mal:")),
    [meta.id, streamIds],
  );

  const isAnimeRequest = useMemo(
    () => (streamIds ?? []).some((id) => id.startsWith("kitsu:") || id.startsWith("mal:")),
    [streamIds],
  );

  const isAnimeMetaId = ANIME_ID_RE.test(meta.id);

  // The remembered pick and the season lock are what "don't ask me again" means.
  // Neither was read back here, so both settings silently did nothing.
  const previousPlayback = useMemo(
    () => readPlayback(meta.id, episode?.season, episode?.episode),
    [meta.id, episode?.season, episode?.episode],
  );

  const sourceEntry = useMemo(
    () =>
      settings.seasonSourceLock && (meta.type === "series" || isAnimeMetaId)
        ? readSeasonLock(meta.id, isAnimeMetaId ? null : (episode?.season ?? null))
        : null,
    [meta.id, meta.type, isAnimeMetaId, episode?.season, settings.seasonSourceLock],
  );

  const rememberedEntry = useMemo(() => {
    if (previousPlayback) return { entry: previousPlayback, kind: "playback" as const };
    if (sourceEntry) return { entry: sourceEntry, kind: "source" as const };
    return null;
  }, [previousPlayback, sourceEntry]);

  const rememberedStream = useMemo(() => {
    const pool = (result?.picker.all ?? []).filter(isSure);
    if (!rememberedEntry || pool.length === 0) return null;
    const match =
      rememberedEntry.kind === "playback"
        ? findRememberedSourceMatch(pool, rememberedEntry.entry)
        : (pool.find((s) => streamMatchesSource(s, rememberedEntry.entry)) ?? null);
    if (!match || isAnimeMetaId || !episode || rememberedEntry.kind === "source") return match;
    if (match.episode != null && match.episode !== episode.episode) return null;
    if (
      match.episode != null &&
      match.season != null &&
      episode.season != null &&
      match.season !== episode.season
    ) {
      return null;
    }
    return match;
  }, [result, rememberedEntry, episode, isAnimeMetaId]);

  const filters = useBpStreamFilters({
    result,
    kind,
    addons,
    debrids,
    isCached,
    isAnimeRequest,
    originalLanguage: meta.originalLanguage,
    hostMatch,
    pinned: rememberedStream,
    addonLogoFor,
  });

  const noLocal = localOff(settings);
  const libraryFiles = useMemo(() => {
    const m = meta.id.match(/^tmdb:(?:movie|tv):(\d+)$/);
    const tmdbId = m ? parseInt(m[1], 10) : null;
    if (noLocal || (tmdbId == null && !resolvedImdb.id)) return [];
    return episode
      ? localEpisodesToPlay(meta, episode, tmdbId, resolvedImdb.id)
      : findLocalMovieVersions(tmdbId, resolvedImdb.id);
  }, [meta, resolvedImdb.id, episode, noLocal]);

  const [finished, setFinished] = useState<DownloadItem | null>(null);
  const [downloadsLoaded, setDownloadsLoaded] = useState(false);
  useEffect(() => {
    let cancelled = false;
    setFinished(null);
    setDownloadsLoaded(noLocal);
    if (noLocal) return;
    // A drive that doesn't answer must not hold up the page.
    const late = setTimeout(() => setDownloadsLoaded(true), DISK_WAIT_MS);
    void completedDownloadFor(meta.id, episode?.season ?? null, episode?.episode ?? null)
      .catch(() => null)
      .then((item) => {
        if (cancelled) return;
        setFinished(item);
        setDownloadsLoaded(true);
      });
    return () => {
      cancelled = true;
      clearTimeout(late);
    };
  }, [noLocal, meta.id, episode?.season, episode?.episode]);
  const localFiles = useMemo(() => {
    if (!finished) return libraryFiles;
    // The library may have the same file, when the download folder is one of its folders.
    const others = libraryFiles.filter((entry) => pathKey(entry.path) !== pathKey(finished.path));
    return [downloadLocalEntry(finished), ...others];
  }, [finished, libraryFiles]);
  const localSrc = (entry: LocalEntry) =>
    finished && entry === localFiles[0]
      ? downloadPlayerSrc(meta, episode, finished, { imdbId: resolvedImdb.id, isAnime })
      : localPlayerSrc(entry, isAnime, episode);

  const [homeServerState, setHomeServerState] = useState<{
    copies: PlayableCopy[];
    connections: MediaServerConnection[];
    items: MediaServerItem[];
  }>({ copies: [], connections: [], items: [] });
  const [homeServersLoaded, setHomeServersLoaded] = useState(false);

  useEffect(() => {
    let cancelled = false;
    setHomeServersLoaded(false);
    const match = meta.id.match(/^tmdb:(?:movie|tv):(\d+)$/);
    const identity = {
      tmdbId: match ? Number(match[1]) : undefined,
      imdbId: resolvedImdb.id ?? (meta.id.startsWith("tt") ? meta.id : undefined),
    };
    void findOnServers(identity, meta, episode)
      .catch((): MediaServerItem[] => [])
      .then((items) => {
        if (cancelled) return;
        const connections = mediaServerConnections();
        setHomeServerState({
          copies: serverPlayableCopies(items, connections),
          connections,
          items,
        });
        setHomeServersLoaded(true);
      });
    return () => {
      cancelled = true;
    };
  }, [meta.id, resolvedImdb.id, episode?.season, episode?.episode]);

  const pendingAddonCount = useMemo(() => {
    if (!addons || pipelineDone) return 0;
    const returned = new Set((result?.picker.all ?? []).map((s) => s.addonId));
    return addons.filter((a) => {
      const id = a.manifest?.id;
      if (!id) return false;
      const hasStream = (a.manifest?.resources ?? []).some((r) =>
        typeof r === "string" ? r === "stream" : r.name === "stream",
      );
      return hasStream && !returned.has(id);
    }).length;
  }, [addons, pipelineDone, result]);

  return {
    ...filters,
    streams: useMemo(() => sureFirst(playableFirst(filters.streams)), [filters.streams]),
    loading: loading && filters.total === 0,
    done: pipelineDone,
    error: resolveError,
    refresh: () => {
      if (addonsUnread) readAgain();
      askAgain();
    },
    result,
    addons,
    pendingAddonCount,
    firstResultAt,
    autoSettleReady,
    addonQuorum,
    pipelineStartedAt,
    setAutoSettleReady,
    previousPlayback,
    sourceEntry,
    animeTitles,
    isAnimeRequest,
    filterDisabled,
    isCached,
    cachedOn,
    addonLogo,
    addonLogoFor,
    hostMatchFor,
    debrids,
    imdbId: resolvedImdb.id,
    imdbIdVerified: resolvedImdb.verified,
    isAnime,
    localFiles,
    localSrc,
    downloadsLoaded,
    homeServerCopies: homeServerState.copies,
    homeServerConnections: homeServerState.connections,
    homeServerItems: homeServerState.items,
    homeServersLoaded,
    addonsUnread,
    readAgain,
    noSources: addons !== null && addons.length === 0 && debrids.length === 0,
    rememberedStream,
    strictMode,
    forceShowAll,
    canLoosen:
      !child &&
      (strictMode ||
        !filterDisabled ||
        (!forceShowAll && streamLimitsHide(streamLimitsOf(settings)))),
    searchWider: () => setStrictMode(false),
    showEverything: () => setForceShowAll(true),
  };
}
