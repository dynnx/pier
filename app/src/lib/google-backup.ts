import { invoke } from "@tauri-apps/api/core";
import { isPortable, isSyncBook, sectionOf } from "@/lib/backup";
import { isBag, withoutKeys } from "@/lib/backup-without-keys";
import { unlisted } from "@/lib/backup-unlisted";
import { isDurableKey, isUnread } from "@/lib/durable-store";
import { isHomeHost } from "@/lib/home-address";
import { isSecretKey } from "@/lib/secret-store";
import { DEFAULT } from "@/lib/settings/defaults";

// Android backs up apps to the person's own Google account by itself. On Google TV that is this one
// file and nothing else (android-tv/res/xml/backup_rules.xml): what is stored here without the
// sign-ins, keys and addresses that hold one. durable-store.ts takes it back in after a restore.

const SETTINGS = /^harbor\.settings(?:\.|$)/;
const INSTALLED = /^harbor\.installed-addons(?:\.|$)/;
/** What a child may see, for when somebody signs in to Nuvio again. */
const KID_LIMITS = /^harbor\.nuvio\.(?:kid|locked-tabs)\./;

/** Names people give their own router or server, so that it can be reached from outside. */
const OWN_NAMES =
  /(?:^|\.)(?:duckdns\.org|(?:dd|my)?ns\.net|ddns\.\w+|no-ip\.\w+|hopto\.org|zapto\.org|sytes\.net|servebeer\.com|myftp\.\w+|dyn(?:dns|u|alias)?\.\w+|dyndns(?:-\w+)?\.\w+|freeddns\.org|freemyip\.com|mooo\.com|nip\.io|sslip\.io|xip\.io|ts\.net|synology\.me|diskstation\.\w+|quickconnect\.to|myqnapcloud\.com|myfritz\.net|spdns\.\w+|selfhost\.\w+|ngrok(?:-free)?\.\w+|trycloudflare\.com|home\.kg|asuscomm\.com|remotewd\.com|plex\.direct)$/;

const looksMadeUp = (name: string): boolean =>
  name.length > 24 || (name.length >= 12 && /\d/.test(name));

/**
 * An add-on that is the same for everybody. Somebody's own server at a name of their own can't be
 * told from one; at a home address or one of the services above it can.
 */
function isPlainAddon(url: unknown): boolean {
  if (typeof url !== "string" || !/^https:\/\/[\w.-]+\/(?:manifest\.json)?$/i.test(url))
    return false;
  const host = new URL(url).hostname.replace(/\.+$/, "");
  if (!/\.[a-z][\w-]*$/.test(host) || isHomeHost(host) || OWN_NAMES.test(host)) return false;
  return !host.split(/[.-]/).some(looksMadeUp);
}

/** What an add-on calls itself. It comes from the add-on, so it can be an address or a key. */
const isPlainId = (id: unknown): id is string =>
  typeof id === "string" && /^[\w.-]{1,80}$/.test(id) && !id.split(/[._-]/).some(looksMadeUp);

function plainAddons(text: string): string | null {
  try {
    const list: unknown = JSON.parse(text);
    const plain = (Array.isArray(list) ? list : []).filter(
      (one) => isBag(one) && isPlainAddon(one.transportUrl),
    );
    // Without what the add-on says of itself: that is read again.
    const kept = plain.map(({ id, transportUrl, installedAt }) => ({
      id: isPlainId(id) ? id : new URL(transportUrl).hostname,
      transportUrl,
      installedAt: typeof installedAt === "number" ? installedAt : 0,
    }));
    return kept.length > 0 ? JSON.stringify(kept) : null;
  } catch {
    return null;
  }
}

/** Only settings that Pier knows, so that one added later has to be thought about first. */
function knownSettings(text: string): string {
  const known = Object.entries(JSON.parse(text)).filter(([name]) => Object.hasOwn(DEFAULT, name));
  return JSON.stringify(Object.fromEntries(known));
}

/** Caches only make the file larger; Android leaves out an app with more than 25 MB. */
const isWanted = (key: string): boolean =>
  isPortable(key) &&
  !isSyncBook(key) &&
  !isSecretKey(key) &&
  (isDurableKey(key) || KID_LIMITS.test(key) || sectionOf(key) !== "other");

export function forGoogleBackup(stored: Record<string, string>): Record<string, string> {
  const wanted = Object.fromEntries(Object.entries(stored).filter(([key]) => isWanted(key)));
  const out = withoutKeys(wanted, undefined, (key, text, listed) => {
    if (INSTALLED.test(key)) return plainAddons(text);
    if (KID_LIMITS.test(key)) return text;
    // Their addresses are the add-ons' own.
    if (sectionOf(key) === "addons" || sectionOf(key) === "sessions") return null;
    return listed ? undefined : unlisted(key, text);
  });
  for (const key of Object.keys(out)) {
    if (SETTINGS.test(key)) out[key] = knownSettings(out[key]);
  }
  return out;
}

let last: string | null = null;

export async function writeGoogleBackup(): Promise<void> {
  // The app is empty only because its own files could not be read: they and this one stay.
  if (isUnread()) return;
  const stored: Record<string, string> = {};
  for (let i = 0; i < localStorage.length; i++) {
    const key = localStorage.key(i);
    if (key) stored[key] = localStorage.getItem(key) ?? "";
  }
  const content = JSON.stringify(forGoogleBackup(stored));
  if (content === last) return;
  await invoke("google_backup_write", { content });
  last = content;
}

const FIRST_MS = 15_000;

/** Soon after the start, and again each time the app is left. */
export function keepGoogleBackup(): void {
  const write = () =>
    void writeGoogleBackup().catch((error) =>
      console.warn("[google-backup] could not be written", error),
    );
  setTimeout(write, FIRST_MS);
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden") write();
  });
}
