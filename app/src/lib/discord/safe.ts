/* What may leave for Discord. Friends see it, so no file names, links or keys. */

/** Hosts whose pictures are the same for everyone. Any other address can name a home or hold a key. */
const PICTURE_HOSTS = [
  "image.tmdb.org",
  "images.metahub.space",
  "episodes.metahub.space",
  "live.metahub.space",
  "artworks.thetvdb.com",
  "static.tvmaze.com",
  "m.media-amazon.com",
  "media.kitsu.io",
  "media.kitsu.app",
  "cdn.myanimelist.net",
  "s4.anilist.co",
  "uploads.mangadex.org",
  "walter.trakt.tv",
  "media.trakt.tv",
  "i.ytimg.com",
  "i.scdn.co",
  "cdn-images.dzcdn.net",
  "e-cdns-images.dzcdn.net",
  "coverartarchive.org",
  "dynnx.github.io",
  "harborcommunity.site",
];
const PICTURE_DOMAINS = [
  ".mzstatic.com",
  ".googleusercontent.com",
  ".ggpht.com",
  ".harborcommunity.site",
];
const LONGEST_PICTURE = 256;

/** The address when it is a picture Discord can show and that says nothing about this device. */
export function publicPicture(address: string | null | undefined): string | undefined {
  if (!address || address.length > LONGEST_PICTURE) return undefined;
  let url: URL;
  try {
    url = new URL(address);
  } catch {
    return undefined;
  }
  if (url.protocol !== "https:" || url.username || url.password || url.port) return undefined;
  // `?v=2` only names a version. Anything else after the question mark can be a key.
  if (url.search && !/^\?v=\d+$/.test(url.search)) return undefined;
  const host = url.hostname;
  const known =
    PICTURE_HOSTS.includes(host) || PICTURE_DOMAINS.some((domain) => host.endsWith(domain));
  return known ? address : undefined;
}

const LINK = /:\/\/|\bmagnet:|\bwww\.|\\|(?:^|\s)~?\/[^\s/]+\//i;
const FILE_END =
  /\.(?:mkv|mp4|m4v|avi|mov|webm|wmv|flv|mpe?g|m2ts|ts|iso|mp3|flac|m4a|m4b|ogg|opus|wav|aac|cb[zr7]|epub|pdf|srt|ass|vtt|torrent|nzb|zip|rar|7z|m3u8?|strm)\s*$/i;
const RELEASE =
  /\b(?:2160p|1080[pi]|720p|576p|480p|[xh][ .]?26[45]|hevc|web-?dl|web-?rip|blu-?ray|bd-?rip|br-?rip|hdtv|hd-?rip|dvd-?rip|remux|10-?bit)\b/i;
const DOTTED = /(?:^|\s)[^\s._]{2,}(?:[._][^\s._]{2,}){2,}(?=\s|$)/;
const KEY = /\b(?=[a-z]*\d)[0-9a-z]{24,}\b/i;

/** Whether a name is really a file, a link, a folder or a key. */
export function looksPrivate(text: string | null | undefined): boolean {
  if (!text) return false;
  return (
    LINK.test(text) ||
    FILE_END.test(text) ||
    RELEASE.test(text) ||
    DOTTED.test(text) ||
    KEY.test(text)
  );
}

/** The name as friends may read it, or `instead`. */
export function publicName<T extends string | undefined>(
  text: string | null | undefined,
  instead: T,
): string | T {
  return text && !looksPrivate(text) ? text : instead;
}
