// The page's side of android-tv/java/HarborTools.kt. Absent in a browser and on desktop.

import { useSyncExternalStore } from "react";

export type Volume = { path: string; removable: boolean; name: string };
export type SavedFile = { id: string; name: string };
/** The backups in this device's Downloads folder. `can` is false where Pier may not save there. */
export type SavedFiles = { can: boolean; list: SavedFile[] };

type Told =
  | { t: "volumes"; list: Volume[] }
  | { t: "pip"; can: boolean }
  | { t: "files"; can: boolean; list: SavedFile[] }
  | { t: "file-saved"; ok: boolean; n: number }
  | { t: "file-read"; text: string; n: number }
  | { t: "pip-now"; on: boolean }
  | { t: "pip-failed" };

type Port = {
  postMessage: (message: string) => void;
  onmessage: ((event: { data: string }) => void) | null;
};

const listeners = new Set<() => void>();
let volumes: Volume[] = [];
let canShrink = false;
let files: SavedFiles = { can: false, list: [] };
/** Files on a USB stick can be slow, but not this slow. */
const ANSWER_MS = 30_000;
/** One thing often starts right after another ended, so Pier is not let go at once. */
const LET_GO_MS = 2_000;
const asked = new Map<number, (answer: Told | null) => void>();
let count = 0;
let lettingGo: ReturnType<typeof setTimeout> | undefined;
let native: Port | null = null;

function start(): Port | null {
  if (native || typeof window === "undefined") return native;
  native = (window as Window & { HarborTools?: Port }).HarborTools ?? null;
  if (!native) return null;
  native.onmessage = (event) => {
    let m: Told;
    try {
      m = JSON.parse(event.data) as Told;
    } catch {
      return;
    }
    if (m.t === "volumes") volumes = m.list;
    else if (m.t === "pip") canShrink = m.can;
    else if (m.t === "files") files = { can: m.can, list: m.list };
    else if (m.t === "file-saved" || m.t === "file-read") {
      asked.get(m.n)?.(m);
      return;
    }
    for (const changed of listeners) changed();
  };
  tell({ c: "volumes" });
  tell({ c: "pip" });
  return native;
}

function tell(message: Record<string, unknown>): void {
  start()?.postMessage(JSON.stringify(message));
}

/** Asks for one thing and waits for its own answer; null when none comes. */
function ask(message: Record<string, unknown>): Promise<Told | null> {
  if (!start()) return Promise.resolve(null);
  count += 1;
  const n = count;
  return new Promise((done) => {
    const answered = (answer: Told | null) => {
      clearTimeout(timer);
      asked.delete(n);
      done(answer);
    };
    const timer = setTimeout(answered, ANSWER_MS, null);
    asked.set(n, answered);
    tell({ ...message, n });
  });
}

export function onToolsChange(changed: () => void): () => void {
  start();
  listeners.add(changed);
  return () => listeners.delete(changed);
}

export function storageVolumes(): Volume[] {
  start();
  return volumes;
}

/** Where videos can be saved: the device itself first, then any USB stick. */
export function useStorageVolumes(): Volume[] {
  return useSyncExternalStore(onToolsChange, storageVolumes, storageVolumes);
}

const savedFiles = () => files;

/** The backups in Downloads. Call `refreshSavedFiles` when a page that shows them opens. */
export function useSavedFiles(): SavedFiles {
  return useSyncExternalStore(onToolsChange, savedFiles, savedFiles);
}

export function refreshSavedFiles(): void {
  tell({ c: "files" });
}

export async function saveToDownloads(name: string, text: string): Promise<boolean> {
  const answer = await ask({ c: "file-save", name, text });
  return answer?.t === "file-saved" && answer.ok;
}

/** The text of a backup, empty when it is gone. */
export async function readSavedFile(id: string): Promise<string> {
  const answer = await ask({ c: "file-read", id });
  return answer?.t === "file-read" ? answer.text : "";
}

export function canPictureInPicture(): boolean {
  start();
  return canShrink;
}

/** Whether this TV can keep a video in a small picture over other apps. */
export function usePictureInPicture(): boolean {
  return useSyncExternalStore(onToolsChange, canPictureInPicture, () => false);
}

export function enterPictureInPicture(): void {
  tell({ c: "pip-enter" });
}

/** Whether pressing Home during a video shrinks it. */
export function shrinkOnHome(on: boolean): void {
  tell({ c: "pip-home", on });
}

/** Keeps Pier running while `text` goes on; null when there is nothing left to do. */
export function keepRunning(text: string | null): void {
  clearTimeout(lettingGo);
  if (text === null) lettingGo = setTimeout(tell, LET_GO_MS, { c: "letgo" });
  else tell({ c: "keep", text });
}
