import { useWantedAudio } from "@/lib/anime-source";
import { useAutoOrder } from "@/lib/my-languages/auto-order";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { ResolvingSelection } from "@/views/play-picker/use-pick-handler";
import type { Meta } from "@/lib/cinemeta";
import { useActiveKid } from "@/lib/profiles";
import { onChannel, type OwnTune } from "@/lib/own-channels/tune";
import { useSettings } from "@/lib/settings";
import { filterStreamsByMode } from "@/lib/streams/mode";
import type { ScoredStream } from "@/lib/streams/types";
import type { Wish } from "@/lib/my-languages/choose";
import { useTogether } from "@/lib/together/provider";
import { useView, type PlayEpisode, type PlayerSrc } from "@/lib/view";
import { isLivePlaybackSrc } from "@/lib/player/live-src";
import { playError, streamIdentity, type PickerError } from "@/views/play-picker/picker-utils";
import {
  streamMatchesRememberedSource,
  streamMatchesSource,
  streamOfferedByAddon,
} from "@/lib/playback-history";
import { useAutoCandidates } from "@/views/play-picker/use-auto-candidates";
import { useAutoFire } from "@/views/play-picker/use-auto-fire";
import { mayGoDirect } from "@/lib/torrent/stremio-stream";
import { usePickHandler } from "@/views/play-picker/use-pick-handler";
import { useRoomInvite } from "@/views/play-picker/use-room-invite";
import { useOnSomebodyElse, useSameAsAtStart } from "@/lib/child-open";
import type { BpStreams } from "./use-bp-streams";

const ANIME_ID_RE = /^(kitsu|mal|anilist|anidb):/;
const RESOLVE_TIMEOUT_MS = 150_000;
const AUTO_GIVEUP_MS = 45_000;

export type BpStreamPlay = {
  play: (s: ScoredStream) => void;
  openLocal: (src: PlayerSrc) => void;
  resolvingKey: string | null;
  error: PickerError | null;
  clearError: () => void;
  failed: (s: ScoredStream) => boolean;
  p2pConfirm: ScoredStream | null;
  confirmP2p: (remember: boolean) => void;
  cancelP2p: () => void;
  preselect: PlayerSrc | null;
  startPreselect: (src: PlayerSrc) => void;
  cancelPreselect: () => void;
  autoBusy: boolean;
  autoExhausted: boolean;
  /** Everything that starts by itself was tried. */
  nothingPlays: boolean;
  autoAttemptIdx: number;
  autoTriedCount: number;
  cancelAuto: () => void;
  browseManually: () => void;
  /** Whose languages the list is ordered by; null while a host decides. */
  wish: Wish | null;
};

