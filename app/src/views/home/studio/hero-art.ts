import { useSyncExternalStore } from "react";
import { resolveHeroBackdrop } from "@/lib/anime-backdrop";
import type { Meta } from "@/lib/cinemeta";
import { reusableAnimeBackdrop } from "@/lib/providers/anime-art-quality";
import {
  fullBackdropSize,
  tmdbBackdropAtSize,
  type TmdbBackdropSize,
} from "@/lib/tmdb-backdrop-size";

const ANIME_ID = /^(kitsu|mal|anilist|anidb):/;
const IMDB_ID = /^tt\d+$/;

type Conn = { saveData?: boolean; effectiveType?: string };

/** What a banner across the whole window needs; the small rung on a slow or metered connection. */
export function bannerBackdropSize(full: boolean): TmdbBackdropSize {
  const conn = (globalThis.navigator as (Navigator & { connection?: Conn }) | undefined)
    ?.connection;
  if (!full || conn?.saveData || /^(slow-2g|2g|3g)$/i.test(conn?.effectiveType ?? ""))
    return "w1280";
  return fullBackdropSize();
}

const onResize = (changed: () => void) => {
  window.addEventListener("resize", changed);
  return () => window.removeEventListener("resize", changed);
};

export function useBannerBackdropSize(full: boolean): TmdbBackdropSize {
  return useSyncExternalStore(
    onResize,
    () => bannerBackdropSize(full),
    () => "w1280" as const,
  );
}

export function bannerArt(url: string, size: TmdbBackdropSize): string {
  return tmdbBackdropAtSize(url, size).replace(
    /(images\.metahub\.space\/background\/)(small|medium)\//i,
    "$1large/",
  );
}

/** The pictures still worth trying, in order. A TMDB size that failed is asked for once more, smaller. */
export function bannerCandidates(
  urls: (string | undefined)[],
  poster: string | undefined,
  size: TmdbBackdropSize,
  failed: string[],
): string[] {
  const wide = urls
    .filter((url): url is string => !!url)
    .map((url) => bannerArt(url, size))
    .map((url) => (failed.includes(url) ? tmdbBackdropAtSize(url, "w1280") : url));
  return [...new Set(poster ? [...wide, poster] : wide)].filter((url) => !failed.includes(url));
}

/**
 * Pictures for a title being watched, best first. Anime from a list (AniList, MyAnimeList, Kitsu)
 * is often saved with a poster and nothing wide, or with a thin strip, so those ask for the art the
 * title page uses. Whether one is really wide enough shows once it has loaded.
 */
export async function wideArt(
  tmdbKey: string,
  title: Meta,
  loading: Promise<Meta | null>,
): Promise<string[]> {
  const steady = (url?: string) => !!url && url !== title.poster && !!reusableAnimeBackdrop(url);
  const full = await loading;
  const anime =
    ANIME_ID.test(title.id) && !steady(title.background)
      ? // The year tells a show from its remake, and a title being watched is saved without one.
        await resolveHeroBackdrop(tmdbKey, {
          ...title,
          releaseInfo: title.releaseInfo ?? full?.releaseInfo,
        }).catch(() => undefined)
      : undefined;
  const found = [
    full?.background,
    title.background,
    anime,
    IMDB_ID.test(title.id)
      ? `https://images.metahub.space/background/large/${title.id}/img`
      : undefined,
  ].filter((url): url is string => !!url);
  return [...new Set([...found.filter(steady), ...found])];
}

/** An upright or tiny picture turns to mush across the window, whatever its address promised. */
export const tooSmallForBanner = (width: number, height: number): boolean =>
  width > 0 && (width < 780 || height > width);
