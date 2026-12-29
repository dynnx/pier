import { torrentHashInUrl } from "@/lib/torrent/stremio-stream";
import { hasDebridMarker } from "./cached";

/** What a result says of itself; a list entry and what plays from it both fit. */
export type Said = {
  /** Where it came from, kept from the list on what plays now: its address is another by then. */
  origin?: Origin;
  infoHash?: string | null;
  fileIdx?: number | null;
  url?: string | null;
  externalUrl?: string | null;
  ytId?: string | null;
  nzbUrl?: string | null;
  name?: string | null;
  title?: string | null;
  description?: string | null;
  addonId?: string | null;
  addonName?: string | null;
  sources?: string[] | null;
  seeders?: number | null;
  size?: number | null;
  bingeGroup?: string | null;
  resolvedFilename?: string | null;
  behaviorHints?: Record<string, unknown> | null;
};

/**
 * torrent: from a torrent, also when a debrid service hands it over as a plain link.
 * usenet: a file of the newsgroups. online: a web stream or a player page.
 * unsure: a link that does not say, with something about it that no website has.
 */
export type Origin = "torrent" | "usenet" | "online" | "unsure";

const SERVICE =
  "real-?debrid|torbox|all-?debrid|premiumize|debrid-?link|offcloud|easydebrid|put\\.?io|debrider|pikpak|seedr|stremthru";
const SERVICE_NAME = new RegExp(
  `(?<![\\p{L}\\d])(?:${SERVICE.replaceAll("-?", "[\\s_-]?")})(?![\\p{L}\\d])`,
  "iu",
);
const SERVICE_IN_GROUP = new RegExp(`(?:^|\\|)(?:${SERVICE})(?:\\||$)`, "i");
const SERVICE_HOST =
  /(?:^|\.)(?:real-debrid\.(?:com|cloud)|torbox\.(?:app|cx)|tb-cdn\.\w+|alldebrid\.com|debrid\.it|premiumize\.me|energycdn\.com|debrid-link\.(?:com|fr)|debrid\.link|offcloud\.com|easydebrid\.com|put\.io|debrider\.app|pikpak\.com|seedr\.cc)$/i;
const SERVICE_PATH = new RegExp(`/(?:${SERVICE})(?:/|$)`, "i");
/** The short names between brackets or before a mark: [RD+], TRB ⚡. */
const SHORT_NAME =
  /\[(?:RD|AD|PM|DL|TB|TRB|OC|ED|ST|P\.?IO|PKP|SDR|QB-WD)(?:[^\p{L}\d\]][^\]]*)?\]|(?<![\p{L}\d])(?:RD|AD|PM|DL|TB|TRB|OC|ED|ST|PKP|SDR|QB-WD)\s*[+⚡✅⏳⬇🔻❌]|\((?:RD|AD|PM|TB|TRB|OC|ED)\+?\)|^(?:RD|AD|PM|TB|TRB)(?=\s|$)/mu;
/** Marks of the usual layouts for "ready at a debrid service" or "not yet". */
const READY_MARK =
  /🎫|🎟|\(Instant\b|⚡\s*(?:Ready|instant)\b|❌\s*Not\s+Ready\b|\b(?:un)?cached\b|🧲/iu;
const SEEDERS =
  /👤\s*\d|👥\s*\d|🌱\s*\d|(?<![\p{L}\d])(?:seed(?:er)?s?|peers)\s*[:=]?\s*\d|(?<![\p{L}\d])S:\s*\d+\s+[PL]:\s*\d/iu;
const TORRENT_WORD = /(?<![\p{L}\d])(?:torrents?|magnet|p2p)(?![\p{L}\d])/iu;
const USENET_WORD =
  /(?<![\p{L}\d])(?:usenet|nzb(?:geek|dav)?|nntp|easynews|newshosting|sabnzbd|altmount)(?![\p{L}\d])/iu;
/** Add-ons that hand over torrents, usenet and web links all the same way. */
const MIXED =
  /aiostreams|torrentio|comet|mediafusion|stremthru|jackettio|streamfusion|knightcrawler|elfhosted|debridio|torbox|annatar|torrent|peerflix|zilean|prowlarr|jackett|debrid/i;
/** How releases of files are named: no website calls its stream that. */
const RELEASE =
  /\b(?:remux|blu-?ray|bdrip|brrip|bdremux|web-?dl|webrip|dvdrip|hdtv)\b|\b[xh]\.?26[45]-[a-z\d]{2,}\b/i;
const WEB_STREAM = /\.(?:m3u8|mpd)(?:[?#]|$)|\/(?:hls|dash|manifest|playlist)(?:\/|$|\?)/i;
/** No website streams a file this large. */
const LARGE = 6 * 1024 ** 3;

const hostAndPath = (url: string): [string, string] => {
  try {
    const u = new URL(url);
    return [u.hostname, u.pathname];
  } catch {
    return ["", ""];
  }
};

export function originOf(s: Said): Origin {
  if (s.origin) return s.origin;
  const hints = s.behaviorHints ?? {};
  const group = String(s.bingeGroup ?? hints.bingeGroup ?? "");
  const file = String(hints.filename ?? hints.fileName ?? s.resolvedFilename ?? "");
  const text = `${s.name ?? ""}\n${s.title ?? ""}\n${s.description ?? ""}`;
  const url = s.url ?? "";
  const [host, path] = hostAndPath(url);

  if (s.nzbUrl || /\.nzb(?:[?#]|$)/i.test(url) || /(?:^|\.)easynews\.com$/i.test(host))
    return "usenet";
  if (
    s.infoHash ||
    torrentHashInUrl(url) ||
    /^(?:magnet|torrent):/i.test(url || (s.externalUrl ?? ""))
  )
    return "torrent";
  // Said in so many words, also by a service that has torrents and usenet both.
  if (USENET_WORD.test(`${text}\n${group.replaceAll("|", " ")}\n${s.addonName ?? ""}`))
    return "usenet";
  if (s.ytId) return "online";
  const web = WEB_STREAM.test(url);
  if (
    (s.sources ?? []).some((x) => /^(?:tracker|dht):/i.test(x)) ||
    SERVICE_HOST.test(host) ||
    SERVICE_PATH.test(path) ||
    SERVICE_IN_GROUP.test(group) ||
    SHORT_NAME.test(text) ||
    SERVICE_NAME.test(text) ||
    (s.seeders ?? 0) > 0 ||
    SEEDERS.test(text) ||
    TORRENT_WORD.test(text) ||
    // A quick server of a website can wear a lightning bolt too.
    (!web && (READY_MARK.test(text) || hasDebridMarker(s)))
  )
    return "torrent";
  if (s.externalUrl && !url) return "online";
  const size = Number(s.size ?? hints.videoSize ?? 0);
  // The hash of a torrent is written like this, and some websites' own numbers too.
  if (/\/[a-f\d]{40}(?:\/|$)/i.test(path)) return "unsure";
  if (web && size < LARGE) return "online";
  // "✨ 🎟️ 4K 56 GB" from a mixed add-on, over the plain link of a proxy: a file for sure, only not
  // whose. It never counts as online.
  if (size >= LARGE || RELEASE.test(`${text}\n${file}`)) return "unsure";
  if (MIXED.test(`${s.addonName ?? ""} ${s.addonId ?? ""} ${host}`)) return "unsure";
  return "online";
}
