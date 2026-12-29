import { invoke } from "@tauri-apps/api/core";
import { loadInstalled } from "@/lib/addon-store";
import { isHomeHost } from "@/lib/home-address";
import { isListed } from "@/lib/iptv/listed";
import { readPlaylists } from "@/lib/iptv/playlists-store";
import { allMediaServerOrigins } from "@/lib/media-server/connections";
import { ownServers } from "@/lib/own-servers/store";
import { readActiveSettingsRaw } from "@/lib/settings/profile-store";
import { homeAllowed } from "./home-allowed";

/** Addresses the app followed to their end a moment ago. */
const followed = new Set<string>();

export function noteFollowed(url: string): void {
  if (followed.size > 50) followed.clear();
  followed.add(url);
}

function addressesIn(value: unknown, into: Set<string>, depth = 0): void {
  if (typeof value === "string") {
    if (/^https?:\/\//i.test(value)) into.add(value);
  } else if (value && typeof value === "object" && depth < 6) {
    for (const one of Object.values(value)) addressesIn(one, into, depth + 1);
  }
}

/** Every address the person has given Pier: add-ons, servers, channel lists and settings. */
export function namedAddresses(): string[] {
  const all = new Set<string>();
  const from = (read: () => unknown) => {
    try {
      addressesIn(read(), all);
    } catch {}
  };
  from(() => loadInstalled().map((addon) => addon.transportUrl));
  from(allMediaServerOrigins);
  from(() => ownServers().map((server) => server.baseUrl));
  from(() => readPlaylists().map((list) => [list.url, list.epgUrl, list.xtream?.server]));
  from(() => JSON.parse(readActiveSettingsRaw() ?? "null"));
  return [...all].slice(0, 200);
}

let told = "";

/**
 * Tells Pier's relay what may be opened at home, before it gets a video. It looks at every request
 * itself: a site can answer the look below harmlessly and send the player home after it.
 */
export async function tellHomeRules(url: string): Promise<void> {
  if (typeof window === "undefined" || !("__TAURI_INTERNALS__" in window)) return;
  const rules = {
    named: namedAddresses(),
    allowed: homeAllowed(),
    listed: isListed(url) ? url : null,
  };
  const all = JSON.stringify(rules);
  if (all === told) return;
  try {
    await invoke("playback_home_rules", rules);
    told = all;
  } catch {
    // An app without this command plays as before.
  }
}

function fromOutside(url: string): boolean {
  try {
    const { protocol, hostname } = new URL(url);
    // The relay's own address stands for a video elsewhere.
    return /^https?:$/.test(protocol) && (!isHomeHost(hostname) || hostname === "127.0.0.1");
  } catch {
    return false;
  }
}

/** One look at a time for each video: the player and a look-up beside it share the answer. */
const looking = new Map<string, Promise<string | null>>();

/** The device in the home that a video outside leads to, when nobody has allowed it yet. */
export function homeDeviceBehind(
  url: string,
  headers?: Record<string, string>,
): Promise<string | null> {
  const key = JSON.stringify([url, headers ?? null]);
  const running = looking.get(key);
  if (running) return running;
  const look = lookBehind(url, headers).finally(() => looking.delete(key));
  looking.set(key, look);
  return look;
}

async function lookBehind(
  url: string,
  headers?: Record<string, string>,
): Promise<string | null> {
  if (typeof window === "undefined" || !("__TAURI_INTERNALS__" in window)) return null;
  if (!fromOutside(url) || followed.has(url)) return null;
  try {
    return await invoke<string | null>("playback_home_way", {
      url,
      headers: headers ?? null,
      named: namedAddresses(),
      allowed: homeAllowed(),
    });
  } catch {
    // An app without this command plays as before.
    return null;
  }
}
