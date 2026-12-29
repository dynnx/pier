/** Normalize TMDB-style image paths without changing unrelated image URLs. */
export type TmdbBackdropSize = "w300" | "w780" | "w1280" | "w1920" | "original";

const TMDB_RUNG = /\/t\/p\/(w\d+|h\d+|original)\//;

export function tmdbBackdropAtSize(url: string, size: TmdbBackdropSize): string {
  // Other hosts can serve a /t/p/<size>/ path of their own, so match on the host too.
  try {
    if (new URL(url).hostname.toLowerCase() !== "image.tmdb.org") return url;
  } catch {
    return url;
  }
  return url.replace(TMDB_RUNG, `/t/p/${size}/`);
}

/**
 * TMDB's image CDN serves fixed backdrop rungs and `original` can be 3840px wide.
 * A 1080p window shows the hero at 1920 backing pixels, so decoding an 8MP image
 * for it wasted four times the pixels on the Home carousel. w1920 covers every
 * display up to 1920 backing pixels; wider displays keep the original.
 */
export function fullBackdropSize(): TmdbBackdropSize {
  const ratio = typeof devicePixelRatio === "number" && devicePixelRatio > 0 ? devicePixelRatio : 1;
  const backing = Math.round((typeof window === "undefined" ? 0 : window.innerWidth) * ratio);
  if (backing > 1920) return "original";
  return backing > 1280 ? "w1920" : "w1280";
}
