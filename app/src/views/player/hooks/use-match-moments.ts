import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { getPlaybackPosition, subscribePlaybackClock } from "@/lib/player/playback-clock";
import type { Chapter } from "@/lib/player/bridge";
import { useSettings } from "@/lib/settings";
import { getSportsConsentSnapshot, subscribeSportsConsent } from "@/lib/sports/consent";
import { useSportsEnabled } from "@/lib/sports/enabled";
import type { SportsGame } from "@/lib/sports/espn-types";
import { findMatch } from "@/lib/sports/find-match";
import { coverAgain, uncovered, useScoreCover } from "@/lib/sports/hide-scores";
import { gameKey } from "@/lib/sports/hub-cache";
import { coverMoments, isStart, type MatchMoment } from "@/lib/sports/match-moments";
import { replayFrom } from "@/lib/sports/match-rewind";
import {
  forgetVideoSync,
  isNearStart,
  LEAD_SEC,
  secondOf,
  setVideoSync,
  startToSet,
  useVideoClock,
  videoKey,
  videoMarks,
  type VideoClock,
} from "@/lib/sports/match-video";
import type { PlayerSrc } from "@/lib/view";
import { useMatchTour, type MatchTour } from "./use-match-tour";
import { useMomentName, useMomentNote } from "@/views/sports/moment-names";
import { useMatchDetail } from "@/views/sports/use-match-detail";

const NOBODY = { id: "", name: "", abbr: "", logo: "", score: "", winner: false };
const NO_GAME: SportsGame = {
  id: "",
  league: "",
  state: "pre",
  detail: "",
  startMs: 0,
  home: NOBODY,
  away: NOBODY,
};

