import { invoke } from "@tauri-apps/api/core";
import { harborServer } from "@/lib/server/info";

/** Whether anything here can tell it. The first answer takes a moment. */
export const canTellRunningTime = (): boolean =>
  !!harborServer() || "__TAURI_INTERNALS__" in window;

/**
 * A time that nobody at this device can set: how long it has been on, sleep included, or the clock
 * of Pier Server. Only differences mean anything. A page's own running time may stand still in sleep.
 */
async function ask(): Promise<number | null> {
  if (harborServer()) {
    const { headers } = await fetch("/", { method: "HEAD", cache: "no-store" });
    return Date.parse(headers.get("date") ?? "") || null;
  }
  if (!canTellRunningTime()) return null;
  return (await invoke<number>("time_since_start")) * 1000;
}

let heard: { time: number; run: number } | null = null;

/** Asks for the time again. Often enough, it is right soon after a sleep. */
export async function lookAtRunningTime(): Promise<void> {
  try {
    const time = await ask();
    if (time !== null) heard = { time, run: performance.now() };
  } catch {
    /* What was heard before goes on. */
  }
}

/** Milliseconds, never ahead of the true time, or null where nothing can tell. */
export const runningTime = (): number | null =>
  heard && heard.time + performance.now() - heard.run;