export function useBpStreamPlay(params: {
  meta: Meta;
  episode?: PlayEpisode;
  s: BpStreams;
  autoPlay?: boolean;
  attempt?: number;
  /** The channel of one's own this title runs on. */
  ownChannel?: OwnTune;
  resume?: boolean;
  intent?: "play" | "download";
  onPick?: (s: ScoredStream) => void | Promise<void>;
  /** A file of one's own may still go first. */
  hold?: boolean;
}): BpStreamPlay {
  const { meta, episode, s, autoPlay, attempt, ownChannel, resume, intent, onPick, hold } = params;
  const { settings, update } = useSettings();
  const { openPlayer: openFound, player } = useView();
  // On a channel a title starts at the minute that runs now, whatever was found and how long it took.
  const openPlayer = useCallback(
    (src: PlayerSrc) => openFound(ownChannel ? onChannel(src, ownChannel, Date.now()) : src),
    [openFound, ownChannel],
  );
  const kid = useActiveKid();
  const {
    snapshot: roomSnapshot,
    sendInvite,
    claimHost,
    wasInvitedTo,
    clientId,
    hostSource,
    roomGuestPick,
    lastInviteProto,
  } = useTogether();
  const inSession = roomSnapshot.state === "joined";
  const { inviteKey, canInvite, inviteSentRef, hostSourceForMedia, expectHostSource } =
    useRoomInvite({
      meta,
      episode,
      inSession,
      roomSnapshot,
      clientId,
      hostSource,
      lastInviteProto,
      wasInvitedTo,
      claimHost,
      sendInvite,
    });

  const [resolving, setResolving] = useState<ResolvingSelection | null>(null);
  const [error, setError] = useState<PickerError | null>(null);
  const [pendingKey, setPendingKey] = useState<string | null>(null);
  const [failedStreams, setFailedStreams] = useState<Set<ScoredStream>>(new Set());
  const [preselect, setPreselect] = useState<PlayerSrc | null>(null);
  const [autoAttemptIdx, setAutoAttemptIdx] = useState(0);
  const [autoExhausted, setAutoExhausted] = useState(false);
  const [autoCancelled, setAutoCancelled] = useState(false);
  const autoFiredRef = useRef(false);
  const isAnimeMetaId = ANIME_ID_RE.test(meta.id);
  const seasonLock = settings.seasonSourceLock && (meta.type === "series" || isAnimeMetaId);
  const p2pAutoConsent = mayGoDirect(s.debrids) && (settings.torrentYes || !!kid);
  const season = isAnimeMetaId ? null : (episode?.season ?? null);
  const episodeNo = isAnimeMetaId ? null : (episode?.episode ?? null);

  const isLiveLike = isLivePlaybackSrc({ meta });
  const stillTheirs = useSameAsAtStart();
  useOnSomebodyElse(() => setPreselect(null));
  // onPick means the caller owns playback (switch source), so auto-fire must not
  // reach past it into openPlayer and start a second session.
  const autoActive =
    stillTheirs &&
    !hold &&
    !onPick &&
    intent !== "download" &&
    !!((autoPlay && !isLiveLike) || wasInvitedTo(inviteKey)) &&
    !autoCancelled &&
    !autoExhausted &&
    !roomGuestPick;

  const hasStrongAddon = useMemo(
    () => (s.addons ?? []).some((a) => /mediafusion|comet/i.test(a.manifest?.name ?? "")),
    [s.addons],
  );
  const isTorrentioStream = useCallback(
    (x: ScoredStream) => /torrentio/i.test(x.addonName ?? ""),
    [],
  );

  const filteredPicker = useMemo(
    () =>
      s.result
        ? {
            // When the chosen kind has nothing, the others are tried, as on the computer.
            all:
              s.streams.length === 0 && s.done && s.total === 0
                ? filterStreamsByMode(s.result.picker.all, settings.streamMode)
                : s.streams,
            allRaw: s.result.picker.all,
            primary: s.result.picker.primary,
          }
        : null,
    [s.result, s.streams, s.done, s.total, settings.streamMode],
  );

  const rankedCandidates = useAutoCandidates({
    filteredPicker,
    previousPlayback: s.previousPlayback,
    sourceEntry: s.sourceEntry,
    isCached: s.isCached,
    debrids: s.debrids,
    addons: s.addons,
    hasStrongAddon,
    isTorrentioStream,
    preferredLangs: s.preferredLangs,
    hostSource: hostSourceForMedia,
    prefer1080: !!kid,
    preferPacks: seasonLock,
    sourceEntryFirst: seasonLock,
    season,
    episode: episodeNo,
    expectedTitle: meta.name,
    expectedTitles: s.animeTitles,
    isAnime: s.isAnimeRequest,
    filterDisabled: s.filterDisabled,
  });

  const { previousPlayback, sourceEntry } = s;
  const remembered = useMemo(
    () => ({
      same: (x: ScoredStream) =>
        !!previousPlayback && streamMatchesRememberedSource(x, previousPlayback),
      series: (x: ScoredStream) => !!sourceEntry && streamMatchesSource(x, sourceEntry),
    }),
    [previousPlayback, sourceEntry],
  );
  const pageAudio = useWantedAudio(meta.id);
  const {
    candidates: autoCandidates,
    langFits,
    wish,
  } = useAutoOrder({
    meta,
    anime: s.isAnimeRequest,
    live: isLiveLike,
    wanted: s.isAnimeRequest || (pageAudio !== "sub" && pageAudio !== "dub") ? pageAudio : null,
    ranked: rankedCandidates,
    withHost: !!hostSourceForMedia,
    isCached: s.isCached,
    remembered,
  });

  const openPlayerGated = useCallback(
    (src: PlayerSrc) => {
      const applicable =
        settings.subtitlePreselect &&
        !ownChannel &&
        !inSession &&
        !src.autoFired &&
        !src.isLive &&
        !src.meta.id?.startsWith("iptv:") &&
        (src.meta.type === "movie" || src.meta.type === "series" || src.meta.type === "anime");
      if (!applicable) {
        openPlayer(src);
        return;
      }
      setResolving(null);
      setPreselect(src);
    },
    [settings.subtitlePreselect, inSession, openPlayer, ownChannel],
  );

  const browse = useCallback(() => {
    setAutoCancelled(true);
    setAutoExhausted(false);
  }, []);
  const { refresh } = s;
  const tryAutoAgain = useCallback(() => {
    autoFiredRef.current = false;
    setAutoAttemptIdx(0);
    setAutoCancelled(false);
    refresh();
  }, [refresh]);

  const { onPlay, nothingAutomatic, abortResolve, p2pConfirm, confirmP2p, cancelP2p } =
    usePickHandler({
      meta,
      imdbId: s.imdbId,
      imdbIdVerified: s.imdbIdVerified,
      episode,
      resume,
      debrids: s.debrids,
      isCached: s.isCached,
      seasonLock,
      p2pAutoConsent,
      streamMode: settings.streamMode,
      inSession,
      canInvite,
      inviteSentRef,
      sendInvite,
      claimHost,
      openPlayer: openPlayerGated,
      ownChannel,
      intent,
      autoActive,
      attempt,
      autoAttemptIdx,
      autoCandidates,
      autoFiredRef,
      setAutoAttemptIdx,
      setAutoExhausted,
      browse,
      tryAutoAgain,
      setFailedStreams,
      setResolveError: setError,
      setResolving,
    });

  const preferredSourceEntry =
    seasonLock && s.sourceEntry ? s.sourceEntry : (s.previousPlayback ?? s.sourceEntry);
  const preferredSourceMatched = (() => {
    const candidate = autoCandidates[0];
    if (!preferredSourceEntry || !candidate) return false;
    if (preferredSourceEntry === s.previousPlayback)
      return streamMatchesRememberedSource(candidate, preferredSourceEntry);
    return (
      streamMatchesSource(candidate, preferredSourceEntry) &&
      (!preferredSourceEntry.addonId ||
        streamOfferedByAddon(candidate, preferredSourceEntry.addonId))
    );
  })();

  useAutoFire({
    autoActive,
    autoCandidates,
    resolving,
    autoAttemptIdx,
    autoSettleReady: s.autoSettleReady,
    pipelineDone: s.done,
    firstResultAt: s.firstResultAt,
    isCached: s.isCached,
    debrids: s.debrids,
    p2pAutoConsent,
    langFits,
    hasStrongAddon,
    isTorrentioStream,
    expectHostSource,
    hostSource: hostSourceForMedia,
    preferredSourceEntry,
    preferredSourceMatched,
    season,
    episode: episodeNo,
    addonQuorum: s.addonQuorum,
    pipelineStartedAt: s.pipelineStartedAt,
    autoFiredRef,
    setAutoSettleReady: s.setAutoSettleReady,
    setAutoCancelled,
    onPlay,
  });

  // A debrid or addon that never answers would otherwise spin that row forever
  // with no way out.
  useEffect(() => {
    if (!resolving) return;
    const timer = window.setTimeout(() => {
      abortResolve();
      setResolving(null);
      setAutoCancelled(true);
      setError(playError("timeout"));
    }, RESOLVE_TIMEOUT_MS);
    return () => window.clearTimeout(timer);
  }, [resolving, abortResolve]);

  useEffect(() => {
    if (!autoActive) return;
    const timer = window.setTimeout(() => setAutoCancelled(true), AUTO_GIVEUP_MS);
    return () => window.clearTimeout(timer);
  }, [autoActive]);

  // Closing what started by itself ends the automatic pick, so the list shows and not "Connecting".
  const startedRef = useRef(false);
  useEffect(() => {
    if (player) startedRef.current = autoFiredRef.current;
    else if (startedRef.current) setAutoCancelled(true);
  }, [player]);

  useEffect(() => {
    if (!autoPlay || !s.done) return;
    if (autoCancelled) return;
    if (autoCandidates.length === 0) void nothingAutomatic(s.streams);
    // Sources can still turn up after the search looked empty.
    else if (!autoFiredRef.current) setAutoExhausted(false);
  }, [autoPlay, s.done, autoCandidates.length, autoExhausted, autoCancelled]);

  const play = (stream: ScoredStream) => {
    setError(null);
    setAutoCancelled(true);
    if (!onPick) {
      onPlay(stream);
      return;
    }
    const key = streamIdentity(stream);
    setPendingKey(key);
    void Promise.resolve(onPick(stream)).finally(() =>
      setPendingKey((k) => (k === key ? null : k)),
    );
  };

  return {
    play,
    openLocal: openPlayerGated,
    resolvingKey: pendingKey ?? (resolving ? streamIdentity(resolving.stream) : null),
    error,
    clearError: () => setError(null),
    failed: (x) => failedStreams.has(x),
    p2pConfirm: p2pConfirm?.stream ?? null,
    confirmP2p: (remember: boolean) => {
      if (remember) update({ torrentYes: true });
      confirmP2p();
    },
    cancelP2p,
    preselect,
    startPreselect: (src) => {
      setPreselect(null);
      openPlayer(src);
    },
    cancelPreselect: () => setPreselect(null),
    // Scoped to auto only. A manual pick keeps the list on screen with the
    // spinner in its own row rather than blanking to a full-page loader.
    autoBusy: !error && autoActive && (!s.done || autoCandidates.length > 0 || resolving != null),
    autoExhausted,
    nothingPlays: (autoExhausted || autoCancelled) && !resolving && !p2pConfirm && !player,
    autoAttemptIdx,
    autoTriedCount: autoCandidates.length,
    cancelAuto: () => {
      abortResolve();
      setResolving(null);
      setAutoCancelled(true);
    },
    browseManually: browse,
    wish: hostSourceForMedia || isLiveLike ? null : wish,
  };
}
