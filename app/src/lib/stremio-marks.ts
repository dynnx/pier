import type { Meta } from "@/lib/cinemeta";
import type { LibraryItem } from "@/lib/stremio";
import {
  canonicalVideoOrder,
  decodeWatchedEpisodes,
  encodeWatchedEpisodes,
} from "@/lib/stremio-watched";

type Video = NonNullable<Meta["videos"]>[number];

/**
 * Episode marks of this device that still have to reach the Stremio account. The account keeps
 * all marks of a title in one field that every device writes, so these are always applied to
 * what the account holds at that moment, never put in its place.
 */
export type WaitingMarks = {
  watched: string[];
  /** Taken off by the person here. No clock is asked: devices' clocks differ. */
  unwatched: string[];
  videos: Video[];
};

export function itemTime(item: { _mtime?: unknown } | null | undefined): number {
  const raw = item?._mtime;
  if (typeof raw === "number") return Number.isFinite(raw) ? raw : 0;
  return Date.parse(String(raw ?? "")) || 0;
}

export function marksOf(item: LibraryItem | null | undefined): string | null {
  const field = item?.state?.watched;
  return typeof field === "string" && field.length > 0 ? field : null;
}

/**
 * Only what the account's field is counted by; the rest of a video is large. The dates only settle
 * the order of two videos for one episode, so in that order they can go too.
 */
export function videosForMarks(videos: Video[] | undefined): Video[] {
  return canonicalVideoOrder(videos ?? []).map(({ id, season, episode }) => ({
    id,
    season,
    episode,
  })) as Video[];
}

/** Marks that were waiting, with newer ones on top: the last choice for an episode counts. */
export function addMarks(
  waiting: WaitingMarks | undefined,
  newer: WaitingMarks | undefined,
): WaitingMarks | undefined {
  if (!waiting || !newer) return newer ?? waiting;
  const left = marksLeft(waiting, newer);
  return {
    videos: newer.videos,
    watched: [...(left?.watched ?? []), ...newer.watched],
    unwatched: [...(left?.unwatched ?? []), ...newer.unwatched],
  };
}

/** What still waits after `sent` reached the account. */
export function marksLeft(
  waiting: WaitingMarks | undefined,
  sent: WaitingMarks | undefined,
): WaitingMarks | undefined {
  if (!waiting || !sent) return waiting;
  const done = new Set([...sent.watched, ...sent.unwatched]);
  const watched = waiting.watched.filter((key) => !done.has(key));
  const unwatched = waiting.unwatched.filter((key) => !done.has(key));
  if (watched.length === 0 && unwatched.length === 0) return undefined;
  return { ...waiting, watched, unwatched };
}

/** The account's field with the waiting marks applied. Throws when the field can't be read. */
export async function joinMarks(remote: LibraryItem | null, marks: WaitingMarks): Promise<string> {
  const joined = await decodeWatchedEpisodes(marksOf(remote), marks.videos, true);
  for (const key of marks.watched) joined.add(key);
  for (const key of marks.unwatched) joined.delete(key);
  const next = await encodeWatchedEpisodes(joined, marks.videos);
  if (next == null) throw new Error("Episode watched state could not be encoded.");
  return next;
}
