import { kindsOff, sectionOf } from "@/lib/streams/source-kinds";
import { scrollToHeatmapEpisode, type HeatmapJump } from "./episode-heatmap-jump";
import { lastPlayedEpisode } from "@/lib/resume";
import { getAnimeCwId } from "@/lib/anime-cw-ids";
import {
  animePlayEpisode,
  nativeSeasonRows,
  nativeSeasonOwnerId,
  verifiedSeasonOwnerFromEpisodes,
  verifiedSeasonStartOwnerFromEpisodes,
} from "./anime-episodes/anime-season-key";
import {
  matchingKitsuSeasonEntries,
  seasonLookupQuery,
  seasonLookupSeriesName,
} from "./anime-episodes/anime-season-lookup";
import {
  memo,
  startTransition,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import type { Meta } from "@/lib/cinemeta";
import {
  useNewAnimePage,
  fromPick,
  isDownloadOf,
  pickAudio,
  rememberHeard,
  serverName,
  setAnimeSource,
  useSourceChoice,
  useAudioChoice,
  useKnownForAll,
  useKnownStreams,
  wantedFirst,
  fileAudio,
  fileVoices,
} from "@/lib/anime-source";
import { useDownloads } from "@/lib/download/downloads-store";
import { useLocalLibrary } from "@/lib/local-library";
import { localEpisodesToPlay } from "@/lib/local-library/to-play";
import { mainVoice, markedVoice, wantedVoice } from "@/lib/voice-choice";
import { AudioTabs, SourceLine } from "./anime-source/source-line";
import { ListEnd } from "./anime-episodes/list-end";
import { EpisodePlace } from "./anime-source/episode-place";
import { heldSeasons, seasonOpens, seasonPicked } from "./anime-source/season-hold";
import { SeasonLine, seasonFacts } from "./anime-source/season-line";
import { LocalEpisodes } from "./anime-source/local-episodes";
import { scrollToDataEp } from "@/lib/episode-scroll";
import { type FranchiseEntry } from "@/lib/providers/anime-detail";
import type { KitsuEpisode } from "@/lib/providers/kitsu";
import { isUpcomingDate } from "@/lib/dates";
import { airedOnly } from "@/lib/aired";
import { useSettings } from "@/lib/settings";
import { effectiveOrderProvider, tvdbPanelEnabled } from "@/lib/settings/episode-order";
import { useView, type PlayEpisode } from "@/lib/view";
import { fetchWatchedKeySet } from "@/lib/trakt/history";
import { useTrakt } from "@/lib/trakt/provider";
import { useAnilistWatched } from "@/lib/anilist/use-anilist-watched";
import { useMalWatched } from "@/lib/mal/use-mal-watched";
import { usePublicMetaDb } from "@/lib/publicmetadb/provider";
import { fetchPmdbWatchedKeySet } from "@/lib/publicmetadb/history";
import { resolvePmdbTarget } from "@/lib/publicmetadb/ids";
import { EpisodeWatchedMenu, type WatchedMenuTarget } from "@/components/episode-watched-menu";
import { manualWatchedVersion, subscribeManualWatched } from "@/lib/manual-watched";
import { useT } from "@/lib/i18n";
import { AnimeEpisodeRow } from "./anime-episodes/episode-row";
import { AnimeSeasonPicker } from "./anime-episodes/anime-season-picker";
import { mapSeasonToEntry, type SeasonArtSelection } from "./anime-episodes/anime-season-art";
import { MovieEntryCard } from "./anime-episodes/movie-entry-card";
import { useAnimeOrder } from "./anime-episodes/use-anime-order";
import { SeasonArcPicker } from "./series-episodes/season-arc-picker";
import { AnimeEpisodeStrip } from "./anime-episode-strip";
import { EpisodeGridControls } from "./episode-grid-controls";
import { EpisodeLayoutToggle } from "./episode-layout-toggle";
import { EpisodeDownloadsMenu } from "./episode-downloads-menu";
import { EpisodeSearch } from "./episode-search";
import { AnimeRandomButton } from "./anime-random-button";
import { EpisodeSearchToggle } from "./series-episodes/episode-search-controls";
import { AnimeAiBar } from "./anime-episodes/anime-ai-bar";
import { useAnimeAiSearch } from "./anime-episodes/use-anime-ai-search";
import { useAnimeProgressMap } from "./anime-episodes/use-anime-progress-map";
import { useEntryTrackerWatched } from "./anime-episodes/use-entry-tracker-watched";
import { useSimklAnimeWatched } from "./anime-episodes/use-simkl-anime-watched";
import { useAnimePreferredSeason } from "./anime-episodes/use-anime-preferred-season";
import { useAnimeTvdbPanel } from "./anime-episodes/use-anime-tvdb-panel";
import { animeUpToEpisodeSlice } from "./anime-episodes/up-to-episodes";

import { useFranchiseEpisodes } from "./anime-episodes/use-franchise-episodes";
import { isSoloSplitEntry } from "./anime-episodes/solo-entry";
import { isFranchiseExtra } from "@/lib/providers/anime-detail";
import { franchiseRoot, franchiseRootSync } from "@/lib/providers/anime-franchise-root";
import { splitFranchiseDisplaySeason } from "@/lib/streams/anime-identity-core";
import { useAnimeWatchedRouting } from "./anime-episodes/use-anime-watched-routing";
import { useAnimeFranchiseNav } from "./anime-episodes/use-anime-franchise-nav";
import { fetchEntryEpisodes } from "@/lib/providers/anime-franchise-episodes";
import { resolveTrackerAnimeEntry } from "@/lib/anime-tracker-entry";
import { useTvdbProxyImages } from "./anime-episodes/use-tvdb-proxy-images";
import { pickTvdbImage } from "@/lib/providers/tvdb-proxy";
import {
  fillAiredPlaceholderTitles,
  isPlaceholderEpisodeText,
} from "@/lib/providers/episode-placeholder";
import type { Season } from "@/lib/providers/tmdb";
import { effectiveTmdbLanguage, tmdbLanguageIso } from "@/lib/providers/tmdb/tmdb-client";
import {
  episodeArtworkFor,
  unairedIndexes,
  withEpisodeImdbRatings,
  type EpisodeArtwork,
} from "@/lib/providers/anime-episode-enrich";
import { useEntryEpisodeRatings } from "./use-episode-imdb-ratings";
import { TvdbOrderPanel } from "./series-episodes/tvdb-order-panel";
import { SeasonStepper, pickerStepKeys } from "./season-stepper";
import { ReadOnButton, ReadOnEnd, useReadOn } from "./read-on";
import { EpisodeTools } from "./studio/full-episode-card";
import { useEpisodeLayout, useFullTitle } from "./studio/full-title";
import { useEpisodeAutoScroll, type AutoScrollTarget } from "./use-episode-auto-scroll";
import { SeasonExplorer } from "./season-explorer";
import { useSeasonExplorerView } from "./use-season-explorer";
import { kitsuSearchAnime, parseKitsuId } from "@/lib/providers/kitsu";
import { aiIsGroq, aiKey, providerForModel } from "@/lib/ai-models";
import { animeSeasonKey } from "./anime-episodes/anime-season-key";

const STRIP_BATCH_SIZE = 60;
const LIST_BATCH_SIZE = 20;

function parseTmdbTvId(id: string): number | null {
  const m = /^tmdb:tv:(\d+)$/.exec(id);
  return m ? Number(m[1]) : null;
}

// TVDB often lacks a still and description for an episode right after it airs;
// the order rows then fall back to the series backdrop and show no synopsis.
// TMDB (stills + overviews) and Cinemeta (stills) fill the gaps.
function useEpisodeArtwork(
  metaId: string,
  imdbId: string | null,
  tmdbKey: string,
  seasons: number[],
  enabled: boolean,
): Map<string, EpisodeArtwork> {
  const sig = seasons.join(",");
  const [art, setArt] = useState<Map<string, EpisodeArtwork>>(() => new Map());
  useEffect(() => {
    if (!enabled) return;
    const list = sig ? sig.split(",").map(Number) : [];
    if (!imdbId?.startsWith("tt") && parseTmdbTvId(metaId) == null) return;
    let cancelled = false;
    void episodeArtworkFor({
      imdbId,
      tmdbId: parseTmdbTvId(metaId),
      tmdbKey,
      seasons: list,
    }).then((map) => {
      if (!cancelled) setArt(map);
    });
    return () => {
      cancelled = true;
    };
  }, [enabled, metaId, imdbId, tmdbKey, sig]);
  return art;
}

export const AnimeEpisodes = memo(function AnimeEpisodes({
  meta,
  episodes,
  franchise,
  currentId,
  scrollRef,
  trackId,
  imdbId,
  episodeHint,
  localizedOverview,
  seasonOverviews,
  tmdbTvId,
  tmdbSeasons,
  seasonPosters,
  onSeasonArt,
  onCanonicalEntry,
  onHeatmapRatings,
  heatmapJump,
}: {
  meta: Meta;
  episodes: KitsuEpisode[];
  franchise: FranchiseEntry[];
  currentId: string;
  scrollRef: React.RefObject<HTMLElement | null>;
  trackId?: string;
  imdbId?: string | null;
  episodeHint?: { season: number; episode: number };
  localizedOverview?: string;
  seasonOverviews?: Record<number, string>;
  tmdbTvId?: number;
  tmdbSeasons?: Season[];
  seasonPosters?: Record<number, string>;
  onSeasonArt?: (sel: SeasonArtSelection | null) => void;
  onCanonicalEntry?: (entryId: string | null, requiresSeasonOwner: boolean) => void;
  /** Share already-resolved Harbor IMDb ratings with the detail heatmap. */
  onHeatmapRatings?: (ratings: ReadonlyMap<string, number>) => void;
  /** A request from the episode heatmap to bring one episode into view. */
  heatmapJump?: HeatmapJump | null;
}) {
  const t = useT();
  const { isConnected: traktConnected } = useTrakt();
  const [traktWatched, setTraktWatched] = useState<Set<string>>(() => new Set());

  useEffect(() => {
    if (!traktConnected) {
      setTraktWatched(new Set());
      return;
    }
    let cancelled = false;
    fetchWatchedKeySet()
      .then((set) => {
        if (!cancelled) setTraktWatched(set);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [traktConnected]);

  const { watchedKeys: anilistWatched, completed: anilistCompleted } = useAnilistWatched(
    trackId ?? meta.id,
    episodes,
  );
  const { watchedKeys: malWatched, completed: malCompleted } = useMalWatched(
    trackId ?? meta.id,
    episodes,
  );
  const { isConnected: pmdbConnected } = usePublicMetaDb();
  const [pmdbWatched, setPmdbWatched] = useState<Set<string>>(() => new Set());

  useEffect(() => {
    if (!pmdbConnected) {
      setPmdbWatched(new Set());
      return;
    }
    let cancelled = false;
    resolvePmdbTarget(meta.id, "series")
      .then((target) => target ?? (trackId ? resolvePmdbTarget(trackId, "series") : null))
      .then((target) => {
        if (cancelled) return;
        return fetchPmdbWatchedKeySet(target ?? undefined);
      })
      .then((set) => {
        if (!cancelled && set) setPmdbWatched(set);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [pmdbConnected, meta.id, trackId]);
  // Split-franchise sequels (TYBW, Stone Wars, …) render standalone: only the
  // opened entry's episodes, no sibling pooling, no whole-series TVDB buckets.
  const [rootEntryId, setRootEntryId] = useState<string | null>(() => franchiseRootSync(meta.id));
  useEffect(() => {
    let cancelled = false;
    setRootEntryId(franchiseRootSync(meta.id));
    if (rootEntryId != null) return;
    franchiseRoot(meta.id)
      .then((r) => {
        if (!cancelled) setRootEntryId(r);
      })
      .catch(() => {
        if (!cancelled) setRootEntryId(meta.id);
      });
    return () => {
      cancelled = true;
    };
  }, [meta.id]);
  // A TYBW cour is known synchronously from its Kitsu id. Do not wait for the
  // async franchise root: that first render pools the whole Bleach franchise and
  // briefly shows the 2004 seasons before switching back.
  const soloEntry = isSoloSplitEntry(meta.id, rootEntryId);
  const franchiseEpisodes = useFranchiseEpisodes(
    franchise,
    currentId,
    episodes,
    franchise.length > 1 && !soloEntry,
  );
  const soloPickerFranchise = useMemo(
    () => franchise.filter((f) => f.meta.id !== rootEntryId && !isFranchiseExtra(f)),
    [franchise, rootEntryId],
  );
  const pickerFranchise =
    soloEntry && soloPickerFranchise.length > 0 ? soloPickerFranchise : franchise;
  const panelPool = franchiseEpisodes !== episodes ? franchiseEpisodes : undefined;
  const mwVersion = useSyncExternalStore(subscribeManualWatched, manualWatchedVersion);
  const progressSeasonKey = useAnimePreferredSeason({
    episodes: panelPool ?? episodes,
    metaId: meta.id,
    trackId,
    traktWatched,
    anilistWatched,
    malWatched,
    pmdbWatched,
    mwVersion,
  });
  const catalogResume = useMemo(() => {
    if (!imdbId || soloEntry) return null;
    const catalog = lastPlayedEpisode(imdbId);
    if (!catalog) return null;
    const latestEntryTime = Math.max(
      lastPlayedEpisode(meta.id)?.t ?? 0,
      lastPlayedEpisode(currentId)?.t ?? 0,
    );
    return catalog.t >= latestEntryTime ? catalog : null;
  }, [imdbId, soloEntry, meta.id, currentId]);
  const preferredSeasonKey = catalogResume ? String(catalogResume.season) : progressSeasonKey;
  // Preferred season must stay reactive to watched-data arrival (trakt/AniList/MAL
  // load after first paint with empty sets). Do not latch it: latching the first
  // value sticks Season 1 computed before progress loads and blocks navigation.
  const intentSeasonKey = useMemo(() => {
    const partScoped = splitFranchiseDisplaySeason(parseKitsuId(meta.id)) != null;
    const counts = new Map<number, number>();
    for (const ep of episodes) {
      if (ep.sourceMetaId != null) continue;
      const s = partScoped ? (ep.seasonNumber ?? ep.imdbSeason) : ep.imdbSeason;
      if (s == null || s < 1) continue;
      counts.set(s, (counts.get(s) ?? 0) + 1);
    }
    let best: number | null = null;
    let bestN = 0;
    if (counts.size <= 1) {
      for (const [s, n] of counts) {
        if (n > bestN) {
          best = s;
          bestN = n;
        }
      }
    }
    if (best != null && best >= 2) return String(best);
    if (episodeHint && episodeHint.season >= 2) return String(episodeHint.season);
    return null;
  }, [episodes, episodeHint]);
  const { settings, update } = useSettings();
  const off = useMemo(() => kindsOff(settings), [settings]);
  const [oldLayout, setOldLayout] = useEpisodeLayout();
  const withSources = useNewAnimePage();
  const episodeLayout = withSources ? settings.animeEpisodeLayout : oldLayout;
  const setEpisodeLayout = withSources
    ? (animeEpisodeLayout: typeof oldLayout) => update({ animeEpisodeLayout })
    : setOldLayout;
  const full = useFullTitle();
  const routing = useAnimeWatchedRouting(meta, franchise, trackId);
  const { openMeta } = useView();
  const rootRef = useRef<HTMLDivElement>(null);
  const handledHeatmapJump = useRef(heatmapJump?.nonce ?? 0);
  const pendingHeatmapScroll = useRef<{
    season: number;
    episode: number;
  } | null>(null);
  const pendingHeatmapScrollTimeout = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [heatmapJumpVersion, setHeatmapJumpVersion] = useState(0);
  const [activeEntryId, setActiveEntryId] = useState(currentId);
  useEffect(() => {
    setActiveEntryId(currentId);
  }, [currentId, meta.id]);
  const activeIsAnchor = activeEntryId === currentId;
  const onSelectEntry = useCallback(
    (entryId: string) => {
      if (entryId === currentId) {
        setActiveEntryId(currentId);
        return;
      }
      const entry = franchise.find((f) => f.meta.id === entryId);
      if (!entry) return;
      const inPool =
        parseKitsuId(entry.meta.id) != null &&
        franchiseEpisodes.some((ep) => ep.sourceMetaId === entryId);
      if (inPool) setActiveEntryId(entryId);
      else {
        seasonOpens(entry.meta.id);
        openMeta(entry.meta, {
          exact: true,
          seasonScrollTop: scrollRef.current?.scrollTop,
        });
      }
    },
    [currentId, franchise, franchiseEpisodes, openMeta, scrollRef],
  );
  const entryEpisodes = useMemo(
    () =>
      activeIsAnchor
        ? episodes
        : franchiseEpisodes.filter((ep) => ep.sourceMetaId === activeEntryId),
    [activeIsAnchor, franchiseEpisodes, activeEntryId, episodes],
  );
  const tvdbPanel = useAnimeTvdbPanel(
    parseKitsuId(meta.id),
    imdbId ?? null,
    episodes,
    settings.tvdbSeasonType,
    settings.tvdbKey,
    tvdbPanelEnabled(settings) && !soloEntry,
    panelPool,
    preferredSeasonKey ?? undefined,
    intentSeasonKey ?? undefined,
    franchise,
    meta.id,
  );
  const order = useAnimeOrder(
    imdbId ?? null,
    meta.id,
    episodes,
    effectiveOrderProvider(settings),
    settings.tvdbSeasonType,
    settings.tvdbKey,
    preferredSeasonKey ?? undefined,
    intentSeasonKey ?? undefined,
    soloEntry,
    !tvdbPanel.active,
  );
  const effectiveOrder = order;

  const onSeasonArtRef = useRef(onSeasonArt);
  onSeasonArtRef.current = onSeasonArt;
  const tvdbActiveSeason = tvdbPanel.panel
    ? tvdbPanel.panel.items.find((i) => i.key === tvdbPanel.panel!.activeKey)
    : undefined;
  const seasonEntry = useMemo(
    () => mapSeasonToEntry(tvdbActiveSeason, franchise, currentId),
    [tvdbActiveSeason, franchise, currentId],
  );
  const seasonHint = useMemo(() => {
    if (tvdbPanel.panel?.activeType === "aired" && tvdbActiveSeason?.seasonNumber != null)
      return tvdbActiveSeason.seasonNumber;
    const pool = tvdbPanel.panel?.visibleEpisodes ?? effectiveOrder?.visibleEpisodes ?? episodes;
    for (const episode of pool) {
      const season = episode.imdbSeason ?? episode.seasonNumber;
      if (season != null && season > 0) return season;
    }
    return null;
  }, [
    tvdbActiveSeason,
    tvdbPanel.panel?.activeType,
    tvdbPanel.panel?.visibleEpisodes,
    effectiveOrder?.visibleEpisodes,
    episodes,
  ]);
  const premiereEntry = useMemo(() => {
    if (
      tvdbPanel.panel?.activeType !== "aired" ||
      !tvdbActiveSeason?.seasonNumber ||
      !tvdbActiveSeason.from
    )
      return null;
    const premiere = Date.parse(tvdbActiveSeason.from);
    const candidates = franchise.filter(
      (entry) =>
        parseKitsuId(entry.meta.id) != null &&
        entry.startDate &&
        Math.abs(Date.parse(entry.startDate) - premiere) <= 7 * 86_400_000,
    );
    return candidates.length === 1 ? candidates[0].meta : null;
  }, [tvdbPanel.panel?.activeType, tvdbActiveSeason, franchise]);
  const savedSeasonEntry = useMemo(() => {
    if (!imdbId || catalogResume?.season !== seasonHint) return null;
    const id = getAnimeCwId(imdbId);
    return id && parseKitsuId(id) != null && id !== currentId
      ? { id, type: "series" as const, name: meta.name }
      : null;
  }, [imdbId, catalogResume, seasonHint, currentId, meta.name]);
  const seasonLookupSeries = useMemo(
    () =>
      seasonLookupSeriesName(
        meta.name,
        franchise.map((entry) => entry.meta.name),
      ),
    [meta.name, franchise],
  );
  const seasonLookupKey = [meta.id, tvdbPanel.panel?.activeKey ?? "", seasonLookupSeries].join(":");
  const needsSeasonLookup =
    Boolean(tvdbPanel.panel && tvdbActiveSeason && !tvdbActiveSeason.isGenericName) &&
    !premiereEntry &&
    !savedSeasonEntry &&
    !seasonEntry;
  const [searchedSeason, setSearchedSeason] = useState<{
    key: string;
    ids: string[];
  } | null>(null);
  useEffect(() => {
    if (!needsSeasonLookup || !tvdbActiveSeason?.name) return;
    let cancelled = false;
    const key = seasonLookupKey;
    void kitsuSearchAnime(seasonLookupQuery(seasonLookupSeries, tvdbActiveSeason.name), 12, true)
      .then((hits) => {
        if (!cancelled)
          setSearchedSeason({
            key,
            ids: matchingKitsuSeasonEntries(
              hits,
              seasonLookupSeries,
              tvdbActiveSeason.name,
              tvdbActiveSeason.year,
            ),
          });
      })
      .catch(() => {
        if (!cancelled) setSearchedSeason({ key, ids: [] });
      });
    return () => {
      cancelled = true;
    };
  }, [
    needsSeasonLookup,
    seasonLookupKey,
    seasonLookupSeries,
    tvdbActiveSeason?.name,
    tvdbActiveSeason?.year,
  ]);
  const searchedSeasonIds = useMemo(
    () => (searchedSeason?.key === seasonLookupKey ? searchedSeason.ids : []),
    [searchedSeason, seasonLookupKey],
  );
  const searchedSeasonEntry = useMemo(
    () =>
      searchedSeasonIds[0]
        ? {
            id: searchedSeasonIds[0],
            type: "series" as const,
            name: seasonLookupQuery(seasonLookupSeries, tvdbActiveSeason?.name ?? ""),
          }
        : null,
    [searchedSeasonIds, seasonLookupSeries, tvdbActiveSeason?.name],
  );
  const visibleFirstOwner = tvdbPanel.panel?.visibleEpisodes.find(
    (ep) => ep.imdbSeason === seasonHint && ep.imdbEpisode === 1,
  )?.sourceMetaId;
  // Resolve the selected provider season independently of franchise navigation:
  // the picker can stay on the same page while its episode owner changes.
  const [nativeSeason, setNativeSeason] = useState<{
    page: string;
    season: number;
    episodes: KitsuEpisode[];
  } | null>(null);
  useEffect(() => {
    if (seasonHint == null || seasonHint < 1 || (!tvdbPanel.panel && !activeIsAnchor)) return;
    let cancelled = false;
    // A named TVDB season may belong to a newer cour missing from `franchise`.
    // Wait for the safely matched search result before using a generic tracker fallback.
    if (needsSeasonLookup && searchedSeason?.key !== seasonLookupKey) return;
    const selectedEntry = premiereEntry ?? savedSeasonEntry ?? searchedSeasonEntry;
    if (selectedEntry && selectedEntry.id !== currentId) {
      // A single catalog season can span several native cours. Trust only
      // episode rows explicitly mapped to this IMDb title and season.
      const candidateIds = searchedSeasonIds.includes(selectedEntry.id)
        ? searchedSeasonIds
        : [selectedEntry.id];
      void Promise.all(
        candidateIds.map(async (candidate) => {
          const id = parseKitsuId(candidate);
          if (id == null) return [];
          const rows = await fetchEntryEpisodes(id, settings).catch(() => [] as KitsuEpisode[]);
          return rows.filter((ep) => ep.imdbId === imdbId && ep.imdbSeason === seasonHint);
        }),
      ).then((groups) => {
        if (cancelled) return;
        const verified = groups.flat();
        if (verified.length)
          setNativeSeason({
            page: meta.id,
            season: seasonHint,
            episodes: verified,
          });
      });
      return () => {
        cancelled = true;
      };
    }
    const mappedOwners = new Set(
      franchiseEpisodes
        .filter((ep) => ep.imdbSeason === seasonHint && ep.imdbEpisode === 1)
        .map((ep) => ep.sourceMetaId ?? ep.streamId?.match(/^(kitsu:\d+):\d+$/)?.[1] ?? currentId)
        .filter((id) => parseKitsuId(id) != null),
    );
    const mappedId = visibleFirstOwner ?? (mappedOwners.size === 1 ? [...mappedOwners][0] : null);
    const ownerRequest = mappedId
      ? Promise.resolve({ id: mappedId })
      : resolveTrackerAnimeEntry(meta.id, { season: seasonHint, episode: 1 });
    void ownerRequest
      .then(async (owner) => {
        const id = owner && parseKitsuId(owner.id);
        if (cancelled || id == null) return;
        if (
          owner?.id === meta.id &&
          episodes.some((ep) => ep.imdbId === imdbId && ep.imdbSeason === seasonHint)
        ) {
          if (!cancelled) setNativeSeason({ page: meta.id, season: seasonHint, episodes });
          return;
        }
        const rows = await fetchEntryEpisodes(id, settings);
        if (!cancelled && rows.some((ep) => ep.imdbId === imdbId && ep.imdbSeason === seasonHint))
          setNativeSeason({
            page: meta.id,
            season: seasonHint,
            episodes: rows,
          });
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [
    meta.id,
    seasonHint,
    activeIsAnchor,
    Boolean(tvdbPanel.panel),
    visibleFirstOwner,
    premiereEntry,
    savedSeasonEntry,
    searchedSeasonEntry,
    searchedSeasonIds,
    searchedSeason,
    seasonLookupKey,
    needsSeasonLookup,
    imdbId,
    settings,
    franchiseEpisodes,
    currentId,
    episodes,
  ]);
  // The matched franchise entry's episodes carry their TMDB season number (AniZip), which selects
  // the right localized per-season overview so the hero changes per season instead of staying static.
  const seasonOverview = useMemo(() => {
    if (!seasonEntry || !seasonOverviews) return undefined;
    const counts = new Map<number, number>();
    for (const ep of franchiseEpisodes) {
      if (ep.sourceMetaId !== seasonEntry.meta.id || ep.imdbSeason == null) continue;
      counts.set(ep.imdbSeason, (counts.get(ep.imdbSeason) ?? 0) + 1);
    }
    let best: number | null = null;
    let bestN = 0;
    for (const [s, n] of counts) {
      if (n > bestN) {
        best = s;
        bestN = n;
      }
    }
    return best != null ? seasonOverviews[best] : undefined;
  }, [seasonEntry, seasonOverviews, franchiseEpisodes]);
  useEffect(() => {
    onSeasonArtRef.current?.(
      seasonEntry
        ? {
            background: seasonEntry.meta.background,
            description: seasonOverview ?? localizedOverview ?? seasonEntry.meta.description,
            logo: seasonEntry.meta.logo,
            name: seasonEntry.meta.name,
            entryId: seasonEntry.meta.id,
          }
        : null,
    );
  }, [seasonEntry, localizedOverview, seasonOverview]);
  useEffect(() => () => onSeasonArtRef.current?.(null), []);
  const proxyImages = useTvdbProxyImages(
    parseKitsuId(meta.id),
    imdbId ?? null,
    episodes.length,
    "aired",
  );
  const entrySeason =
    episodes.find((ep) => ep.imdbId === imdbId && ep.imdbSeason != null)?.imdbSeason ??
    episodes.find((ep) => ep.imdbSeason != null)?.imdbSeason ??
    null;
  const selectedWork = premiereEntry ?? savedSeasonEntry ?? searchedSeasonEntry;
  const seasonTitle =
    selectedWork && selectedWork.id !== currentId && !tvdbActiveSeason?.isGenericName
      ? tvdbActiveSeason?.name
      : undefined;
  const yearMatch = /(\d{4})/.exec(
    (seasonTitle && tvdbActiveSeason?.year) || meta.releaseInfo || "",
  );
  const { ratings, season: ratingSeason } = useEntryEpisodeRatings(
    imdbId ?? null,
    seasonHint ?? entrySeason,
    seasonTitle ?? selectedWork?.name ?? meta.name ?? null,
    yearMatch ? Number(yearMatch[1]) : null,
  );
  const unratedDisplay = tvdbPanel.panel
    ? tvdbPanel.panel.visibleEpisodes
    : !activeIsAnchor
      ? entryEpisodes
      : effectiveOrder
        ? effectiveOrder.visibleEpisodes
        : episodes;
  const selectedRows = useMemo(() => {
    if (!nativeSeason || nativeSeason.page !== meta.id || nativeSeason.season !== seasonHint)
      return unratedDisplay;
    if (!tvdbPanel.panel && !activeIsAnchor) return unratedDisplay;
    return nativeSeasonRows(unratedDisplay, nativeSeason.episodes, nativeSeason.season);
  }, [nativeSeason, meta.id, seasonHint, unratedDisplay, Boolean(tvdbPanel.panel), activeIsAnchor]);
  const ratingOwner = selectedRows[0]?.sourceMetaId ?? meta.id;
  const baseDisplay = useMemo(
    () =>
      withEpisodeImdbRatings(selectedRows, ratings, {
        seriesMetaId: ratingOwner,
        seriesImdbId: imdbId ?? null,
        ratingSeason,
      }),
    [selectedRows, ratings, ratingOwner, imdbId, ratingSeason],
  );
  useEffect(() => {
    if (!onHeatmapRatings) return;
    const resolved = new Map<string, number>();
    for (const episode of baseDisplay) {
      const season = episode.imdbSeason;
      const number = episode.imdbEpisode;
      const rating = episode.rating;
      if (
        !episode.ratingIsImdb ||
        season == null ||
        number == null ||
        typeof rating !== "number" ||
        !Number.isFinite(rating) ||
        rating <= 0 ||
        rating > 10
      ) {
        continue;
      }
      resolved.set(`${season}:${number}`, rating);
    }
    if (resolved.size > 0) onHeatmapRatings(resolved);
  }, [baseDisplay, onHeatmapRatings]);
  const artworkSeasons = useMemo(
    () => [
      ...new Set(
        baseDisplay
          .map((e) => e.imdbSeason ?? e.seasonNumber)
          .filter((s): s is number => s != null && s > 0),
      ),
    ],
    [baseDisplay],
  );
  const artworkNeeded = useMemo(
    () =>
      baseDisplay.some(
        (e) => !e.thumbnail || !e.synopsis?.trim() || isPlaceholderEpisodeText(e.synopsis),
      ),
    [baseDisplay],
  );
  const artwork = useEpisodeArtwork(
    meta.id,
    imdbId ?? null,
    settings.tmdbKey,
    artworkSeasons,
    artworkNeeded,
  );
  // Only rows with a known future date are provably unaired and skip artwork /
  // badge as upcoming. A merely undated row past the aired frontier may have
  // aired, so it keeps its still and is not marked upcoming.
  const unairedIds = useMemo(() => {
    const ids = new Set<number>();
    unairedIndexes(baseDisplay).forEach((i) => {
      const ep = baseDisplay[i];
      if (ep.airdate && isUpcomingDate(ep.airdate)) ids.add(ep.id);
    });
    return ids;
  }, [baseDisplay]);
  const displayEpisodes = useMemo(() => {
    // The TVDB order can still say "TBA" for an episode that already aired while
    // the entry's own episodes know the real title; fill those in, keep TBA for
    // episodes that have not aired. Missing stills and descriptions come from
    // the artwork map (TMDB first, then Cinemeta).
    const filled = fillAiredPlaceholderTitles(
      baseDisplay,
      franchiseEpisodes,
      Date.now(),
      tmdbLanguageIso(),
    );
    let changed = false;
    const out = filled.map((ep) => {
      // An episode that has not aired has no real still or description
      // anywhere yet, so any artwork-map hit would be another season's data
      // borrowed through a differently-numbered provider season.
      if (unairedIds.has(ep.id)) return ep;
      const img = pickTvdbImage(proxyImages, ep, { preferAbsolute: soloEntry });
      if (img) {
        changed = true;
        return {
          ...ep,
          thumbnail: img,
          thumbnailFallback:
            img !== ep.thumbnail ? (ep.thumbnail ?? ep.thumbnailFallback) : ep.thumbnailFallback,
        };
      }
      const pair =
        ep.imdbSeason != null && ep.imdbEpisode != null
          ? `${ep.imdbSeason}:${ep.imdbEpisode}`
          : null;
      const art = pair ? artwork.get(pair) : undefined;
      let next = ep;
      if (!next.thumbnail && art?.thumbnail) {
        next = { ...next, thumbnail: art.thumbnail };
        changed = true;
      }
      if ((!next.synopsis?.trim() || isPlaceholderEpisodeText(next.synopsis)) && art?.synopsis) {
        next = { ...next, synopsis: art.synopsis };
        changed = true;
      }
      if (!next.length && art?.runtime) {
        next = { ...next, length: art.runtime };
        changed = true;
      }
      return next;
    });
    return changed ? out : filled;
  }, [baseDisplay, proxyImages, franchiseEpisodes, artwork, unairedIds, soloEntry]);
  const multiEntryWatched = useEntryTrackerWatched(displayEpisodes);
  const simklBySource = useSimklAnimeWatched(
    displayEpisodes,
    [trackId, meta.id].find((id) => id && /^(kitsu|mal|anilist|anidb):\d+$/.test(id)) ?? null,
    imdbId ?? (meta.id.startsWith("tt") ? meta.id : null),
  );
  const displaySourceId = useMemo(() => {
    const ids = new Set<string>();
    for (const e of displayEpisodes) if (e.sourceMetaId != null) ids.add(e.sourceMetaId);
    return ids.size === 1 ? [...ids][0] : null;
  }, [displayEpisodes]);
  // Never show the opened base entry's status for another season while its
  // actual owner is unresolved. Saved, searched and premiere candidates are
  // not proof; the selected provider episodes must independently match IMDb.
  const requiresSeasonOwner =
    !activeIsAnchor ||
    Boolean(tvdbPanel.panel && seasonHint != null && seasonHint !== (entrySeason ?? 1));
  const nativeOwner = nativeSeasonOwnerId(nativeSeason, meta.id, seasonHint);
  const verifiedNativeOwner =
    nativeOwner &&
    verifiedSeasonOwnerFromEpisodes(nativeSeason?.episodes ?? [], imdbId, seasonHint) ===
      nativeOwner
      ? nativeOwner
      : null;
  const verifiedDisplayOwner = verifiedSeasonOwnerFromEpisodes(displayEpisodes, imdbId, seasonHint);
  const verifiedFirstCourOwner = verifiedSeasonStartOwnerFromEpisodes(
    nativeSeason?.page === meta.id && nativeSeason.season === seasonHint
      ? nativeSeason.episodes
      : displayEpisodes,
    imdbId,
    seasonHint,
  );
  const selectedCanonicalEntryId = tvdbPanel.panel
    ? (verifiedNativeOwner ??
      verifiedDisplayOwner ??
      verifiedFirstCourOwner ??
      (requiresSeasonOwner ? null : (displaySourceId ?? activeEntryId)))
    : (displaySourceId ?? (activeIsAnchor ? null : activeEntryId));
  useEffect(() => {
    onCanonicalEntry?.(selectedCanonicalEntryId, requiresSeasonOwner);
  }, [selectedCanonicalEntryId, requiresSeasonOwner, onCanonicalEntry]);
  useEffect(() => () => onCanonicalEntry?.(null, false), [onCanonicalEntry]);
  const entryPoolEpisodes = useMemo(
    () =>
      displaySourceId && nativeSeason?.episodes[0]?.sourceMetaId === displaySourceId
        ? nativeSeason.episodes
        : displaySourceId
          ? franchiseEpisodes.filter((e) => e.sourceMetaId === displaySourceId)
          : [],
    [displaySourceId, franchiseEpisodes, nativeSeason],
  );
  const { watchedKeys: entryAnilistWatched } = useAnilistWatched(
    displaySourceId ?? "",
    entryPoolEpisodes,
  );
  const { watchedKeys: entryMalWatched } = useMalWatched(displaySourceId ?? "", entryPoolEpisodes);
  const showSeason = useMemo(
    () =>
      new Set(displayEpisodes.map((e) => e.displaySeason ?? e.seasonNumber ?? e.imdbSeason ?? 1))
        .size > 1,
    [displayEpisodes],
  );
  const { pickerItems, selectPickerItem, franchiseActiveKey } = useAnimeFranchiseNav(
    effectiveOrder,
    franchise,
    currentId,
    activeEntryId,
    onSelectEntry,
  );
  const [watchedMenu, setWatchedMenu] = useState<WatchedMenuTarget | null>(null);
  const openWatchedMenu = (
    e: React.MouseEvent,
    season: number,
    episode: number,
    watched: boolean,
    sourceMetaId?: string,
    absoluteNumber?: number,
  ) => {
    e.preventDefault();
    const selected = displayEpisodes.find(
      (ep) =>
        animeSeasonKey(ep) === season &&
        ep.number === episode &&
        (ep.sourceMetaId ?? meta.id) === (sourceMetaId ?? meta.id) &&
        (absoluteNumber === undefined || ep.absoluteNumber === absoluteNumber),
    );
    setWatchedMenu({
      x: e.clientX,
      y: e.clientY,
      season,
      episode,
      watched,
      queueTarget: selected
        ? {
            meta: routing.metaForEp(selected),
            episode: {
              season: animeSeasonKey(selected),
              episode: selected.number,
              name: selected.title,
              still: selected.thumbnail ?? undefined,
              overview: selected.synopsis || undefined,
              kitsuStreamId: selected.streamId,
              imdbId: selected.imdbId,
              imdbSeason: selected.imdbSeason,
              imdbEpisode: selected.imdbEpisode,
              absoluteNumber: selected.absoluteNumber ?? selected.number,
              tvdbEpisodeId: selected.tvdbEpisodeId,
              sourceMetaId: selected.sourceMetaId,
            },
          }
        : undefined,
      metaId: sourceMetaId,
      absoluteNumber,
      origin: e.currentTarget instanceof HTMLElement ? e.currentTarget : null,
    });
  };

  const { progressFor, nextUpNum, nextUpId, spoilerFor, allWatched } = useAnimeProgressMap({
    episodes,
    displayEpisodes,
    metaId: meta.id,
    trackId,
    traktWatched,
    anilistWatched,
    malWatched,
    pmdbWatched,
    entrySourceId: displaySourceId,
    entryAnilistWatched,
    entryMalWatched,
    entryAnilistBySource: multiEntryWatched.anilist,
    entryMalBySource: multiEntryWatched.mal,
    simklBySource,
    mwVersion,
    settings,
  });
  // The one entry these episodes are; null for a season made of more than one.
  const readOnId = displaySourceId
    ? displayEpisodes.every((ep) => (ep.sourceMetaId ?? currentId) === displaySourceId)
      ? displaySourceId
      : null
    : displayEpisodes.some((ep) => ep.sourceMetaId)
      ? null
      : currentId;
  const readOn = useReadOn({
    entryId: readOnId,
    franchise,
    name: meta.name,
    finished:
      allWatched &&
      displayEpisodes.length ===
        franchise.find((entry) => entry.meta.id === readOnId)?.episodeCount &&
      airedOnly(displayEpisodes, (ep) => ep.airdate).length === displayEpisodes.length,
  });
  const markSeason = (watched: boolean) =>
    routing.markMany(displayEpisodes, watched, {
      rows: [...new Set([...episodes, ...displayEpisodes])],
      isWatched: (ep) => progressFor(ep).watched,
    });
  // Cours share the season page but not a source entry, so mark the displayed
  // order through the clicked card and write each entry's own watched keys.
  const watchedMenuUpTo = watchedMenu
    ? airedOnly(animeUpToEpisodeSlice(displayEpisodes, meta.id, watchedMenu), (ep) => ep.airdate)
    : [];

  const orderedEpisodes = useMemo(
    () => (settings.episodeSort === "newest" ? displayEpisodes.slice().reverse() : displayEpisodes),
    [displayEpisodes, settings.episodeSort],
  );
  const windowed = episodeLayout === "list" || episodeLayout === "strip";
  const batchSize = episodeLayout === "list" ? LIST_BATCH_SIZE : STRIP_BATCH_SIZE;
  const [renderCount, setRenderCount] = useState(batchSize);
  useEffect(() => {
    setRenderCount(batchSize);
  }, [meta.id, episodeLayout, settings.episodeSort, activeEntryId, batchSize]);
  const onPickerSelect = useCallback(
    (key: string) => {
      setRenderCount(batchSize);
      selectPickerItem(key);
    },
    [selectPickerItem, batchSize],
  );
  const onTvdbSelect = useCallback(
    (key: string) => {
      setRenderCount(batchSize);
      tvdbPanel.panel?.onSelect(key);
    },
    [tvdbPanel.panel?.onSelect, batchSize],
  );
  const grow = useCallback(
    () =>
      setRenderCount((c) =>
        c >= orderedEpisodes.length ? c : Math.min(orderedEpisodes.length, c + batchSize),
      ),
    [orderedEpisodes.length, batchSize],
  );
  const reveal = useCallback(
    (n: number, epId?: number | null) => {
      const byId = epId != null ? orderedEpisodes.findIndex((e) => e.id === epId) : -1;
      const idx = byId >= 0 ? byId : orderedEpisodes.findIndex((e) => e.number === n);
      const target = idx >= 0 ? idx : n;
      setRenderCount((c) => Math.max(c, Math.min(orderedEpisodes.length, target + 20)));
    },
    [orderedEpisodes],
  );
  const listEpisodes = windowed ? orderedEpisodes.slice(0, renderCount) : orderedEpisodes;

  const [query, setQuery] = useState("");
  const [searchOpen, setSearchOpen] = useState(false);
  const [aiMode, setAiMode] = useState(false);
  const aiProvider = providerForModel(settings.aiSearchModel);
  const ai = useAnimeAiSearch(
    meta.name,
    displayEpisodes,
    aiKey(settings),
    settings.aiSearchModel,
    aiIsGroq(settings),
  );
  const filteredEpisodes = useMemo(() => {
    if (aiMode && ai.matched) return displayEpisodes.filter((e) => ai.matched!.has(e.number));
    const q = query.trim().toLowerCase();
    if (!q) return null;
    return displayEpisodes.filter(
      (e) =>
        String(e.displayNumber ?? e.number).includes(q) ||
        String(e.number).includes(q) ||
        (e.title ?? "").toLowerCase().includes(q),
    );
  }, [query, displayEpisodes, aiMode, ai.matched]);
  const gridEpisodes = filteredEpisodes ?? displayEpisodes;
  const windowEpisodes = filteredEpisodes
    ? settings.episodeSort === "newest"
      ? filteredEpisodes.slice().reverse()
      : filteredEpisodes
    : listEpisodes;
  const hasMore = windowed && renderCount < orderedEpisodes.length;
  const showSentinel = episodeLayout === "list" && hasMore && !filteredEpisodes;
  const growSoon = useCallback(() => startTransition(grow), [grow]);

  const { source, on, kinds, kind } = useSourceChoice(meta.id, withSources);
  const audio = wantedVoice(
    settings.animeAudioSwitch ? source : { audio: "sub" },
    mainVoice(settings.animeMainVoice),
  );
  const works = () => [
    meta.id,
    ...displayEpisodes.map((ep) => (routing.metaForEp?.(ep) ?? meta).id),
  ];
  const inOrder = filteredEpisodes
    ? settings.episodeSort === "newest"
      ? filteredEpisodes.slice().reverse()
      : filteredEpisodes
    : orderedEpisodes;
  const comesNext = displayEpisodes.find((e) => e.id === nextUpId) ?? displayEpisodes[0];
  // Dub or not is known for an episode once its sources were asked for.
  const { player, openPlayer } = useView();
  const playsHere = player && player.pageDocked !== undefined ? player.episode : undefined;
  const askedEpisode =
    displayEpisodes.find((e) => {
      const one = playsHere && animePlayEpisode(e);
      return one && one.season === playsHere.season && one.episode === playsHere.episode;
    }) ?? comesNext;
  const askedPlay = useMemo(
    () => (askedEpisode ? animePlayEpisode(askedEpisode) : undefined),
    [askedEpisode],
  );
  const known = useKnownStreams(
    askedEpisode ? (routing.metaForEp?.(askedEpisode) ?? meta) : meta,
    askedPlay,
    meta.id,
  );
  const ofKind = useMemo(
    () =>
      kind === "all" || kind === "local"
        ? known
        : known.filter((s) => sectionOf(s, off, kind) === kind),
    [known, kind, off],
  );
  const voices = useAudioChoice(ofKind);
  useLocalLibrary();
  const localFiles = withSources
    ? displayEpisodes.map((ep) =>
        localEpisodesToPlay(
          routing.metaForEp?.(ep) ?? meta,
          animePlayEpisode(ep),
          null,
          ep.imdbId ?? imdbId,
        ),
      )
    : [];
  const saved = useDownloads();
  const here = localFiles.filter((f, i) => {
    if (f.length > 0) return true;
    const want = animePlayEpisode(displayEpisodes[i]);
    const id = (routing.metaForEp?.(displayEpisodes[i]) ?? meta).id;
    return saved.some((d) => d.status === "done" && isDownloadOf(d, [id, meta.id], want));
  }).length;
  // Files carry their own voices, and All only prefers; elsewhere it is known once asked for.
  const dubThere = kind === "all" || kind === "local" || known.length === 0 || voices.dub;
  const eachPlay = useMemo(
    () =>
      displayEpisodes.map((ep) => ({
        meta: routing.metaForEp?.(ep) ?? meta,
        episode: animePlayEpisode(ep),
      })),
    [displayEpisodes, routing.metaForEp, meta],
  );
  const knownEach = useKnownForAll(eachPlay, withSources);
  const [fileRows, setFileRows] = useState(false);
  /** What the chosen place says of an episode: only what is known, never asked for all at once. */
  const marksOf = (ep: KitsuEpisode): { marks: string[]; faint?: boolean } => {
    const i = displayEpisodes.indexOf(ep);
    const want = eachPlay[i];
    if (!want) return { marks: [] };
    const files = localFiles[i] ?? [];
    const item = saved.find((d) => isDownloadOf(d, [want.meta.id, meta.id], want.episode));
    const done = item?.status === "done";
    const mine = files.length > 0 || done;
    const moving = item && (item.status === "downloading" || item.status === "paused");
    if (kind === "local") {
      const best =
        files.find((f) => audio && (fileAudio(f) === "dual" || fileAudio(f) === audio)) ?? files[0];
      if (mine)
        return {
          marks: [
            best?.resolution ?? item?.streamLabel?.match(/\d{3,4}p/)?.[0] ?? "",
            { sub: t("Sub"), dub: t("Dub"), dual: `${t("Sub")}, ${t("Dub")}`, none: "" }[
              (best && fileVoices(best)) || "none"
            ],
          ],
        };
      return {
        faint: true,
        marks: moving
          ? [t("Saving {n}%", { n: Math.round((item.ratio ?? 0) * 100) })]
          : [t("Not here")],
      };
    }
    if (kind === "all")
      return {
        marks:
          mine && on.includes("local")
            ? [t("On device")]
            : moving
              ? [t("Saving {n}%", { n: Math.round((item.ratio ?? 0) * 100) })]
              : [],
      };
    const of = (knownEach[i] ?? []).filter((s) => sectionOf(s, off, kind) === kind);
    const fits = wantedFirst(of, audio);
    const wanted = source.picks?.[kind];
    const best = (wanted && fits.find((s) => fromPick(s, wanted))) || fits[0];
    if (!best) return { marks: [] };
    return {
      marks: [best.resolution ?? "", kind === "online" ? serverName(best) : ""],
    };
  };
  // A longer list than fits is drawn bit by bit, as today's is.
  const [shownCount, setShownCount] = useState(60);
  useEffect(() => setShownCount(60), [meta.id, activeEntryId, kind]);

  const openEpisodeMenu = (e: React.MouseEvent, ep: KitsuEpisode) =>
    openWatchedMenu(
      e,
      animeSeasonKey(ep),
      ep.number,
      progressFor(ep).watched,
      ep.sourceMetaId,
      ep.absoluteNumber,
    );

  const isOneOff = meta.type === "movie" || episodes.length <= 1;
  const autoScrollTarget = useMemo<AutoScrollTarget>(
    () =>
      nextUpNum == null
        ? null
        : {
            episode: nextUpNum,
            id: nextUpId,
            first: orderedEpisodes[0]?.id === nextUpId,
          },
    [nextUpNum, nextUpId, orderedEpisodes],
  );
  const markPicked = useEpisodeAutoScroll({
    scrollRef,
    scopeKey: meta.id,
    seasonKey: `${activeEntryId}:${tvdbPanel.panel?.activeKey ?? order?.activeKey ?? ""}`,
    target: autoScrollTarget,
    ready: !isOneOff && displayEpisodes.length > 0 && !(tvdbPanel.active && !tvdbPanel.panel),
    beforeScroll: reveal,
    nearStays: withSources,
  });
  const pickSeason = useCallback(
    (key: string) => {
      markPicked();
      onPickerSelect(key);
    },
    [markPicked, onPickerSelect],
  );
  const pickTvdbSeason = useCallback(
    (key: string) => {
      markPicked();
      onTvdbSelect(key);
    },
    [markPicked, onTvdbSelect],
  );
  const pickEntry = useCallback(
    (entryId: string) => {
      markPicked();
      onSelectEntry(entryId);
    },
    [markPicked, onSelectEntry],
  );

  useEffect(() => {
    if (!heatmapJump || heatmapJump.nonce === handledHeatmapJump.current) return;
    handledHeatmapJump.current = heatmapJump.nonce;
    if (pendingHeatmapScrollTimeout.current != null)
      clearTimeout(pendingHeatmapScrollTimeout.current);
    pendingHeatmapScroll.current = {
      season: heatmapJump.season,
      episode: heatmapJump.episode,
    };
    // Do not let a target that cannot be resolved later surprise the user
    // after they have navigated to a different anime part themselves.
    pendingHeatmapScrollTimeout.current = setTimeout(() => {
      pendingHeatmapScroll.current = null;
      pendingHeatmapScrollTimeout.current = null;
    }, 2500);
    setHeatmapJumpVersion((version) => version + 1);
  }, [heatmapJump]);

  useEffect(
    () => () => {
      if (pendingHeatmapScrollTimeout.current != null)
        clearTimeout(pendingHeatmapScrollTimeout.current);
    },
    [],
  );

  useEffect(() => {
    const pending = pendingHeatmapScroll.current;
    if (!pending) return;

    // IMDb tells us which rating cell was clicked, while Harbor's episode rows
    // tell us which franchise entry and provider season actually render it.
    // This is essential for long franchises whose display pages do not match
    // IMDb's season boundaries (for example One Piece and Naruto).
    const candidates = franchiseEpisodes.filter(
      (ep) =>
        (ep.imdbSeason ?? ep.seasonNumber) === pending.season &&
        (ep.imdbEpisode ?? ep.number) === pending.episode,
    );
    const owners = new Set(candidates.map((ep) => ep.sourceMetaId ?? currentId));
    const activeOwner = activeIsAnchor ? currentId : activeEntryId;
    if (owners.size > 1) {
      // Several Harbor entries claim this coordinate; never guess a part.
      pendingHeatmapScroll.current = null;
      if (pendingHeatmapScrollTimeout.current != null) {
        clearTimeout(pendingHeatmapScrollTimeout.current);
        pendingHeatmapScrollTimeout.current = null;
      }
      return;
    }
    if (owners.size === 1) {
      const owner = [...owners][0];
      if (owner !== activeOwner) {
        pickEntry(owner);
        return;
      }
    }

    // When Harbor has no franchise row yet (for example a standalone entry),
    // the visible season picker is still a safe fallback. Do not use it for an
    // ambiguous owner, handled above.
    // Never infer a season from the episode number: alternate anime orders can
    // reuse those numbers and would otherwise jump to the wrong page.
    const tvdbSeason = tvdbPanel.panel?.items.find(
      (item) => item.seasonNumber === pending.season || item.key === String(pending.season),
    );
    if (tvdbSeason && tvdbPanel.panel?.activeKey !== tvdbSeason.key) {
      pickTvdbSeason(tvdbSeason.key);
      return;
    }
    const regularSeason = pickerItems.find(
      (item) => item.seasonNumber === pending.season || item.key === String(pending.season),
    );
    if (regularSeason && order?.activeKey !== regularSeason.key) pickSeason(regularSeason.key);
  }, [
    activeEntryId,
    activeIsAnchor,
    currentId,
    franchiseEpisodes,
    heatmapJumpVersion,
    order?.activeKey,
    pickEntry,
    pickSeason,
    pickTvdbSeason,
    pickerItems,
    tvdbPanel.panel,
  ]);

  useEffect(() => {
    const pending = pendingHeatmapScroll.current;
    if (!pending) return;
    const episode = displayEpisodes.find(
      (ep) =>
        (ep.imdbSeason ?? ep.seasonNumber) === pending.season &&
        (ep.imdbEpisode ?? ep.number) === pending.episode,
    );
    if (!episode) return;

    reveal(episode.number, episode.id);
    if (!scrollToHeatmapEpisode(rootRef.current, pending.season, pending.episode)) return;
    pendingHeatmapScroll.current = null;
    if (pendingHeatmapScrollTimeout.current != null) {
      clearTimeout(pendingHeatmapScrollTimeout.current);
      pendingHeatmapScrollTimeout.current = null;
    }
  }, [displayEpisodes, heatmapJumpVersion, reveal, renderCount, episodeLayout]);
  const franchiseStepKeys = useMemo(
    () => pickerFranchise.filter((f) => !isFranchiseExtra(f)).map((f) => f.meta.id),
    [pickerFranchise],
  );

  const didJumpRef = useRef("");
  useEffect(() => {
    if (full || settings.episodeAutoScroll || order || tvdbPanel.panel) return;
    if (nextUpNum == null || didJumpRef.current === meta.id) return;
    const idx = episodes.findIndex((ep) => ep.id === nextUpId);
    if (idx < 12) return;
    didJumpRef.current = meta.id;
    if ((scrollRef.current?.scrollTop ?? 0) > 240) return;
    reveal(nextUpNum, nextUpId);
    scrollToDataEp(scrollRef.current, nextUpNum, {
      behavior: "auto",
      center: true,
      epId: nextUpId,
    });
  }, [full, settings.episodeAutoScroll, nextUpNum, nextUpId, episodes, meta.id, reveal, scrollRef]);

  const downloadEpisodes = useMemo(
    () =>
      displayEpisodes.map((e) => ({
        season: e.seasonNumber || 1,
        episode: e.number,
        name: e.title || undefined,
        kitsuStreamId: e.streamId,
        imdbId: e.imdbId,
        imdbSeason: e.imdbSeason,
        imdbEpisode: e.imdbEpisode,
        tvdbEpisodeId: e.tvdbEpisodeId,
      })),
    [displayEpisodes],
  );
  const explorerPicker = tvdbPanel.panel ?? (activeIsAnchor ? effectiveOrder : null);
  const explorerType =
    tvdbPanel.panel?.activeType ??
    (effectiveOrderProvider(settings) === "tvdb" ? settings.tvdbSeasonType : "aired");

  const showExplorer =
    settings.tvdbSeasonExplorer !== false &&
    !isOneOff &&
    !soloEntry &&
    !!explorerPicker &&
    !["absolute", "tvdbabsolute"].includes(explorerType);
  const tmdbSeasonByNumber = useMemo(
    () => new Map((tmdbSeasons ?? []).map((season) => [season.seasonNumber, season])),
    [tmdbSeasons],
  );
  // TMDB numbers seasons differently in DVD/regional orders, so its metadata
  // is only safe to borrow for aired/official views.
  const tmdbSeasonFallback = explorerType === "aired" || explorerType === "official";
  const explorerItems = useMemo(
    () =>
      (tvdbPanel.panel?.items ?? pickerItems).map((item) => {
        if (!tmdbSeasonFallback) return item;
        const seasonNumber = item.seasonNumber;
        if (seasonNumber == null) return item;
        const tmdb = tmdbSeasonByNumber.get(seasonNumber);
        if (!tmdb) return item;
        return {
          ...item,
          fallbackName: tmdb.nameLanguage === "en" || !tmdb.nameLanguage ? tmdb.name : undefined,
          overview: item.overview || tmdb.overview,
          overviewLanguage: item.overview ? item.overviewLanguage : tmdb.overviewLanguage,
          poster: item.poster || seasonPosters?.[seasonNumber],
        };
      }),
    [tvdbPanel.panel?.items, pickerItems, tmdbSeasonByNumber, tmdbSeasonFallback, seasonPosters],
  );
  const explorer = useSeasonExplorerView({
    metaId: meta.id,
    imdbId,
    tvdbKey: settings.tvdbKey,
    tmdbKey: settings.tmdbKey,
    tmdbTvId,
    seasonPosters,
    titlePoster: meta.poster,
    seasonType: explorerType === "aired" ? "official" : explorerType,
    lang: effectiveTmdbLanguage(),
    items: explorerItems,
    activeKey: tvdbPanel.panel?.activeKey ?? franchiseActiveKey ?? explorerPicker?.activeKey ?? "",
    enabled: showExplorer,
    allowProxy: true,
  });

  const activeSeasonKey =
    tvdbPanel.panel?.activeKey ?? franchiseActiveKey ?? explorerPicker?.activeKey ?? "";
  const seasonItems = useMemo(() => {
    const works = franchise.filter((f) => !isFranchiseExtra(f));
    return explorer.items
      .filter((i) => !i.extra || i.key === activeSeasonKey)
      .map((i) => ({
        ...i,
        poster: i.poster || (i.seasonNumber ? works[i.seasonNumber - 1]?.meta.poster : undefined),
      }));
  }, [explorer.items, activeSeasonKey, franchise]);
  const seasonKey = activeSeasonKey;
  // A season that opened as a page of its own keeps the line it was pressed in.
  const held = seasonItems.length > 1 ? null : heldSeasons(meta.id);
  const lineItems = held && held.items.length > 1 ? held.items : seasonItems;
  const stepTo = (key: string) => {
    seasonPicked({
      titleId: meta.id,
      items: lineItems,
      key,
      steps: { keys: franchiseStepKeys, franchise: pickerFranchise },
    });
    pickEntry(key);
  };
  const noMatch = (
    <div className="flex flex-col items-center gap-2 py-20 text-center">
      <p className="text-[14px] text-ink-muted">{t("No episodes match your search")}</p>
      <button
        onClick={() => setQuery("")}
        className="text-[13px] font-medium text-accent transition-opacity hover:opacity-80"
      >
        {t("Clear search")}
      </button>
    </div>
  );
  const pickAnySeason = tvdbPanel.panel ? pickTvdbSeason : pickSeason;
  const filesOf = useCallback(
    (m: Meta, ep?: PlayEpisode) =>
      ep ? localEpisodesToPlay(m, ep, null, ep.imdbId ?? imdbId) : [],
    [imdbId],
  );
  const episodeList =
    episodeLayout === "list" ? (
      <div className="flex flex-col gap-1">
        {windowEpisodes.map((ep) => (
          <AnimeEpisodeRow
            key={ep.id}
            meta={meta}
            ep={ep}
            progress={progressFor(ep)}
            spoiler={spoilerFor(ep)}
            onContextMenu={openWatchedMenu}
            metaForEp={routing.metaForEp}
            showSeason={showSeason}
            forceUpcoming={unairedIds.has(ep.id)}
          />
        ))}
        {showSentinel && (
          <ListEnd
            root={scrollRef}
            margin="1200px 0px"
            count={windowEpisodes.length}
            onNear={growSoon}
          />
        )}
      </div>
    ) : (
      <AnimeEpisodeStrip
        layout={episodeLayout === "grid" ? "grid" : "strip"}
        meta={meta}
        episodes={episodeLayout === "grid" ? gridEpisodes : windowEpisodes}
        nextUp={(ep) => ep.id === nextUpId}
        progressFor={progressFor}
        spoilerFor={spoilerFor}
        onContextMenu={openWatchedMenu}
        onReachEnd={episodeLayout === "grid" ? undefined : grow}
        metaForEp={routing.metaForEp}
        showSeason={showSeason}
        unairedIds={unairedIds}
        calm={withSources && episodeLayout === "grid" ? marksOf : undefined}
      />
    );

  return (
    <div ref={rootRef} data-anime-episodes className="flex flex-col gap-6 scroll-mt-24">
      {showExplorer && explorerPicker && !withSources && (
        <SeasonExplorer
          key={`${meta.id}:${explorerType}`}
          data={explorer}
          background={meta.background}
          overview={meta.description}
          activeKey={tvdbPanel.panel?.activeKey ?? franchiseActiveKey ?? explorerPicker.activeKey}
          onSelect={tvdbPanel.panel ? pickTvdbSeason : pickSeason}
        />
      )}
      <div data-scroll-anchor="detail-episodes" className="flex flex-col gap-4">
        <div className="flex items-start justify-between gap-4">
          <h3 className="shrink-0 pt-1 text-[22px] font-medium tracking-tight text-ink">
            {isOneOff ? t("Movie") : t("Episodes")}
          </h3>
          <div className="flex min-w-0 flex-wrap items-center justify-end gap-2 xl:gap-3">
            {/* The manga itself is with the title's actions; here only the chapter to go on from. */}
            {readOn?.after && <ReadOnButton to={readOn} />}
            {!isOneOff && (
              <p data-episode-count="" className="hidden text-[13px] text-ink-subtle 2xl:block">
                {displayEpisodes.length === 1
                  ? t("{n} episode", { n: displayEpisodes.length })
                  : t("{n} episodes", { n: displayEpisodes.length })}
              </p>
            )}
            {!isOneOff && (
              <EpisodeTools>
                <EpisodeDownloadsMenu meta={meta} episodes={downloadEpisodes} />
                <AnimeRandomButton episodes={displayEpisodes} metaForEp={routing.metaForEp} />
                <EpisodeLayoutToggle value={episodeLayout} onChange={setEpisodeLayout} />
                <EpisodeGridControls
                  sort={settings.episodeSort}
                  onSort={(s) => update({ episodeSort: s })}
                  allWatched={allWatched}
                  onMarkSeason={markSeason}
                />
                <EpisodeSearchToggle
                  searchActive={searchOpen || query.trim().length > 0}
                  aiMode={aiMode}
                  aiEnabled={!!(settings.aiSearchKey.trim() || settings.aiGroqKey.trim())}
                  aiProvider={aiProvider}
                  onSearch={() => {
                    setSearchOpen((v) => !v);
                    setAiMode(false);
                    ai.reset();
                  }}
                  onAskAi={() => {
                    setAiMode(true);
                    setSearchOpen(false);
                    setQuery("");
                  }}
                />
              </EpisodeTools>
            )}
            {isOneOff ? (
              franchise.length > 1 ? (
                <AnimeSeasonPicker
                  franchise={pickerFranchise}
                  activeEntryId={activeEntryId}
                  onSelectEntry={onSelectEntry}
                />
              ) : null
            ) : tvdbPanel.panel ? (
              <SeasonStepper
                keys={pickerStepKeys(tvdbPanel.panel.items)}
                activeKey={tvdbPanel.panel.activeKey}
                onSelect={pickTvdbSeason}
              >
                <TvdbOrderPanel
                  items={explorer.items}
                  activeKey={tvdbPanel.panel.activeKey}
                  onSelect={pickTvdbSeason}
                  orderTypes={tvdbPanel.panel.orderTypes}
                  activeType={tvdbPanel.panel.activeType}
                  onSelectType={(v) =>
                    update({
                      tvdbSeasonType: v as typeof settings.tvdbSeasonType,
                    })
                  }
                />
              </SeasonStepper>
            ) : tvdbPanel.active ? (
              <div aria-hidden className="h-10 w-44 animate-pulse rounded-full bg-white/[0.06]" />
            ) : effectiveOrder ? (
              <SeasonStepper
                keys={pickerStepKeys(pickerItems)}
                activeKey={franchiseActiveKey ?? effectiveOrder.activeKey}
                onSelect={pickSeason}
              >
                <SeasonArcPicker
                  items={explorer.items}
                  activeKey={franchiseActiveKey ?? effectiveOrder.activeKey}
                  onSelect={pickSeason}
                />
              </SeasonStepper>
            ) : franchise.length > 1 ? (
              <SeasonStepper keys={franchiseStepKeys} activeKey={activeEntryId} onSelect={stepTo}>
                <AnimeSeasonPicker
                  franchise={pickerFranchise}
                  activeEntryId={activeEntryId}
                  onSelectEntry={stepTo}
                />
              </SeasonStepper>
            ) : null}
          </div>
        </div>
        {!isOneOff && aiMode && (
          <AnimeAiBar
            provider={aiProvider}
            loading={ai.status === "loading"}
            onSubmit={ai.run}
            onExit={() => {
              setAiMode(false);
              ai.reset();
            }}
          />
        )}
        {!isOneOff && !aiMode && searchOpen && (
          <EpisodeSearch
            query={query}
            onQuery={setQuery}
            matched={filteredEpisodes?.length ?? null}
          />
        )}
      </div>
      {withSources && !isOneOff && lineItems.length > 1 && (
        <SeasonLine
          titleId={meta.id}
          items={lineItems}
          activeKey={lineItems === seasonItems ? seasonKey : (held?.key ?? seasonKey)}
          onSelect={(key) => {
            seasonPicked({ titleId: meta.id, items: lineItems, key });
            pickAnySeason(key);
          }}
        />
      )}
      {withSources && !isOneOff && (
        <SourceLine
          kind={kind}
          kinds={kinds}
          files={here}
          facts={
            lineItems.length > 1
              ? undefined
              : seasonFacts(seasonItems[0], displayEpisodes.length, t)
          }
          onKind={(next) => setAnimeSource(meta.id, { kind: next })}
        />
      )}
      {isOneOff ? (
        <MovieEntryCard meta={meta} ep={episodes[0]} watched={anilistCompleted || malCompleted} />
      ) : withSources ? (
        <EpisodePlace
          kind={kind}
          order={on}
          season={seasonKey}
          meta={meta}
          episodes={inOrder}
          first={comesNext}
          audio={audio}
          pick={source.picks?.[kind] ?? null}
          onPick={(pick) => setAnimeSource(meta.id, { picks: { ...source.picks, [kind]: pick } })}
          onVoice={(next) => pickAudio(works(), next)}
          onHeard={(heard) => rememberHeard(works(), heard)}
          voices={(playing) =>
            settings.animeAudioSwitch && (
              <AudioTabs
                value={markedVoice(playing, audio)}
                dub={dubThere}
                language={voices.languages[0]}
                onChange={(next) => pickAudio(works(), next)}
              />
            )
          }
          filesOf={filesOf}
          progressFor={progressFor}
          spoilerFor={spoilerFor}
          onContextMenu={openEpisodeMenu}
          metaForEp={routing.metaForEp}
          listOnly={!!filteredEpisodes}
          head={
            kind === "local" && (
              <LocalEpisodes
                meta={meta}
                episodes={displayEpisodes}
                shown={inOrder.slice(0, shownCount)}
                imdbId={imdbId}
                audio={audio ?? "sub"}
                metaForEp={routing.metaForEp}
                progressFor={progressFor}
                spoilerFor={spoilerFor}
                onContextMenu={openEpisodeMenu}
                rows={fileRows}
                onPlay={(src) =>
                  openPlayer({
                    ...src,
                    meta: { ...src.meta, background: meta.background },
                    pageDocked: true,
                  })
                }
                details={
                  <button
                    type="button"
                    aria-expanded={fileRows}
                    onClick={() => setFileRows((v) => !v)}
                    className="underline-offset-4 hover:text-ink hover:underline focus-visible:underline"
                  >
                    {fileRows ? t("Show pictures") : t("File details")}
                  </button>
                }
              />
            )
          }
        >
          {kind === "local" && fileRows
            ? shownCount < inOrder.length && (
                <ListEnd
                  root={scrollRef}
                  margin="800px 0px"
                  count={shownCount}
                  onNear={() => setShownCount((n) => n + 60)}
                />
              )
            : filteredEpisodes?.length === 0
              ? noMatch
              : episodeList}
        </EpisodePlace>
      ) : (
        <div key={episodeLayout} className="animate-fade-in">
          {filteredEpisodes && filteredEpisodes.length === 0 ? noMatch : episodeList}
        </div>
      )}
      {readOn && !isOneOff && <ReadOnEnd to={readOn} />}
      {watchedMenu && (
        <EpisodeWatchedMenu
          metaId={watchedMenu.metaId ?? meta.id}
          syncMetaId={
            (watchedMenu.metaId ?? meta.id) === meta.id &&
            trackId &&
            /^(kitsu|mal|anilist|anidb):/.test(trackId) &&
            !/^(kitsu|mal|anilist|anidb):/.test(meta.id)
              ? trackId
              : undefined
          }
          meta={
            watchedMenu.metaId
              ? routing.manualMetaFor(watchedMenu.metaId)
              : {
                  type: "series",
                  name: meta.name,
                  poster: meta.poster,
                  background: meta.background,
                }
          }
          target={watchedMenu}
          upToScope={{
            count: watchedMenuUpTo.length,
            markWatched: () => routing.markMany(watchedMenuUpTo, true),
          }}
          onClose={() => setWatchedMenu(null)}
        />
      )}
    </div>
  );
});
