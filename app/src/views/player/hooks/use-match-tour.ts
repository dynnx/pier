import { useEffect, useMemo, useRef, useState } from "react";
import { liveChannelSource } from "@/lib/iptv/playback-source";
import { getPlaybackPosition, subscribePlaybackClock } from "@/lib/player/playback-clock";
import { preservePreviewMode } from "@/lib/player/docked-navigation";
import type { SportsGame } from "@/lib/sports/espn-types";
import type { MatchMoment } from "@/lib/sports/match-moments";
import { clipOf, nextStop, replayFrom, tourPlan } from "@/lib/sports/match-rewind";
import type { VideoClock } from "@/lib/sports/match-video";
import type { PlayerSrc } from "@/lib/view";

/** A piece that stands still for this long is not coming: the game itself is what is wanted. */
export const TOUR_PATIENCE_SEC = 25;
/** Nor is one that starts over and over, however much it moves. */
export const TOUR_LONGEST_SEC = 240;
const SLOW_SEC = 3;

export type MatchTour = {
  moment: MatchMoment | null;
  /** Where this one stands on the way to live, from 1. */
  step: number;
  total: number;
  /** The picture does not move. */
  waiting: boolean;
  next: () => void;
  live: () => void;
};

/** Plays the key moments of a running game one after the other and lands live. */
export function useMatchTour(params: {
  src: PlayerSrc;
  game: SportsGame | null;
  moments: MatchMoment[] | undefined;
  clock: VideoClock;
  playing: boolean;
  paused: boolean;
  ended: boolean;
  replacePlayerSrc: (src: PlayerSrc) => void;
}): MatchTour | null {
  const { src, game, moments, clock, playing, paused, ended, replacePlayerSrc } = params;
  const video = src.match;
  const stop = video?.tour;
  const channel = video?.channel;
  const plan = useMemo(() => (stop ? tourPlan(moments ?? []) : []), [stop, moments]);

  const live = () => {
    if (!channel) return;
    replacePlayerSrc(
      preservePreviewMode(src, liveChannelSource(channel, src.subtitle ?? undefined, src.title)),
    );
  };
  const go = (shownSec: number) => {
    if (!channel || !game || !stop) return live();
    const lagMs =
      video.startMs !== null && clock.zeroMs !== null ? video.startMs - clock.zeroMs : 0;
    const words = { title: src.title, subtitle: src.subtitle ?? "" };
    // Asked again here: the feed may have brought new moments while this one was playing.
    const now = tourPlan(moments ?? []);
    let to = nextStop(now, stop, shownSec);
    while (to) {
      const piece = replayFrom(channel, game, to, lagMs, words);
      if (piece) {
        const tour = { id: to.id, atMs: to.atMs! };
        return replacePlayerSrc(
          preservePreviewMode(src, { ...piece, match: { ...piece.match!, tour } }),
        );
      }
      to = nextStop(now, to);
    }
    live();
  };
  const act = useRef({ go, live });
  act.current = { go, live };

  // The end of the piece goes by its own time, so it holds when the feed takes the moment back. The
  // clock can still show a second of the video before this one: the piece has to be seen first.
  const till = stop ? (clipOf(stop, clock)?.to ?? null) : null;
  // What a rough piece surely showed: the picture can be some way behind the feed.
  const shown = clock.exact ? 10 : 45;
  const seen = useRef("");
  const piece = stop ? `${stop.id}|${src.url}` : "";
  useEffect(() => {
    if (till === null || !playing) return;
    return subscribePlaybackClock(() => {
      if (getPlaybackPosition() < till) seen.current = piece;
      else if (seen.current === piece) {
        seen.current = "";
        act.current.go(shown);
      }
    }, true);
  }, [till, playing, piece, shown]);

  // The archive can stop before the piece does.
  useEffect(() => {
    if (!piece || !ended || seen.current !== piece) return;
    seen.current = "";
    act.current.go(shown);
  }, [piece, ended, shown]);

  // The player calls a picture that never came "playing", so only a clock that moves counts.
  const [waiting, setWaiting] = useState(false);
  useEffect(() => {
    if (!piece || paused) return setWaiting(false);
    let last = getPlaybackPosition();
    let still = 0;
    let spent = 0;
    const timer = setInterval(() => {
      const at = getPlaybackPosition();
      still = at === last ? still + 1 : 0;
      last = at;
      spent += 1;
      setWaiting(still >= SLOW_SEC);
      if (still >= TOUR_PATIENCE_SEC || spent >= TOUR_LONGEST_SEC) act.current.live();
    }, 1000);
    return () => clearInterval(timer);
  }, [piece, paused]);

  if (!stop || !channel) return null;
  return {
    moment: moments?.find((one) => one.id === stop.id) ?? null,
    step: Math.max(1, plan.filter((one) => one.atMs! <= stop.atMs).length),
    total: Math.max(1, plan.length),
    waiting,
    next: () => go(0),
    live,
  };
}
