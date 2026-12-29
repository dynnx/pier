// Stores that hold damaged text, or that are gone, answer with nothing or with how a new install
// starts. Emptying a list by hand never removes its store. This notes that it happened, so the sync
// does not tell the other devices that everything was taken off.
// Nothing is imported here, so that the first check below runs before anything can write.

type Shape = "list" | "object";

const SETTINGS = ["harbor.settings"];
// Keys and logins are kept apart from what they belong to, so they can be lost by themselves.
const KEYS = ["harbor.settings-secrets.v1"];
const LOGINS = ["harbor.iptv.credentials.v1"];

/** Where the values of each line are kept. A line that is not here is kept with the settings. */
const KEPT_IN: Record<string, string[]> = {
  "sports.chosen": ["harbor.sports.favourites.v1", ...SETTINGS],
  "sports.calendar|": ["harbor.sports.favourites.v1", ...SETTINGS],
  "league|": ["harbor.sports.favourites.v1", ...SETTINGS],
  "team|": ["harbor.sports.favourites.v1"],
  "esports|": ["harbor.sports.esports-teams.v1"],
  "twitch|": ["harbor.sports.live-alerts.v1"],
  "manga.pref|": ["harbor.bp.manga.v1"],
  "manga.layout|": ["harbor.bp.manga.v1"],
  "live.fav|": ["harbor.iptv.favorites.v2"],
  "live.group|": ["harbor.iptv.groupPrefs.v1"],
  "live.list|": ["harbor.iptv.playlists.v1", ...LOGINS],
  "channel|": ["harbor.own-channels.v1"],
  "list|": ["harbor.customlists.v1"],
  "watchlist|": ["harbor.watchlist.v1"],
  "watch|": ["harbor.localcw.v1", "harbor.localcw.private.v1"],
  "key|server|": ["harbor.own-servers.v1"],
  "key|addon|": ["harbor.installed-addons", "harbor.addons.disabled"],
  "key|home|": ["harbor.home.shared.v1", ...SETTINGS],
  "theme|": ["harbor.tvlink.theme.shown.v1", ...SETTINGS],
  "theme.art|": ["harbor.tvlink.theme.shown.v1", ...SETTINGS],
  // These know by themselves whether they could be read, and a sign-out is never passed on.
  "key|ext|": [],
  "pref|sublingLanguages": [],
  "key|trakt": [],
  "key|simkl": [],
  "key|anilist": [],
  "key|mal": [],
  "key|stremio": [],
  "key|subling": [],
  "key|pin": [],
};

const LISTS = [
  "harbor.sports.esports-teams.v1",
  "harbor.iptv.playlists.v1",
  "harbor.iptv.favorites.v2",
  "harbor.customlists.v1",
  "harbor.watchlist.v1",
  "harbor.own-servers.v1",
  "harbor.installed-addons",
  "harbor.addons.disabled",
];

const STORES = [...new Set([...Object.values(KEPT_IN).flat(), ...SETTINGS, ...KEYS])];
const NOTES_KEY = "harbor.tvlink.lost.v1";
const STORAGE_KEY = "harbor.tvlink.storage.v1";
const NEW = "new-";

/**
 * `of` is a digest of the damaged text, so the same damage is noted once. `over`: it can be read
 * now. With `at` 0 nothing was ever wrong; it only says that the store was here.
 */
type Note = { at: number; of: string; over?: boolean };
const GONE = "gone";
/** Copies and old names, which the app removes by itself. */
const COPIES = ["harbor.settings", "harbor.settings.v1"];

/** What each key held at the last look, so only what changed is read again. */
const seen = new Map<string, string>();
let notes: Record<string, Note> | null = null;

/** When a list was last written, kept next to the list itself. */
const isTime = (key: string): boolean => key.endsWith(".savedAt.v1");

const storeOf = (key: string): string | undefined =>
  isTime(key)
    ? undefined
    : STORES.find(
        (store) => key === store || key.startsWith(`${store}.`) || key.startsWith(`${store}:`),
      );

function digest(text: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) hash = Math.imul(hash ^ text.charCodeAt(i), 16777619) >>> 0;
  return `${text.length}.${hash.toString(36)}`;
}

function readable(text: string, shape: Shape): boolean {
  try {
    const value: unknown = JSON.parse(text);
    return shape === "list"
      ? Array.isArray(value)
      : !!value && typeof value === "object" && !Array.isArray(value);
  } catch {
    return false;
  }
}

/** Read before anything is written: true when nothing was ever noted in this storage. */
const unknown = ((): boolean => {
  try {
    return localStorage.getItem(NOTES_KEY) === null;
  } catch {
    return false;
  }
})();

