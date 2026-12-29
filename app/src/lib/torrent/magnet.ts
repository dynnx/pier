const HEX40 = /^[a-fA-F0-9]{40}$/;
const BASE32_32 = /^[a-zA-Z2-7]{32}$/;

export type ParsedMagnet = {
  infoHash: string;
  name: string | null;
  trackers: string[];
};

export function isMagnetInput(value: string): boolean {
  const v = value.trim();
  if (v.toLowerCase().startsWith("magnet:")) return true;
  return HEX40.test(v) || BASE32_32.test(v);
}

/** A magnet link, a piece of one or a torrent's hash, also one still being typed. What a person looks
 * for goes to add-ons and search services, and none of this may: it never leaves as search words.
 * Names people make up mix letters and digits too ("beef2024"), so a piece of a hash has to be long. */
export function isTorrentWords(value: string): boolean {
  if (isMagnetInput(value)) return true;
  if (/magnet(:|%3a)|\bbt[im]h(:|%3a)|[?&](xt|dn|tr)=/i.test(value)) return true;
  if (/^[^\s?#]+\.torrent([?#]\S*)?$/i.test(value.trim())) return true;
  const mixed = (text: string) => /\d/.test(text) && /[a-z]/i.test(text);
  // A hash copied in groups: "0123 4567 89ab …".
  const joined = value.replace(/[\s-]+/g, "");
  if (HEX40.test(joined) && mixed(joined)) return true;
  return (value.match(/[a-z0-9]+/gi) ?? []).some(
    (word) =>
      /[a-f0-9]{40}/i.test(word) ||
      (mixed(word) &&
        (/^[a-f0-9]{20,}$/i.test(word) ||
          (/^[a-z2-7]{20,}$/i.test(word) && word.match(/\d+/g)!.length > 2))),
  );
}

/** The place saved for a pasted torrent carries its hash. */
export const isMagnetId = (id: string | null | undefined): boolean => /^magnet:/i.test(id ?? "");

/** Pages everybody can open. Their addresses hold no key and nothing of what somebody owns. */
const PUBLIC_PAGE =
  /^https?:\/\/([\w-]+\.)*(youtube\.com|youtu\.be|spotify\.com|music\.apple\.com|soundcloud\.com|bandcamp\.com|imdb\.com|themoviedb\.org|anilist\.co|myanimelist\.net|mangadex\.org|goodreads\.com|openlibrary\.org|steampowered\.com)(?=[/?#]|$)/i;

const NUMBER_HOST = String.raw`(\d{1,3}\.){3}\d{1,3}`;
const SIX_HOST = String.raw`\[[\da-f.]*:[\da-f.]*:[\da-f:.]*(%[^\]\s]+)?\]`;
const HOST_START = "(^|[^a-z0-9._-])";
const SITE = String.raw`([a-z0-9-]+\.)+[a-z]{2,}(:\d+)?`;
const FILE_END =
  "mkv|mp4|avi|mov|m4v|webm|ts|m3u8?|mpd|mp3|m4b|zip|rar|cbz|epub|pdf|flv|wmv|mpe?g|m2ts";

/** The address of something at home or behind a password, with or without "http://", as it stands in
 * a streaming server's field: "192.168.1.5:11470/key". Titles have dots, colons and slashes too:
 * "11.22.63", "2:22", "Face/Off", "Space:1999/1975". */
const HOME_ADDRESS = [
  `${HOST_START}(${NUMBER_HOST}|${SIX_HOST}|localhost|([a-z0-9_-]+\\.)+(local|localhost|lan|internal|home\\.arpa))\\.?[/?#:]\\S`,
  // Any name with a port and more behind it: "my-mac:11470/key".
  `${HOST_START}[a-z][a-z0-9_-]*(\\.[a-z0-9_-]+)*:\\d{4,5}/(?!\\d{1,4}(\\s|$))\\S`,
  // "name:password@home.example"
  String.raw`(^|[\s/])[^\s:/@]+:[^\s/@]*@([a-z0-9_-]+\.)+[a-z0-9]{2,}`,
  `[^\\s/]@(${NUMBER_HOST}|${SIX_HOST}|localhost|[a-z0-9_-]+:\\d{4,5})`,
].map((one) => new RegExp(one, "i"));

/** The same for any site: "films.example/a/b" or "films.example/a.mkv". A keyboard makes the first
 * letter a capital. With more capitals, or after a word, it can be two titles ("Dr.No/Dr.Who"), so
 * there it takes more of an address. */
const SITE_ADDRESS = [
  /^[A-Z]?([a-z0-9-]+\.)+[a-z]{2,}(:\d+)?\/\S*[./?=]\S*$/,
  new RegExp(`(^|\\s)${SITE}/(\\S*[/?=]\\S*|\\S*\\.(${FILE_END}))(\\s|$)`, "i"),
  new RegExp(`(^|\\s)${SITE}(/\\S*)?[?#]\\S*=\\S`, "i"),
];

/** An address copied out of another one: "https%3A%2F%2Ffilms.example%2Fa". */
function plainAddress(value: string): string {
  const v = value.trim();
  if (!/%(3a|2f|40)/i.test(v)) return v;
  try {
    return decodeURIComponent(v);
  } catch {
    return v;
  }
}

const isHomeAddress = (text: string): boolean => HOME_ADDRESS.some((one) => one.test(text));

/** Never sent anywhere, not even to a manga source that finds a title by its address: a torrent, or
 * the key of the person's own streaming server. */
export const staysHere = (value: string): boolean =>
  isTorrentWords(value) || isHomeAddress(plainAddress(value));

/** What is typed is never looked up: a torrent, or an address, which can hold a key. */
export function isPastedLink(value: string): boolean {
  if (staysHere(value)) return true;
  const text = plainAddress(value);
  if (/[a-z][a-z0-9+.-]*:\/\/\S/i.test(text)) return /\s/.test(text) || !PUBLIC_PAGE.test(text);
  return SITE_ADDRESS.some((one) => one.test(text));
}

const VIDEO_URL_EXT = /\.(mp4|m4v|mkv|webm|mov|avi|ts|m3u8|mpd|flv|wmv|mpg|mpeg|m2ts)(\?|#|$)/i;

export function isDirectVideoUrl(value: string): boolean {
  const v = value.trim();
  if (!/^https?:\/\//i.test(v)) return false;
  let url: URL;
  try {
    url = new URL(v);
  } catch {
    return false;
  }
  return VIDEO_URL_EXT.test(url.pathname);
}

const WEB_READY_EXT = /\.(mp4|m4v|webm)(\?|#|$)/i;

export function directUrlNotWebReady(value: string): boolean {
  try {
    return !WEB_READY_EXT.test(new URL(value.trim()).pathname);
  } catch {
    return true;
  }
}

export function parseMagnet(value: string): ParsedMagnet | null {
  const v = value.trim();
  if (HEX40.test(v)) return { infoHash: v.toLowerCase(), name: null, trackers: [] };
  if (BASE32_32.test(v)) {
    const hex = base32ToHex(v);
    return hex ? { infoHash: hex, name: null, trackers: [] } : null;
  }
  if (!v.toLowerCase().startsWith("magnet:")) return null;

  let params: URLSearchParams;
  try {
    params = new URL(v).searchParams;
  } catch {
    params = new URLSearchParams(v.slice(v.indexOf("?") + 1));
  }

  let infoHash: string | null = null;
  for (const xt of params.getAll("xt")) {
    const m = xt.match(/urn:btih:([a-zA-Z0-9]+)/i);
    if (!m) continue;
    const raw = m[1];
    if (HEX40.test(raw)) {
      infoHash = raw.toLowerCase();
      break;
    }
    if (BASE32_32.test(raw)) {
      const hex = base32ToHex(raw);
      if (hex) {
        infoHash = hex;
        break;
      }
    }
  }
  if (!infoHash) return null;

  const name = params.get("dn");
  return {
    infoHash,
    // URLSearchParams already decoded this value, including literal + and %.
    name: name || null,
    trackers: params.getAll("tr").filter(Boolean),
  };
}

export function serializeMagnet(magnet: ParsedMagnet): string {
  const params = new URLSearchParams();

  params.append("xt", `urn:btih:${magnet.infoHash}`);

  if (magnet.name) {
    params.append("dn", magnet.name);
  }

  for (const tracker of magnet.trackers) {
    params.append("tr", tracker);
  }

  return `magnet:?${params.toString()}`;
}

export function infoHashFromUrl(url: string): { infoHash: string; fileIdx?: number } | null {
  const m = url.match(/(?:^|[/=])([a-fA-F0-9]{40})(?:\/(\d+))?(?=[/?#]|$)/);
  if (!m) return null;
  const fileIdx = m[2] != null ? Number(m[2]) : undefined;
  return {
    infoHash: m[1].toLowerCase(),
    fileIdx: fileIdx != null && Number.isFinite(fileIdx) ? fileIdx : undefined,
  };
}

export function infoHashFromSources(sources?: string[]): string | null {
  if (!sources) return null;
  for (const s of sources) {
    const m = s.match(/^dht:([a-fA-F0-9]{40})$/i);
    if (m) return m[1].toLowerCase();
  }
  return null;
}

function base32ToHex(input: string): string | null {
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
  const clean = input.toUpperCase().replace(/=+$/, "");
  let bits = "";
  for (const ch of clean) {
    const idx = alphabet.indexOf(ch);
    if (idx === -1) return null;
    bits += idx.toString(2).padStart(5, "0");
  }
  let hex = "";
  for (let i = 0; i + 8 <= bits.length; i += 8) {
    hex += parseInt(bits.slice(i, i + 8), 2)
      .toString(16)
      .padStart(2, "0");
  }
  return hex.length === 40 ? hex : null;
}
