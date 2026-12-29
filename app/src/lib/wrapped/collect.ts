import { manualWatchedLibraryItems } from "@/lib/manual-watched";
import { playbackEntries } from "@/lib/playback-history";
import { fetchWatchedHistory as fetchTraktHistory } from "@/lib/trakt/history";
import { isDetectedAnime } from "@/lib/anime-detect";
import type { WatchEvent, WatchType, WrappedSource } from "./types";

const isAnimeId = (id: string) => /^(kitsu|mal|anilist|anidb|simkl):/.test(id);

function isAnime(id: string, imdb?: string): boolean {
  return isAnimeId(id) || isDetectedAnime(id) || (imdb != null && isDetectedAnime(imdb));
}

function localType(id: string, movie: boolean): WatchType {
  if (isAnimeId(id) || isDetectedAnime(id)) return "anime";
  return movie ? "movie" : "series";
}

/** One play written down in two places never carries exactly the same time. */
const SAME_PLAY_MS = 15 * 60 * 1000;

type Noted = { event: WatchEvent; names: string[] };

function plainName(name: string | undefined): string {
  return (name ?? "")
    .normalize("NFKD")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
}

function noted(event: WatchEvent, ...names: Array<string | undefined>): Noted {
  return { event, names: [event.title, ...names].map(plainName).filter(Boolean) };
}

/** Adds the plays of `more` that `known` does not have yet. Each known play stands for one. */
function addNewPlays(known: Noted[], more: Noted[]): Noted[] {
  const free = new Set(known);
  const added = more.filter((play) => {
    let match: Noted | null = null;
    let nearest = SAME_PLAY_MS + 1;
    for (const other of free) {
      const apart = Math.abs(other.event.watchedAt - play.event.watchedAt);
      if (apart >= nearest) continue;
      const same =
        other.event.id === play.event.id || other.names.some((name) => play.names.includes(name));
      if (!same) continue;
      match = other;
      nearest = apart;
    }
    if (match) free.delete(match);
    return !match;
  });
  return [...known, ...added];
}

/** What this device itself knows: ticked episodes and saved playback. */
function localPlays(): Noted[] {
  const ticked: Noted[] = [];
  const played: Noted[] = [];
  const usable = (id: string, ts: number) => !!id && Number.isFinite(ts) && ts > 0;
  try {
    for (const li of manualWatchedLibraryItems()) {
      const watchedAt = Date.parse(li.state?.lastWatched ?? li._mtime ?? "");
      if (!usable(li._id, watchedAt)) continue;
      const type = localType(li._id, li.type === "movie");
      ticked.push(noted({ id: li._id, title: li.name ?? li._id, type, watchedAt }));
    }
  } catch {
    /* ignore */
  }
  try {
    for (const p of playbackEntries()) {
      if (!usable(p.metaId, p.savedAt)) continue;
      const title = p.parsedTitle || p.title || p.metaId;
      const type = localType(p.metaId, p.movie);
      played.push(noted({ id: p.metaId, title, type, watchedAt: p.savedAt }, p.title));
    }
  } catch {
    /* ignore */
  }
  return addNewPlays(ticked, played);
}

export async function collectWatchEvents(opts: {
  traktConnected: boolean;
}): Promise<{ events: WatchEvent[]; source: WrappedSource }> {
  if (opts.traktConnected) {
    try {
      const hist = await fetchTraktHistory(2000);
      const events = hist
        .map((h): WatchEvent => {
          const movie = h.type === "movie";
          const imdb = movie ? h.imdb : (h.showImdb ?? h.imdb);
          const tmdb = movie ? h.tmdb : (h.showTmdb ?? h.tmdb);
          const id =
            imdb ?? (tmdb != null ? `tmdb:${movie ? "movie" : "tv"}:${tmdb}` : String(h.id));
          const type: WatchType = isAnime(id, imdb) ? "anime" : movie ? "movie" : "series";
          return { id, title: h.title, type, watchedAt: Date.parse(h.watchedAt), imdb };
        })
        .filter((e) => e.title && Number.isFinite(e.watchedAt));
      if (events.length > 0) {
        const anime = localPlays().filter((play) => play.event.type === "anime");
        const all = addNewPlays(
          events.map((event) => noted(event)),
          anime,
        );
        return { events: all.map((play) => play.event), source: "trakt" };
      }
    } catch {
      /* fall through to local */
    }
  }

  const events = localPlays().map((play) => play.event);
  return { events, source: events.length > 0 ? "local" : "empty" };
}