/** The match this video holds: known from where it was opened, or found by its title and time. */
function useMatchGame(src: PlayerSrc, wanted: boolean): SportsGame | null {
  const video = src.match;
  const known = video?.game ? uncovered(video.game) : null;
  const title = video?.title ?? "";
  const startMs = video?.startMs ?? null;
  const endMs = video?.endMs ?? null;
  const id = `${title}@${startMs}`;
  const [found, setFound] = useState<{ id: string; game: SportsGame } | null>(null);
  useEffect(() => {
    if (!wanted || known || !title || startMs === null || endMs === null) return;
    let active = true;
    findMatch({ title, startMs, endMs })
      .then((game) => {
        if (active && game) setFound({ id, game });
      })
      // No internet: the video plays as it always did.
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [wanted, !known, title, startMs, endMs, id]);
  if (!wanted) return null;
  return known ?? (found?.id === id ? found.game : null);
}

export type MatchMomentsControl = {
  game: SportsGame;
  moments: MatchMoment[];
  clock: VideoClock;
  durationSec: number;
  covered: boolean;
  setCovered: (covered: boolean) => void;
  /** Whether a moment can be gone to in this video. */
  reachable: (moment: MatchMoment) => boolean;
  jump: (moment: MatchMoment) => void;
  /** The start that is set by a press at this place of the video. */
  nextStart: () => MatchMoment | null;
  /** False when the picture is nowhere near it: then it has to be found first. */
  startIsNear: () => boolean;
  setStart: () => void;
  forgetStart: () => void;
  tour: MatchTour | null;
};

export function useMatchMoments(params: {
  src: PlayerSrc;
  durationSec: number;
  playing: boolean;
  paused: boolean;
  ended: boolean;
  /** False while the player still holds the video before this one. */
  opened: boolean;
  isLive: boolean;
  seekTo: (sec: number) => void;
  replacePlayerSrc: (src: PlayerSrc) => void;
}): { control: MatchMomentsControl | null; chapters: Chapter[] } {
  const { src, durationSec, playing, paused, ended, opened, isLive, seekTo, replacePlayerSrc } =
    params;
  const video = src.match;
  const enabled = useSportsEnabled();
  const consent = useSyncExternalStore(subscribeSportsConsent, getSportsConsentSnapshot);
  const wanted = !!video && enabled && consent.status === "accepted";
  const game = useMatchGame(src, wanted);
  const { detail } = useMatchDetail(game ?? NO_GAME, !!game);
  const { settings, update } = useSettings();
  const cover = useScoreCover(game ? gameKey(game) : "");
  const key = video && game ? videoKey(video, game) : "";
  const startMs = video?.startMs ?? null;
  const clock = useVideoClock(key, startMs);
  const name = useMomentName();
  const note = useMomentNote();

  const all = detail?.moments;
  const moments = useMemo(() => {
    const timed = (all ?? []).filter((one) => one.atMs !== null);
    return cover.covered ? coverMoments(timed) : timed;
  }, [all, cover.covered]);

  const marks = useMemo(
    () => videoMarks(moments, clock, durationSec),
    [moments, clock.zeroMs, clock.exact, durationSec],
  );
  const chapters = useMemo(
    () =>
      isLive
        ? []
        : marks.map(({ moment, startSec }) => ({
            title: [moment.time, name(moment), note(moment, "kind")].filter(Boolean).join(" · "),
            startSec,
            asked: true as const,
          })),
    [isLive, marks, name, note],
  );

  // A channel that only opens on the minute is a little early, so it moves on once it plays.
  const seekSec = video?.seekSec;
  const startedRef = useRef("");
  if (opened && playing) startedRef.current = src.url;
  const started = startedRef.current === src.url;
  const seek = useRef(seekTo);
  seek.current = seekTo;
  useEffect(() => {
    if (!started || !seekSec) return;
    let done = false;
    const stop = subscribePlaybackClock(() => {
      if (done || getPlaybackPosition() >= seekSec - 2) return;
      done = true;
      seek.current(seekSec);
    }, true);
    // After that, a place before it is one the person went to.
    const timer = setTimeout(() => (done = true), 4000);
    return () => {
      stop();
      clearTimeout(timer);
    };
  }, [started, src.url, seekSec]);

  const place = useCallback(
    (moment: MatchMoment) => {
      const at = secondOf(moment, clock);
      return at === null ? null : at - (isStart(moment) ? 0 : LEAD_SEC);
    },
    [clock.zeroMs, clock.exact],
  );
  // A channel that is no playlist of pieces cannot be trusted to seek; it is opened again instead.
  const seekable = !video?.channel || /\.m3u8(\?|$)/i.test(src.url);
  const inside = useCallback(
    (moment: MatchMoment) => {
      if (!seekable) return false;
      const at = secondOf(moment, clock);
      // The first seconds of a video that began with the kick-off are still it.
      return at !== null && at >= -5 && durationSec > 0 && at < durationSec;
    },
    [seekable, clock.zeroMs, clock.exact, durationSec],
  );
  const elsewhere = useCallback(
    (moment: MatchMoment) => {
      if (!video?.channel || !game || startMs === null || clock.zeroMs === null) return null;
      return replayFrom(video.channel, game, moment, startMs - clock.zeroMs, {
        title: src.title,
        subtitle: src.subtitle ?? "",
      });
    },
    [video?.channel, game, startMs, clock.zeroMs, src.title, src.subtitle],
  );

  const tour = useMatchTour({
    src,
    game,
    moments: all,
    clock,
    playing,
    paused,
    ended,
    replacePlayerSrc,
  });

  if (!game || !video || moments.length === 0) return { control: null, chapters: NO_CHAPTERS };
  const control: MatchMomentsControl = {
    game,
    moments,
    clock,
    durationSec,
    covered: cover.covered,
    setCovered: (covered) => {
      if (!covered) return cover.reveal();
      coverAgain(gameKey(game));
      if (!settings.sportsHideScores) update({ sportsHideScores: true });
    },
    reachable: (moment) => inside(moment) || elsewhere(moment) !== null,
    tour,
    // A place the person picks ends the way to live: they want to watch from there.
    jump: (moment) => {
      if (inside(moment)) {
        if (tour) replacePlayerSrc({ ...src, match: { ...video, tour: undefined } });
        return seekTo(Math.max(0, place(moment)!));
      }
      const next = elsewhere(moment);
      if (next) replacePlayerSrc({ ...next, sportsDocked: src.sportsDocked });
    },
    nextStart: () => startToSet(moments, clock, getPlaybackPosition()),
    startIsNear: () => {
      const position = getPlaybackPosition();
      const start = startToSet(moments, clock, position);
      return !!start && isNearStart(start, clock, position);
    },
    setStart: () => {
      const position = getPlaybackPosition();
      const start = startToSet(moments, clock, position);
      if (start && isNearStart(start, clock, position))
        setVideoSync(key, startMs, start.atMs!, position);
    },
    forgetStart: () => forgetVideoSync(key),
  };
  return { control, chapters };
}

const NO_CHAPTERS: Chapter[] = [];
