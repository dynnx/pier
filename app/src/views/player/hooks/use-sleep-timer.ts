import { useCallback, useEffect, useRef, type RefObject } from "react";
import { pauseForGood } from "@/lib/subling/live-hold";
import type { PlayerBridge } from "@/lib/player/bridge";
import { getPlaybackPosition } from "@/lib/player/playback-clock";
import {
  clearSleepMode,
  getSleepMode,
  registerSleepFireHandler,
  setSleepMode,
  useSleepMode,
  useSleepRemainingMs,
  type SleepMode,
} from "@/lib/sleep-timer-store";

export type { SleepMode } from "@/lib/sleep-timer-store";

export type SleepTimerState = {
  mode: SleepMode;
  remainingMs: number | null;
  set: (m: SleepMode) => void;
  cancel: () => void;
  /** This episode is the last one: nothing may start another by itself. */
  stopsHere: boolean;
};

export const SLEEP_PRESETS: Array<{ id: string; label: string; mode: SleepMode }> = [
  { id: "15", label: "15 min", mode: { kind: "minutes", total: 15, firesAt: 0 } },
  { id: "30", label: "30 min", mode: { kind: "minutes", total: 30, firesAt: 0 } },
  { id: "45", label: "45 min", mode: { kind: "minutes", total: 45, firesAt: 0 } },
  { id: "60", label: "1 hour", mode: { kind: "minutes", total: 60, firesAt: 0 } },
  { id: "90", label: "90 min", mode: { kind: "minutes", total: 90, firesAt: 0 } },
  { id: "120", label: "2 hours", mode: { kind: "minutes", total: 120, firesAt: 0 } },
  { id: "180", label: "3 hours", mode: { kind: "minutes", total: 180, firesAt: 0 } },
  { id: "240", label: "4 hours", mode: { kind: "minutes", total: 240, firesAt: 0 } },
  { id: "360", label: "6 hours", mode: { kind: "minutes", total: 360, firesAt: 0 } },
  { id: "ep", label: "End of episode", mode: { kind: "end_episode" } },
  { id: "ep2", label: "End of next episode", mode: { kind: "end_next_episode", remaining: 2 } },
];

/** Those in the player's own menu. */
export const SLEEP_CHOICES = ["15", "30", "45", "60", "90", "ep", "ep2"];

export function useSleepTimer(params: {
  bridgeRef: RefObject<PlayerBridge | null>;
  status: string;
  durationSec: number;
  /** The episode or film. Another source of the same one is no new one. */
  episodeKey: string;
}): SleepTimerState {
  const { bridgeRef, status, durationSec, episodeKey } = params;
  const mode = useSleepMode();
  const remainingMs = useSleepRemainingMs();
  const lastKeyRef = useRef(episodeKey);
  const countedRef = useRef<string | null>(null);
  const stoppedRef = useRef<string | null>(null);
  // "ended" of the episode before stays until the new one begins to load.
  const begunRef = useRef(episodeKey);
  if (status !== "ended") begunRef.current = episodeKey;

  useEffect(() => {
    registerSleepFireHandler(() => {
      pauseForGood();
      bridgeRef.current?.pause("sleep-timer");
    });
    return () => registerSleepFireHandler(null);
  }, [bridgeRef]);

  const set = useCallback((next: SleepMode) => {
    setSleepMode(next);
  }, []);

  const cancel = useCallback(() => {
    clearSleepMode();
  }, []);

  useEffect(() => {
    if (status !== "playing") return;
    countedRef.current = null;
    stoppedRef.current = null;
  }, [status, episodeKey]);

  useEffect(() => {
    if (lastKeyRef.current === episodeKey) return;
    const counted = countedRef.current === lastKeyRef.current;
    lastKeyRef.current = episodeKey;
    const cur = getSleepMode();
    if (cur.kind === "end_episode") clearSleepMode();
    // Skipped credits lead on without an end, and that episode counts too.
    if (cur.kind === "end_next_episode" && !counted)
      setSleepMode({ kind: "end_next_episode", remaining: Math.max(1, cur.remaining - 1) });
  }, [episodeKey]);

  useEffect(() => {
    if (mode.kind !== "end_episode" && mode.kind !== "end_next_episode") return;
    if (status !== "ended") return;
    if (begunRef.current !== episodeKey) return;
    if (durationSec <= 0) return;
    if (getPlaybackPosition() < durationSec - 2) return;
    if (mode.kind === "end_episode") {
      stoppedRef.current = episodeKey;
      bridgeRef.current?.pause("sleep-timer-end-episode");
      clearSleepMode();
      return;
    }
    // Counting down makes a new mode, and this runs again at the same end.
    if (countedRef.current === episodeKey) return;
    countedRef.current = episodeKey;
    if (mode.remaining > 1) {
      setSleepMode({ kind: "end_next_episode", remaining: mode.remaining - 1 });
      return;
    }
    stoppedRef.current = episodeKey;
    bridgeRef.current?.pause("sleep-timer-end-next-episode");
    clearSleepMode();
  }, [status, durationSec, mode, bridgeRef, episodeKey]);

  const lastOne =
    mode.kind === "end_episode" ||
    (mode.kind === "end_next_episode" && mode.remaining <= 1 && countedRef.current !== episodeKey);
  const stopsHere = lastOne || stoppedRef.current === episodeKey;

  return { mode, remainingMs, set, cancel, stopsHere };
}
