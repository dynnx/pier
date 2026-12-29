import { durableSetItem } from "@/lib/durable-store";
import {
  episodeMarksToSync,
  placeSyncedEpisodeMarks,
  type EpisodeMarks,
} from "@/lib/manual-watched";
import { movieMarksToSync, placeSyncedMovieMarks, type MovieMarks } from "@/lib/movie-watched";
import { forSync, sharedHere, ticksProfile } from "@/lib/ticks-of";
import { isWatchedFlagged, setWatchedFlag } from "@/lib/watched-flag";
import { clearLost } from "@/lib/storage-recovery";
import type { SyncItems } from "./sync";
import {
  placeOf,
  readSeenKey,
  stampTicks,
  ticksOf,
  watchedRound,
  type Ticks,
  type TicksByKey,
} from "./watched-lines";

/** The watched ticks of the open profile, joined with its file on GitHub. */
export type WatchedShelf = {
  /** What the file is missing, or null when the ticks here can't be read now. */
  round: (items: Record<string, unknown>, now: number) => SyncItems | null;
};

/** When the last round was, and what this device had after it. */
export const KNOWN_KEY = "harbor.seen.known.v1.";
/** The stores as they were before the first round, for when that went wrong. */
export const BEFORE_KEY = "harbor.seen.before.v1.";
const EPISODE_STORES = ["harbor.manualwatched.v1.", "harbor.manualunwatched.v1."];
const FILM_STORES = ["harbor.moviewatched.v1."];
const STORES = [...EPISODE_STORES, ...FILM_STORES];

const ANIME = /^(?:kitsu|mal|anilist|anidb):\d+$/;
const plainId = (id: string): string => id.replace(/^(series|movie|tmdb):/, "").trim();

type Mark = {
  on: boolean;
  /** Only a service said it was watched. */
  remote: boolean;
  /** That was an account somebody else here uses too: shown, and not told as this person's own. */
  shared: boolean;
  /** When the person did it, in milliseconds. */
  at: number | undefined;
  /** Every name it is kept under here. */
  names: string[];
};
type Here = {
  marks: Map<string, Mark>;
  /** The season an anime title is kept under here. */
  seasons: Map<string, string>;
  /** Anime kept under several seasons: which episode is which can't be told. */
  unclear: Set<string>;
};

type Known = { at: number; ticks: TicksByKey };

function readKnown(profile: string): Known | null {
  try {
    const raw = JSON.parse(localStorage.getItem(KNOWN_KEY + profile) ?? "null") as unknown;
    const { at, ticks } = (raw ?? {}) as Record<string, unknown>;
    if (typeof at !== "number" || !ticks || typeof ticks !== "object") return null;
    return {
      at,
      ticks: Object.fromEntries(
        Object.entries(ticks)
          .filter(([key]) => readSeenKey(key))
          .map(([key, e]) => [key, ticksOf({ e })]),
      ),
    };
  } catch {
    return null;
  }
}

function saveKnown(profile: string, known: Known): void {
  try {
    durableSetItem(KNOWN_KEY + profile, JSON.stringify(known));
  } catch {
    // The next round then has older times to go by.
  }
}

/** False when no copy could be made; then nothing is touched. */
function keepCopy(profile: string): boolean {
  try {
    if (localStorage.getItem(BEFORE_KEY + profile) !== null) return true;
    const copy = Object.fromEntries(
      STORES.map((store) => [store, localStorage.getItem(store + profile)]),
    );
    localStorage.setItem(BEFORE_KEY + profile, JSON.stringify(copy));
    return true;
  } catch {
    return false;
  }
}

/** The one season an anime title counts in here, or null when that can't be told. */
function animeSeasons(names: Iterable<string>): Map<string, string | null> {
  const held = new Map<string, Set<string>>();
  for (const name of names) {
    const [id, season] = name.split("|");
    const title = plainId(id);
    if (ANIME.test(title)) held.set(title, (held.get(title) ?? new Set()).add(season));
  }
  return new Map(
    [...held].map(([title, seasons]) => [
      title,
      seasons.has("1") ? "1" : seasons.size === 1 ? [...seasons][0] : null,
    ]),
  );
}

const NONE: MovieMarks & EpisodeMarks = {
  absent: false,
  watched: new Set(),
  unwatched: new Set(),
  remote: new Set(),
  at: () => undefined,
};

function readHere(
  films: MovieMarks,
  episodes: EpisodeMarks,
  fromShared: ReadonlySet<string>,
): Here {
  const marks = new Map<string, Mark>();
  const add = (video: string, on: boolean, name: string, from: MovieMarks): void => {
    if (!placeOf(video)) return;
    const remote = on && from.remote.has(name);
    const shared = remote && fromShared.has(name);
    const at = from.at(name);
    const held = marks.get(video);
    // Watched under one of its names is watched, as everywhere in the app.
    if (!held || (on && !held.on)) {
      marks.set(video, { on, remote, shared, at, names: [...(held?.names ?? []), name] });
      return;
    }
    held.names.push(name);
    if (held.on !== on) return;
    held.remote &&= remote;
    held.shared &&= shared;
    if (at !== undefined) held.at = Math.max(held.at ?? 0, at);
  };
  for (const id of films.watched) add(id, true, id, films);
  for (const id of films.unwatched) add(id, false, id, films);

  const seasons = animeSeasons([...episodes.watched, ...episodes.unwatched]);
  const each = (names: Iterable<string>, on: boolean): void => {
    for (const name of names) {
      const [id, season, episode] = name.split("|");
      const title = plainId(id);
      if (!ANIME.test(title)) add(`${title}:${season}:${episode}`, on, name, episodes);
      else if (seasons.get(title) === season) add(`${title}:${episode}`, on, name, episodes);
    }
  };
  each(episodes.watched, true);
  each(episodes.unwatched, false);

  return {
    marks,
    seasons: new Map([...seasons].flatMap(([title, s]) => (s === null ? [] : [[title, s]]))),
    unclear: new Set([...seasons].flatMap(([title, s]) => (s === null ? [title] : []))),
  };
}

