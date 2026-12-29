const IMAGE_HOSTS = new Set([
  "image.tmdb.org",
  "images.metahub.space",
  "episodes.metahub.space",
  "live.metahub.space",
  "cdn.myanimelist.net",
  "s4.anilist.co",
  "media.kitsu.app",
  "media.kitsu.io",
  "artworks.thetvdb.com",
  "assets.fanart.tv",
  "i.ytimg.com",
]);

/**
 * The address without its query, if it is on a well-known public image host. Rated
 * posters and media servers put a key in the address, so nothing else passes.
 */
export function publicArtwork(address: unknown): string | null {
  if (typeof address !== "string") return null;
  try {
    const url = new URL(address);
    if (url.username || url.password || url.port || !IMAGE_HOSTS.has(url.hostname)) return null;
    return `https://${url.hostname}${url.pathname}`;
  } catch {
    return null;
  }
}

/** Where covers of manga and books are kept in the open. */
const COVER_HOSTS = new Set(["uploads.mangadex.org", "covers.openlibrary.org"]);

/** As above, for a picture somebody chose for a title: covers of manga and books too. */
export function publicCover(address: unknown): string | null {
  const known = publicArtwork(address);
  if (known || typeof address !== "string") return known;
  try {
    const url = new URL(address);
    if (url.username || url.password || url.port || !COVER_HOSTS.has(url.hostname)) return null;
    return `https://${url.hostname}${url.pathname}`;
  } catch {
    return null;
  }
}
