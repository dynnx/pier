import { childIsOpen } from "@/lib/child-open";
import type { PlayerSrc } from "@/lib/view";

/**
 * The line under a title in the player. A child reads the year or the episode there, never the
 * home server, the service or the add-on it comes from.
 */
export function playerSubtitle(src: PlayerSrc): string | undefined {
  const file = src.streamRef?.resolvedFilename;
  const namesSource =
    src.homeServer ||
    src.sportsDocked ||
    src.meta.id.startsWith("torbox:") ||
    (!!file && src.subtitle?.includes(file));
  if (!namesSource || !childIsOpen()) return src.subtitle;
  const { episode } = src;
  return episode ? `S${episode.season} · E${episode.episode}` : src.meta.releaseInfo;
}

/** The add-on's own words for a source can name the add-on or a service. */
export function playerReleaseName(src: PlayerSrc): string | null | undefined {
  if (childIsOpen()) return undefined;
  return src.streamRef?.title ?? src.streamRef?.parsedTitle;
}

/** What the player calls a source picked in the episode list. A child reads the title's own name. */
export function sourcePlayTitle(
  stream: { parsedTitle?: string | null; title?: string | null; name?: string | null },
  name: string,
): string {
  if (childIsOpen()) return name;
  return stream.parsedTitle ?? stream.title ?? stream.name ?? name;
}

const PICTURE =
  /^(\d{3,4}p|4K|SD)(\s+(HDR10\+?|DV(\+HDR10)?|HLG|BluRay|REMUX|WEB-DL|WEBRip|BDRip|HDRip|DVDRip|HDTV|CAM|TS|HDTS|TC|SCR))*(?=\s|$)/i;
const BOOK = /^(epub|pdf|cbz|cbr|mobi|azw3|fb2|txt|m4b|mp3)$/i;

/** The kind of file a download is. What else stands there is the add-on's, a file's or a server's. */
export function downloadLabel(label: string | null | undefined): string | null | undefined {
  if (!label || !childIsOpen() || BOOK.test(label)) return label;
  return PICTURE.exec(label)?.[0] ?? null;
}