/** Up to 1.6.0 nothing was noted. A storage with people or settings in it was in use by then. */
const isNew =
  unknown &&
  !Array.from({ length: localStorage.length }, (_, i) => localStorage.key(i) ?? "").some(
    (key) =>
      key === "harbor.profiles.v1" ||
      SETTINGS.some((store) => key === store || key.startsWith(`${store}.`)),
  );

/** A name for this storage, kept in it, so that a new one in its place can be told apart. */
export function storageId(): string | null {
  try {
    const held = localStorage.getItem(STORAGE_KEY);
    if (held) return held;
    const name = Date.now().toString(36) + Math.random().toString(36).slice(2);
    const made = (isNew ? NEW : "old-") + name;
    localStorage.setItem(STORAGE_KEY, made);
    return made;
  } catch {
    return null;
  }
}

/** Nothing was noted here before this name was given. */
export const isNewStorage = (id: string): boolean => id.startsWith(NEW);

function readNotes(): Record<string, Note> {
  if (notes) return notes;
  notes = {};
  try {
    const held: unknown = JSON.parse(localStorage.getItem(NOTES_KEY) ?? "{}");
    if (held && typeof held === "object" && !Array.isArray(held))
      for (const [key, note] of Object.entries(held as Record<string, Partial<Note> | null>))
        if (typeof note?.at === "number" && typeof note.of === "string") notes[key] = note as Note;
  } catch {
    // Without the notes only what is damaged now is known.
  }
  return notes;
}

function save(all: Record<string, Note>): void {
  try {
    localStorage.setItem(NOTES_KEY, JSON.stringify(all));
  } catch {
    // Kept in memory for as long as the app is open.
  }
}

/** To call when a store is removed on purpose: a deleted profile, or another account. */
export function forgetStore(key: string): void {
  const all = readNotes();
  seen.delete(key);
  if (!all[key]) return;
  delete all[key];
  save(all);
}

/** The app moved what was under a bare name to the name of a profile. */
const movedOn = (key: string, keys: readonly string[]): boolean =>
  STORES.includes(key) && keys.some((other) => !isTime(other) && other.startsWith(`${key}.`));

/**
 * Looks for stores that are gone or can't be read. A store may write over it later; the note
 * stays.
 */
export function findLost(): void {
  if (typeof localStorage === "undefined") return;
  const all = readNotes();
  let changed = false;
  const note = (key: string, of: string) => {
    const last = all[key];
    if (last && last.of === of && !last.over) return;
    all[key] = { at: Math.max(Date.now(), (last?.at ?? 0) + 1), of };
    changed = true;
  };
  let keys: string[];
  let listed = true;
  try {
    keys = Array.from({ length: localStorage.length }, (_, i) => localStorage.key(i) ?? "");
  } catch {
    keys = STORES;
    listed = false;
  }
  for (const key of keys) {
    const store = storeOf(key);
    if (!store) continue;
    let text: string | null;
    try {
      text = localStorage.getItem(key);
    } catch {
      note(key, "closed");
      continue;
    }
    if (text === null || seen.get(key) === text) continue;
    seen.set(key, text);
    if (!readable(text, LISTS.includes(store) ? "list" : "object")) note(key, digest(text));
    else if (!all[key]?.over) {
      all[key] = { ...(all[key] ?? { at: 0, of: "" }), over: true };
      changed = true;
    }
  }
  const here = new Set(keys);
  for (const key of listed ? Object.keys(all) : []) {
    if (here.has(key) || COPIES.includes(key)) continue;
    seen.delete(key);
    if (movedOn(key, keys)) {
      delete all[key];
      changed = true;
    } else note(key, GONE);
  }
  if (changed) save(all);
}

const family = (line: string): string[] | undefined =>
  Object.entries(KEPT_IN).find(([key]) => key.endsWith("|") && line.startsWith(key))?.[1];

/**
 * When what this line is kept in was last found gone or unreadable; 0 when it never was. `name` is
 * the store itself, for a line that knows it.
 */
export function lostAt(line: string, name?: string): number {
  const all = readNotes();
  if (name !== undefined) return all[name]?.at ?? 0;
  const from =
    KEPT_IN[line] ?? family(line) ?? (line.startsWith("key|") ? [...SETTINGS, ...KEYS] : SETTINGS);
  return Object.entries(all).reduce((last, [key, { at }]) => {
    const store = storeOf(key);
    return store && from.includes(store) ? Math.max(last, at) : last;
  }, 0);
}

// Before any store writes over what it could not read.
findLost();
// Also with nothing to note, so that this storage is known at the next start.
if (unknown) {
  save(readNotes());
  storageId();
}
