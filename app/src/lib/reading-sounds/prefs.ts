import { useSyncExternalStore } from "react";
import { READING_SOUNDS, type ReadingSound } from "./make";

export type ReadingSoundPrefs = {
  sound: ReadingSound | null;
  /** 0 to 100, apart from the volume of everything else. */
  volume: number;
};

const KEY = "harbor.reading.sounds.v1";
const USUAL: ReadingSoundPrefs = { sound: null, volume: 45 };

function read(): ReadingSoundPrefs {
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) || "{}") as Partial<ReadingSoundPrefs> | null;
    const volume = Number(raw?.volume ?? USUAL.volume);
    return {
      sound: READING_SOUNDS.find((kind) => kind === raw?.sound) ?? null,
      volume: Number.isFinite(volume) ? Math.min(100, Math.max(0, volume)) : USUAL.volume,
    };
  } catch {
    return USUAL;
  }
}

let prefs: ReadingSoundPrefs | null = null;
const listeners = new Set<() => void>();

export function getReadingSoundPrefs(): ReadingSoundPrefs {
  prefs ??= read();
  return prefs;
}

export function setReadingSoundPrefs(patch: Partial<ReadingSoundPrefs>): void {
  prefs = { ...getReadingSoundPrefs(), ...patch };
  try {
    localStorage.setItem(KEY, JSON.stringify(prefs));
  } catch {
    /* kept for this session */
  }
  for (const fn of listeners) fn();
}

function subscribe(fn: () => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

export const useReadingSoundPrefs = (): ReadingSoundPrefs =>
  useSyncExternalStore(subscribe, getReadingSoundPrefs, getReadingSoundPrefs);