/** What is known with the changes made here since. */
function stamp(known: Known | null, here: Here, now: number): TicksByKey {
  const first = known === null;
  let out = known?.ticks ?? {};
  const isAgain = (held: number, at: number): boolean =>
    known !== null && at > known.at && Math.floor(at / 1000) > Math.abs(held);
  const isNews = (video: string, mark: Mark): boolean => {
    const place = placeOf(video)!;
    const held = out[place.key]?.[place.episode];
    if (held === undefined) return !mark.shared;
    // Unticked and ticked again since: the last time counts, or an untick in between would win.
    if (held > 0 === mark.on) return isAgain(held, mark.at ?? 0);
    // A service that has not heard of an untick is not the person ticking it again.
    return !(mark.on && mark.remote);
  };
  const byTime = new Map<number, { on: string[]; off: string[]; old: boolean }>();
  for (const [video, mark] of here.marks) {
    if (!isNews(video, mark)) continue;
    const old = first || (mark.on && mark.remote);
    const at = old ? 0 : Math.min(mark.at ?? now, now);
    const group = byTime.get(at) ?? { on: [], off: [], old };
    (mark.on ? group.on : group.off).push(video);
    byTime.set(at, group);
  }
  for (const [at, { on, off, old }] of byTime) out = stampTicks(out, on, off, at, old, true);
  return out;
}

const videoOf = (key: string, episode: string): string => {
  const { title, season } = readSeenKey(key)!;
  if (season === null) return title;
  return ANIME.test(title) ? `${title}:${episode}` : `${title}:${season}:${episode}`;
};

/** Puts here what other devices ticked and unticked. `was` is what this one showed. */
function place(
  joined: TicksByKey,
  was: (key: string, episode: string) => boolean | undefined,
  here: Here,
): void {
  const lists = () => ({ on: new Map<string, number>(), off: new Map<string, number>() });
  const films = lists();
  const episodes = lists();
  const unticked = new Set<string>();
  for (const [key, ticks] of Object.entries(joined)) {
    const { title, season } = readSeenKey(key)!;
    if (season !== null && here.unclear.has(title)) continue;
    const kept = ANIME.test(title) ? (here.seasons.get(title) ?? "1") : season;
    for (const [episode, at] of Object.entries(ticks)) {
      const on = at > 0;
      if (was(key, episode) === on) continue;
      const names = new Set(here.marks.get(videoOf(key, episode))?.names);
      names.add(season === null ? title : `${title}|${kept}|${episode}`);
      const list = (season === null ? films : episodes)[on ? "on" : "off"];
      for (const name of names) list.set(name, Math.abs(at) * 1000);
      if (!on) unticked.add(title);
    }
  }
  placeSyncedMovieMarks(films.on, films.off);
  placeSyncedEpisodeMarks(episodes.on, episodes.off);
  for (const title of unticked) if (isWatchedFlagged(title)) setWatchedFlag(title, false);
}

export const watchedShelf: WatchedShelf = {
  round: (items, now) => forSync(() => roundOf(ticksProfile(), items, now)),
};

function roundOf(profile: string, items: Record<string, unknown>, now: number): SyncItems | null {
  const films = movieMarksToSync();
  const episodes = episodeMarksToSync();
  if (!profile || (!films && !episodes) || !keepCopy(profile)) return null;
  // One of them can be damaged: the other goes on, and what is known of that one stays known.
  const takesPart = ([key]: [string, unknown]): boolean => {
    const seen = readSeenKey(key);
    return !!seen && !!(seen.season === null ? films : episodes);
  };
  const all = readKnown(profile);
  const known = all && {
    at: all.at,
    ticks: Object.fromEntries(Object.entries(all.ticks).filter(takesPart)),
  };
  items = Object.fromEntries(Object.entries(items).filter(takesPart));
  const here = readHere(films ?? NONE, episodes ?? NONE, sharedHere());
  const mine = stamp(known, here, now);
  let sum = watchedRound(items, mine);
  if (sum.stopped) {
    console.warn("[sync] far more watched titles would be unticked than a person does: kept");
    sum = watchedRound(items, mine, true);
  }
  const { news, local } = sum;
  place(
    local,
    (key, episode) => {
      const mark = here.marks.get(videoOf(key, episode));
      if (mark) return mark.on;
      // Lost here, not unticked: shown again from what the file and the last round say.
      if (readSeenKey(key)!.season === null ? films?.absent : episodes?.absent) return undefined;
      const at = known?.ticks[key]?.[episode];
      return at === undefined ? undefined : at > 0;
    },
    here,
  );
  // An anime title with unclear seasons starts again once it is clear.
  const clear = ([key]: [string, Ticks]) => !here.unclear.has(readSeenKey(key)!.title);
  const waiting = Object.entries(all?.ticks ?? {}).filter((entry) => !takesPart(entry));
  const ticks = Object.fromEntries([...waiting, ...Object.entries(local).filter(clear)]);
  saveKnown(profile, { at: now, ticks });
  for (const store of [...(films ? FILM_STORES : []), ...(episodes ? EPISODE_STORES : [])])
    clearLost(store + profile);
  return news;
}
