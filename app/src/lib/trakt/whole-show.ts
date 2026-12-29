import { activeProfileId } from "@/lib/active-profile-id";
import { manualWatchedState } from "@/lib/manual-watched";
import { episodeSeasons, readTraktWatched } from "@/lib/media-provider-actions";
import { resolveForMeta, resolvedToTraktTarget } from "@/lib/tracker-resolve";
import { TraktApiError, traktRequest } from "./client";
import { pushWatched } from "./history";
import { getSession } from "./session";
import type { TraktIds } from "./types";

/**
 * A whole show marked as watched goes to Trakt in one request, with only the episodes Trakt
 * lacks: a second play for the others would count them twice. What could not be sent waits here
 * for the next start or the network.
 */
const KEY = "harbor.trakt.pendingshows.v1";
const TTL_MS = 30 * 24 * 60 * 60 * 1000;
const RETRY_MS = 5 * 60_000;
const MAX_SHOWS = 50;
/** An episode Trakt counts in another way can stay unfound; it isn't asked for again and again. */
const MAX_TRIES = 5;

type Episode = { season: number; episode: number };
type WaitingShow = {
  metaId: string;
  account: string;
  ids: TraktIds;
  episodes: Episode[];
  at: number;
  tries: number;
};
type Ids = { imdb?: string; tmdb?: number };

const storageKey = (): string => `${KEY}.${activeProfileId()}`;

function account(): string | null {
  const session = getSession();
  return session ? (session.username ?? `since:${session.createdAt}`) : null;
}

function load(): WaitingShow[] {
  try {
    const held: unknown = JSON.parse(localStorage.getItem(storageKey()) ?? "[]");
    return Array.isArray(held) ? held.filter((w) => w?.metaId && Array.isArray(w.episodes)) : [];
  } catch {
    return [];
  }
}

function save(list: WaitingShow[]): void {
  try {
    localStorage.setItem(storageKey(), JSON.stringify(list.slice(0, MAX_SHOWS)));
  } catch {
    // Storage is full: what is being sent now still goes.
  }
}

const isSame = (a: WaitingShow, b: WaitingShow): boolean =>
  a.metaId === b.metaId && a.account === b.account;

/** Replaces this one with what is left of it, unless the show was marked again meanwhile. */
function settle(done: WaitingShow, left: WaitingShow | null): void {
  save(load().flatMap((w) => (isSame(w, done) && w.at === done.at ? (left ? [left] : []) : [w])));
}

const keyOf = (e: Episode): string => `${e.season}:${e.episode}`;

async function send(show: WaitingShow, assertCurrent: () => void): Promise<void> {
  const read = (ids: TraktIds) => readTraktWatched(ids as Ids, false, assertCurrent);
  const lacking = async () => {
    const { episodes: has } = await read(show.ids);
    return show.episodes.filter(
      (e) => !has.has(keyOf(e)) && manualWatchedState(show.metaId, e.season, e.episode) !== false,
    );
  };
  const wanted = await lacking();
  if (wanted.length === 0) return;
  const watched_at = new Date(show.at).toISOString();
  const seasons = episodeSeasons(wanted).map((season) => ({
    ...season,
    episodes: season.episodes.map((episode) => ({ ...episode, watched_at })),
  }));
  const reply = await traktRequest<{ added?: { episodes?: number } }>("/sync/history", {
    method: "POST",
    body: { shows: [{ ids: show.ids, seasons }] },
    assertCurrent,
  });
  assertCurrent();
  if ((reply?.added?.episodes ?? 0) >= wanted.length) return;

  // Trakt has some of them under another season or another show.
  const seen = new Map<string, Set<string>>();
  for (const episode of await lacking()) {
    const found = await resolveForMeta(show.metaId, episode.season, episode.episode);
    assertCurrent();
    if (!found.ok) continue;
    const target = resolvedToTraktTarget(found.episode);
    const id = JSON.stringify(target.show.ids);
    const has = seen.get(id) ?? (await read(target.show.ids)).episodes;
    seen.set(id, has);
    const key = `${target.season}:${target.number}`;
    if (has.has(key)) continue;
    if (!(await pushWatched(target))) throw new Error("Trakt did not take an episode.");
    has.add(key);
  }
}

async function flush(): Promise<void> {
  const profile = activeProfileId();
  const owner = account();
  if (!owner) return;
  const isCurrent = () => activeProfileId() === profile && account() === owner;
  const assertCurrent = () => {
    if (!isCurrent()) throw new Error("The Trakt account or the profile changed.");
  };
  save(load().filter((w) => Date.now() - w.at < TTL_MS));
  for (const show of load()) {
    if (show.account !== owner) continue;
    try {
      await send(show, assertCurrent);
      if (!isCurrent()) return;
      settle(show, null);
    } catch (error) {
      if (!isCurrent()) return;
      // Only an answer counts as a try: without network nothing was tried.
      const refused = error instanceof TraktApiError && error.status < 500 && error.status !== 429;
      const answered = refused || (error instanceof Error && error.message.startsWith("Trakt did"));
      if (!answered) return;
      const tries = (show.tries ?? 0) + 1;
      settle(show, tries < MAX_TRIES ? { ...show, tries } : null);
    }
  }
}

let running: Promise<void> | null = null;
let again = false;

/** Sends what waits. Asked again meanwhile, it goes round once more. */
export function flushWaitingShows(): Promise<void> {
  if (running) {
    again = true;
    return running;
  }
  running = (async () => {
    do {
      again = false;
      await flush();
    } while (again);
  })().finally(() => {
    running = null;
  });
  return running;
}

export function markShowWatchedOnTrakt(
  metaId: string,
  ids: TraktIds,
  episodes: Episode[],
): Promise<void> {
  const owner = account();
  if (!owner || episodes.length === 0) return Promise.resolve();
  const show = { metaId, account: owner, ids, episodes, at: Date.now(), tries: 0 };
  save([show, ...load().filter((w) => !isSame(w, show))]);
  return flushWaitingShows();
}

export function armWaitingShows(): () => void {
  const retry = () => {
    if (navigator.onLine !== false && load().length > 0) void flushWaitingShows();
  };
  window.addEventListener("online", retry);
  const interval = window.setInterval(retry, RETRY_MS);
  return () => {
    window.removeEventListener("online", retry);
    window.clearInterval(interval);
  };
}
