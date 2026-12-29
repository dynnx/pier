import { safeFetch } from "@/lib/safe-fetch";
import { normalizeLang } from "@/lib/subtitles/language";
import type { SubSearchQuery } from "@/lib/subtitles/types";
import {
  isSeries,
  wantedLangs,
  markRateLimited,
  rateLimitDelaySeconds,
  type ProviderCtx,
  type SourceSubCandidate,
  type SubSource,
} from "./sub-sources";

const BASE = "https://api.gestdown.info";

type GestSub = {
  subtitleId?: string;
  version?: string;
  language?: string;
  downloadUri?: string;
  completed?: boolean;
  hearingImpaired?: boolean;
};

type Show = { id?: string; name?: string; tmdbId?: number | string | null };

const plain = (name: string) =>
  name
    .normalize("NFKD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/&/g, "and")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
/** "The Office (US)" is "The Office" too, as long as no other show is. */
const withoutPlace = (name: string) => name.replace(/\s*\([^()]*\)\s*$/, "");

function tmdbIdOf(q: SubSearchQuery): string | null {
  for (const id of [q.tmdbId && `tmdb:${q.tmdbId}`, q.stremioId, ...(q.candidateIds ?? [])]) {
    const found = /^tmdb:(?:(?:tv|series|show):)?(\d+)(?::|$)/.exec(id ?? "");
    if (found) return found[1];
  }
  return null;
}

/** The search answers with everything alike. Another show's lines are worse than none. */
export function pickGestdownShow(shows: Show[], q: SubSearchQuery): Show | null {
  const tmdb = tmdbIdOf(q);
  const same = tmdb && shows.find((show) => String(show.tmdbId ?? "") === tmdb);
  if (same) return same;
  const title = plain(q.title ?? "");
  if (!title) return null;
  const possible = tmdb ? shows.filter((show) => !show.tmdbId) : shows;
  // "Shameless" beside "Shameless (US)" can be either of them, so the bare name says too little.
  const alike = possible.filter((show) =>
    [show.name ?? "", withoutPlace(show.name ?? "")].some((name) => plain(name) === title),
  );
  return alike.length === 1 ? alike[0] : null;
}

/** The show's id, null when it has none of it, undefined when it did not answer. */
async function resolveShowId(
  q: SubSearchQuery,
  ctx: ProviderCtx,
): Promise<string | null | undefined> {
  const tvdb = (q as { tvdbId?: number | string }).tvdbId;
  const path = tvdb
    ? `/shows/external/tvdb/${encodeURIComponent(String(tvdb))}`
    : q.title
      ? `/shows/search/${encodeURIComponent(q.title)}`
      : null;
  if (!path) return null;
  let res: Response;
  try {
    res = await safeFetch(`${BASE}${path}`, {
      headers: { "User-Agent": ctx.userAgent, Accept: "application/json" },
    });
  } catch {
    return undefined;
  }
  if (res.status === 429) markRateLimited("gestdown", rateLimitDelaySeconds(res));
  if (res.status === 404) return null;
  if (!res.ok) return undefined;
  const data = (await res.json().catch(() => null)) as { shows?: Show[]; id?: string } | null;
  if (!data) return undefined;
  if (data.id) return data.id;
  const shows = Array.isArray(data.shows) ? data.shows : [];
  return (tvdb ? shows[0] : pickGestdownShow(shows, q))?.id ?? null;
}

export const gestdownSource: SubSource = {
  id: "gestdown",
  cacheVersion: "gestdown-v2",
  supportsHash: false,
  supportsMovie: false,
  supportsTv: true,
  async search(q: SubSearchQuery, ctx: ProviderCtx): Promise<SourceSubCandidate[] | null> {
    if (!isSeries(q) || q.season == null || q.episode == null) return [];
    const showId = await resolveShowId(q, ctx);
    if (showId === undefined) return null;
    if (!showId) return [];
    const idConfirmed = (q as { tvdbId?: unknown }).tvdbId != null;
    const codes = wantedLangs(q);
    const out: SourceSubCandidate[] = [];
    for (const code of codes.length ? codes : ["en"]) {
      const url = `${BASE}/subtitles/get/${showId}/${q.season}/${q.episode}/${encodeURIComponent(code)}`;
      let res: Response;
      try {
        res = await safeFetch(url, {
          headers: { "User-Agent": ctx.userAgent, Accept: "application/json" },
        });
      } catch {
        return null;
      }
      if (res.status === 423 || res.status >= 500) return null;
      if (res.status === 429) {
        markRateLimited("gestdown", rateLimitDelaySeconds(res));
        return null;
      }
      if (!res.ok) continue;
      const data = (await res.json().catch(() => null)) as { matchingSubtitles?: GestSub[] } | null;
      // What is returned here is kept for hours: no answer must not become "has none".
      if (!data) return null;
      const rows = Array.isArray(data.matchingSubtitles) ? data.matchingSubtitles : [];
      for (const r of rows) {
        if (r.completed !== true || !r.downloadUri) continue;
        out.push({
          provider: "gestdown",
          id: r.subtitleId ?? r.downloadUri,
          url: `${BASE}${r.downloadUri}`,
          pageUrl: null,
          lang: normalizeLang(r.language ?? code),
          release: r.version ?? null,
          format: "srt",
          hearingImpaired: r.hearingImpaired === true,
          foreignOnly: false,
          machineTranslated: false,
          fps: null,
          downloads: 0,
          fromTrusted: true,
          hashMatched: false,
          langConfirmed: true,
          episodeConfirmed: true,
          idConfirmed,
          matchScore: 0,
        });
      }
    }
    return out;
  },
};
