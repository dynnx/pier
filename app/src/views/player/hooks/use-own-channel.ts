import { useCallback, useEffect, useRef, type RefObject } from "react";
import { openTune, slotOf } from "@/lib/own-channels/open";
import { ownChannel } from "@/lib/own-channels/store";
import { endedAtOnce, nextOn, type OwnTune } from "@/lib/own-channels/tune";
import type { PlayerSnapshot } from "@/lib/player/bridge";
import { getPlaybackPosition } from "@/lib/player/playback-clock";
import { isNaturalEnd } from "@/lib/player/playback-end";
import { getSleepAtEnd, setSleepAtEnd } from "@/lib/queue";
import type { Meta } from "@/lib/cinemeta";
import { useView, type PlayEpisode, type PlayerSrc } from "@/lib/view";
import { useGoOn } from "@/views/play-picker/use-passed-over";

/**
 * Keeps a channel the person made running: the next title follows by itself, and one that breaks
 * off for good is passed over.
 */
export function useOwnChannel(params: {
  src: PlayerSrc;
  snap: PlayerSnapshot;
  /** The player gave up on this source. */
  failed: boolean;
  roomGuest: boolean;
  /** The sleep timer ends with this title. */
  stopsHere: boolean;
  startedNearEndRef: RefObject<boolean>;
  /** "Are you still watching?" True when it asks, and then the answer calls `goOn`. */
  gate: (next: PlayEpisode) => boolean;
  closePlayer: () => void | Promise<void>;
}): {
  /** The channel for this title when it is looked for again, at the place it was. */
  sameTitle: (meta: Meta, episode?: PlayEpisode) => OwnTune | undefined;
  goOn: () => void;
} {
  const { src, snap, failed, roomGuest, stopsHere, startedNearEndRef, gate, closePlayer } = params;
  const { exitPlayback, openPicker } = useView();
  const passOver = useGoOn();
  const doneFor = useRef<string | null>(null);
  const played = useRef<string | null>(null);
  const here = useRef(true);
  const latest = useRef({ src, closePlayer });
  latest.current = { src, closePlayer };
  if (src.ownChannel && snap.status === "playing" && getPlaybackPosition() > 1)
    played.current = src.url;

  useEffect(() => {
    here.current = true;
    return () => {
      here.current = false;
    };
  }, []);
  useEffect(() => {
    doneFor.current = null;
  }, [src.url]);

  const goOn = useCallback(() => {
    const { src: from, closePlayer: close } = latest.current;
    const tune = from.ownChannel;
    if (!tune) return;
    const channel = ownChannel(tune.channel);
    const next = nextOn(channel, tune, Date.now());
    if (!channel || !next) {
      void close();
      return;
    }
    void openTune(
      channel,
      next,
      (...args) => {
        exitPlayback();
        openPicker(...args);
      },
      () => here.current && latest.current.src === from,
    );
  }, [exitPlayback, openPicker]);

  useEffect(() => {
    const tune = src.ownChannel;
    if (!tune || roomGuest || doneFor.current === src.url) return;
    if (failed) {
      if (navigator.onLine === false) return;
      doneFor.current = src.url;
      passOver(tune, () => here.current && latest.current.src === src);
      return;
    }
    const tooLate = endedAtOnce(snap.durationSec, (src.startPositionMs ?? 0) / 1000);
    if (!tooLate && !isNaturalEnd(snap, getPlaybackPosition())) return;
    if (!tooLate && stopsHere) return;
    if (!tooLate && getSleepAtEnd()) {
      // The queue's own check closes the player, except for a title joined near its end.
      if (startedNearEndRef.current) {
        doneFor.current = src.url;
        setSleepAtEnd(false);
        void closePlayer();
      }
      return;
    }
    doneFor.current = src.url;
    const channel = ownChannel(tune.channel);
    const next = nextOn(channel, tune, Date.now());
    const slot = channel && next && slotOf(channel, next);
    if (!tooLate && slot && gate({ season: slot.season ?? 0, episode: slot.episode ?? 0 })) return;
    goOn();
  });

  const sameTitle = useCallback((meta: Meta, episode?: PlayEpisode) => {
    const { src: from } = latest.current;
    const same =
      from.ownChannel &&
      from.meta.id === meta.id &&
      from.episode?.season === episode?.season &&
      from.episode?.episode === episode?.episode;
    if (!same) return undefined;
    return played.current === from.url
      ? { ...from.ownChannel!, at: Math.round(getPlaybackPosition() * 1000) }
      : from.ownChannel;
  }, []);

  return { sameTitle, goOn };
}
