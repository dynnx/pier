import { pbkdf2Async } from "@noble/hashes/pbkdf2";
import { sha256 } from "@noble/hashes/sha2";
import type { StoredPlaylist } from "@/lib/iptv/playlists-store";
import { redactUrl, URL_SECRET_PLACEHOLDER } from "@/lib/iptv/url-credentials";

/** Its login is kept apart and isn't there, so what is left names no list anyone else has. */
export const lostLogin = (playlist: StoredPlaylist): boolean =>
  playlist.kind === "xtream"
    ? !playlist.xtream?.username && !playlist.xtream?.password
    : playlist.url.includes(`=${URL_SECRET_PLACEHOLDER}`) ||
      playlist.url.includes(`${URL_SECRET_PLACEHOLDER}@`);

/** Whether this is the list the other one was before its login was lost. */
export const lostFrom = (playlist: StoredPlaylist, whole: StoredPlaylist): boolean =>
  (playlist.kind ?? "m3u") === whole.kind &&
  lostLogin(playlist) &&
  (playlist.kind === "xtream"
    ? playlist.xtream?.server === whole.xtream?.server
    : playlist.url === redactUrl(whole.url));

/** What makes two devices' channel lists the same one: the address without any login but the user name. */
export function playlistIdentity(playlist: StoredPlaylist): string | null {
  if (playlist.kind === "epg") return null;
  const text = playlist.kind === "xtream" ? playlist.xtream?.server : playlist.url;
  if (!text || lostLogin(playlist)) return null;
  try {
    const url = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(text) ? text : `http://${text}`);
    if (url.protocol !== "http:" && url.protocol !== "https:") return null;
    const user =
      playlist.kind === "xtream" ? playlist.xtream?.username : url.searchParams.get("username");
    return `${url.host.toLowerCase()}\n${user || url.pathname}`;
  } catch {
    return null;
  }
}

const cache = new Map<string, string>();
const ROUNDS = 100_000;

// Pages served over plain http, such as Harbor Server at home, get no WebCrypto; @noble does the
// same sums there, a little slower.
async function stretch(identity: string): Promise<Uint8Array> {
  const text = new TextEncoder();
  const words = text.encode(identity);
  const salt = text.encode("harbor-playlist-1");
  if (typeof globalThis.crypto?.subtle?.deriveBits !== "function")
    return pbkdf2Async(sha256, words, salt, { c: ROUNDS, dkLen: 12, asyncTick: 20 });
  const base = await crypto.subtle.importKey("raw", words, "PBKDF2", false, ["deriveBits"]);
  return new Uint8Array(
    await crypto.subtle.deriveBits(
      { name: "PBKDF2", hash: "SHA-256", salt, iterations: ROUNDS },
      base,
      96,
    ),
  );
}

/** Slow on purpose: some addresses carry a login in their path, which a plain digest would let
 * anyone who sees the key guess at. */
export async function playlistKey(identity: string): Promise<string> {
  const held = cache.get(identity);
  if (held) return held;
  const bytes = await stretch(identity);
  const key = [...bytes].map((b) => b.toString(16).padStart(2, "0")).join("");
  cache.set(identity, key);
  return key;
}

const identities = (playlists: StoredPlaylist[]) =>
  playlists.flatMap((playlist) => {
    const identity = playlistIdentity(playlist);
    return identity ? [[playlist.id, identity] as const] : [];
  });

const KNOWN_KEY = "harbor.tvlink.listkeys.v1";

/** The key each list here had last, also after its login was lost. */
export function knownKeys(): Record<string, string> {
  try {
    const known = JSON.parse(localStorage.getItem(KNOWN_KEY) ?? "{}");
    return known && typeof known === "object" && !Array.isArray(known) ? known : {};
  } catch {
    return {};
  }
}

function remember(playlists: StoredPlaylist[], keys: Map<string, string>): void {
  const known = knownKeys();
  const next = Object.fromEntries(
    playlists.flatMap((list) => {
      const key = keys.get(list.id) ?? (lostLogin(list) ? known[list.id] : undefined);
      return key ? [[list.id, key]] : [];
    }),
  );
  if (JSON.stringify(next) === JSON.stringify(known)) return;
  try {
    localStorage.setItem(KNOWN_KEY, JSON.stringify(next));
  } catch {
    // Full: only a login that is lost by itself can't be told from a list taken off.
  }
}

let held = new Map<string, string>();
let ready = "";

/** Keys by playlist id, or null until they have been worked out. */
export function playlistKeys(playlists: StoredPlaylist[]): Map<string, string> | null {
  const wanted = identities(playlists);
  return JSON.stringify(wanted) === ready ? held : null;
}

export async function preparePlaylistKeys(playlists: StoredPlaylist[]): Promise<void> {
  const wanted = identities(playlists);
  if (JSON.stringify(wanted) === ready) return remember(playlists, held);
  const next = new Map<string, string>();
  for (const [id, identity] of wanted) next.set(id, await playlistKey(identity));
  held = next;
  ready = JSON.stringify(wanted);
  remember(playlists, held);
}
