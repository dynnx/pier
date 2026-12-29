import { useEffect, useMemo, useRef, useSyncExternalStore } from "react";
import { fillerOf } from "./anime-entry-filler";
import { isAnimeMeta } from "./anime-id";
import type { PlayEpisode } from "./view";

/**
 * "Skip filler episodes": the one rule for every place where Pier picks the next episode itself.
 * The place hands over its own way of picking, which leaves out what `skip` says, and it is asked
 * again for as long as the answer is filler. The marks are those of the episode lists. Mixed and
 * recap episodes stay, and whatever isn't known plays.
 */
export type SkipEpisode = (season: number, episode: number, metaId?: string) => boolean;

export type FillerShow = { id: string; anime?: boolean };

/** How long a pick may wait for the marks. After that the plain next episode is taken. */
export const FILLER_WAIT_MS = 1000;

const keyOf = (id: string, season: number, episode: number) => `${id}|${season}|${episode}`;

const known = new Set<string>();
/** Shows that were waited for in vain and are still being asked about. They aren't waited for again. */
const slow = new Set<string>();
const subs = new Set<() => void>();
let version = 0;

export function subscribeFillerFound(fn: () => void): () => void {
  subs.add(fn);
  return () => {
    subs.delete(fn);
  };
}

export const fillerFoundVersion = () => version;

function foundMore() {
  version += 1;
  for (const fn of subs) fn();
}

/** Another episode order gives the numbers another meaning. */
export function forgetFiller(): void {
  known.clear();
}

export async function isFillerEpisode(show: FillerShow, ep: PlayEpisode): Promise<boolean> {
  if (!show.anime && !isAnimeMeta({ id: show.id }) && !ep.kitsuStreamId) return false;
  const marks = await fillerOf(show.id, [ep]).catch(() => null);
  return marks?.get(0) === "filler";
}

/** The filler of this show found so far. Empty until `findFiller` looked ahead. */
export function knownFiller(showId: string): SkipEpisode {
  return (season, episode, metaId) => known.has(keyOf(metaId ?? showId, season, episode));
}

/**
 * Looks ahead from where `pick` goes on, up to the first episode that isn't filler, so that
 * `pick(knownFiller(id))` gives that one. A pick that stays where it is although it is filler is
 * one the person is in the middle of, or chose.
 */
export async function findFiller(
  show: FillerShow,
  pick: (skip: SkipEpisode) => PlayEpisode | null | undefined,
): Promise<boolean> {
  const skip = knownFiller(show.id);
  let more = false;
  for (;;) {
    const next = pick(skip);
    if (!next || skip(next.season, next.episode)) return more;
    if (!(await isFillerEpisode(show, next))) return more;
    known.add(keyOf(show.id, next.season, next.episode));
    more = true;
  }
}

/** The same, but no longer than `until`. What is found later is told to those who subscribed. */
export async function findFillerSoon(
  show: FillerShow,
  pick: (skip: SkipEpisode) => PlayEpisode | null | undefined,
  until = Date.now() + FILLER_WAIT_MS,
): Promise<void> {
  let late = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const wait = slow.has(show.id) ? 0 : until - Date.now();
  const search = findFiller(show, pick)
    .catch(() => false)
    .then((more) => {
      if (!late) return;
      slow.delete(show.id);
      if (more) foundMore();
    });
  const limit = new Promise<void>((done) => {
    timer = setTimeout(
      () => {
        late = true;
        slow.add(show.id);
        done();
      },
      Math.max(0, wait),
    );
  });
  await Promise.race([search, limit]);
  clearTimeout(timer);
}

/**
 * For a pick that is worked out while drawing: the plain one at first, past the filler as soon as
 * the marks are there. `pick` has to stay the same for as long as what it reads does.
 */
export function usePastFiller<T>(
  on: boolean,
  show: FillerShow,
  pick: (skip?: SkipEpisode) => T,
  episodeOf: (picked: T) => PlayEpisode | null | undefined,
): T {
  const found = useSyncExternalStore(subscribeFillerFound, fillerFoundVersion, fillerFoundVersion);
  const picked = useMemo(
    () => (on ? pick(knownFiller(show.id)) : pick()),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [on, show.id, pick, on && found],
  );
  const at = episodeOf(picked);
  const latest = useRef({ pick, episodeOf });
  latest.current = { pick, episodeOf };
  const key = on && at ? keyOf(show.id, at.season, at.episode) : null;
  const { id, anime } = show;
  useEffect(() => {
    if (!key) return;
    void findFiller({ id, anime }, (skip) =>
      latest.current.episodeOf(latest.current.pick(skip)),
    ).then((more) => {
      if (more) foundMore();
    });
  }, [key, id, anime, at?.airDate]);
  return picked;
}
