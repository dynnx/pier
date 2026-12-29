import { invoke } from "@tauri-apps/api/core";

// localStorage keys (and their `<key>.<profile>` or `<key>:<profile>` variants) also kept in user-data.json.
export const DURABLE_PREFIXES = [
  "harbor.watchevents.v1",
  // Playback history, the watchlist (not its Stremio aggregate cache) and the manual watched-mark stores.
  "harbor.playback-history.v1",
  "harbor.watchlist.v1",
  "harbor.manualwatched.v1",
  "harbor.manualunwatched.v1",
  "harbor.manualwatched.meta.v1",
  "harbor.manualwatched.dismissed.v1",
  "harbor.manualunwatched.at.v1",
  "harbor.manualwatched.at.v1",
  "harbor.manualwatched.fromremote.v1",
  // Custom and manga lists, collections (harbor.collections.<profile> for separate profiles) and favorites.
  "harbor.customlists.v1",
  "harbor.mangalists.v1",
  // The TV channels someone made from their own titles, one key per profile.
  "harbor.own-channels.v1",
  "harbor.collections",
  "harbor.favorites.v1",
  "harbor.mangafav.v1",
  "harbor.radio.favorites.v1",
  "harbor.charfavorites.v1",
  // Local Continue Watching, the local files removed from the library and episodes hidden from a show.
  "harbor.localcw.v1",
  "harbor.localcw.private.v1",
  "harbor.library.local.removed.v1",
  "harbor.hiddenepisodes.v1",
  // Titles taken off Continue Watching, films marked as watched and shows to be reminded of.
  "harbor.cw.dismissed",
  "harbor.moviewatched.v1",
  "harbor.moviewatched.marks.v1",
  "harbor.reminders.v1",
  // The pictures each person chose for titles.
  "harbor.title-art.v1",
  // Your ratings (harbor.ratings.v1, harbor.ratings.<profile> for separate profiles) and their import receipts.
  "harbor.ratings",
  // Manga reading position per title and the chapters marked read, one key per profile.
  "harbor.mangaread.v1",
  "harbor.mangaread.chapters.v1",
  // Manga chapters finished per day.
  "harbor.mangaread.days.v1",
  // Bookmarks and annotations made in the manga and eBook readers.
  "harbor.mangabookmarks.v1",
  "harbor.ebook.bookmarks.v1",
  "harbor.ebook.annotations.v1",
  // Notes left in films and episodes, and those from friends.
  "harbor.friendnotes.v1",
  // Saved books, favorites and read later, your own details for them, and how far you are.
  "harbor.ebook.library.v1",
  "harbor.ebook.favorites.v1",
  "harbor.ebook.read-later.v1",
  "harbor.ebook.local-details.v1",
  "harbor.ebook.resume.v1",
  "harbor.ebook.progress.v1",
  // What the sync last agreed on goes with the lists it is about, or old lists look like new removals.
  "harbor.ebook.changes.v1",
  "harbor.books.known.v1",
  "harbor.books.place.v1",
  "harbor.seen.known.v1",
  "harbor.seen.shared.v1",
  // Saved games, keyed harbor.games.saved.v1:<profile>.
  "harbor.games.saved.v1",
  // Games library choices per profile: collections, Steam imports, pins and covers, custom games and notes.
  "harbor.games.collections.v1",
  "harbor.games.steam-imports.v1",
  "harbor.games.presentation.v1",
  "harbor.games.custom.v1",
  "harbor.games.notes.v1",
  // Installed addons (manifests slimmed), the disabled set and the display order.
  "harbor.installed-addons",
  "harbor.addons.disabled",
  // Accounts that were asked about being empty, so nobody is asked twice.
  "harbor.addons.empty-asked.v1",
  "harbor.addonOrder",
  // Live TV favorites, pinned channels and per-playlist group and country choices.
  "harbor.iptv.favorites.v2",
  "harbor.iptv.pins.v1",
  "harbor.iptv.groupPrefs.v1",
  "harbor.iptv.countryPrefs.v1",
  "harbor.iptv.hiddenChannels.v1",
  // Finished recordings. Playlists stay out: their addresses can hold a password.
  "harbor.dvr.finished.v1",
  // The leagues and teams you follow, sports reminders and streams attached to leagues or games.
  "harbor.sports.favourites.v1",
  "harbor.sports.reminders.v1",
  "harbor.sports.sources.v1",
  // Where kick-off is in the videos it was set for.
  "harbor.sports.video-sync.v1",
  // Esports teams you follow.
  "harbor.sports.esports-teams.v1",
  "harbor.sports.drivers.v1",
  // Twitch channels to be told about when they go live.
  "harbor.sports.live-alerts.v1",
  // Discovery queue saves and blocks (not the snoozes).
  "harbor.feed.saved",
  "harbor.feed.blocked",
  // Layout and presets: pinned catalogs, detail sections, subtitle presets, hover styles, music EQ.
  "harbor.pinnedcatalogs.v1",
  "harbor.detailLayout",
  // Episode heatmap preferences apply to every series and must survive app restarts.
  "harbor.episodeHeatmap",
  "harbor.sub.presets.v1",
  "harbor.custom-hover.v1",
  "harbor.music.listening-profiles.v1",
  // Home-server connections (tokens stay in secrets.json), auto-download series and kids' quiz stars.
  "harbor.media-server.connections.v1",
  "harbor.own-servers.v1",
  "harbor.auto-download.v1",
  "harbor.kids.learn.v1",
  // Which source filter counts for which child.
  "harbor.kids.source-filter.v1",
  // How manga is read: layouts and languages picked per title, and the reader's own choices.
  "harbor.bp.manga.v1",
  "harbor.manga.reader.v1",
  // Which title a manga place on the TV belongs to.
  "harbor.manga.listings.v1",
];

// Exact keys, not prefixes: the profile roster the per-profile keys belong to, who goes on from the lists that were shared, and the onboarding flags (not harbor.onboarding.bp).
const PROFILES_KEY = "harbor.profiles.v1";
const DURABLE_KEYS = [PROFILES_KEY, "harbor.onboarding", "harbor.own-lists.v1"];

// Set once this WebView profile has been reconciled with user-data.json; without it the file's keys are restored.
const MARKER_KEY = "harbor.durable-store.v1";
// Set while a file with the person's data could not be read. An app without anything ("empty") lets
// the file win at the next start; one that got only a part of it ("part") keeps what it has.
const UNREAD_KEY = "harbor.durable-store.unread";
const READ_AGAIN_MS = [200, 800];
const WRITE_DELAY_MS = 300;
// Some durable keys change on every autosave tick, so scheduled writes are spaced out; pagehide still flushes at once.
const MIN_WRITE_INTERVAL_MS = 10_000;
const RETRY_WRITE_MS = 30_000;

let available = false;
let loaded = false;
// The file has answered, or this app has none; and the app opened before that.
let answered = false;
let openedFirst = false;
let timer: ReturnType<typeof setTimeout> | null = null;
let writeChain: Promise<void> = Promise.resolve();
let lastWriteAt = -Infinity;
let lastContent: string | null = null;

export function isDurableKey(key: string): boolean {
  return (
    DURABLE_KEYS.includes(key) ||
    DURABLE_PREFIXES.some((p) => key === p || key.startsWith(`${p}.`) || key.startsWith(`${p}:`))
  );
}

function snapshot(): Record<string, string> {
  const out: Record<string, string> = {};
  for (let i = 0; i < localStorage.length; i += 1) {
    const key = localStorage.key(i);
    if (!key || !isDurableKey(key)) continue;
    const value = localStorage.getItem(key);
    if (value != null) out[key] = value;
  }
  return out;
}

async function writeSnapshot(): Promise<void> {
  if (!available) return;
  const content = JSON.stringify(snapshot());
  if (content === lastContent) return;
  lastWriteAt = Date.now();
  try {
    await invoke("user_data_write", { content });
    lastContent = content;
  } catch (error) {
    console.error("[durable-store] user_data_write failed", error);
    timer ??= setTimeout(() => {
      timer = null;
      void flushDurableStore();
    }, RETRY_WRITE_MS);
  }
}

/** Writes the durable keys to user-data.json now; writes run one at a time. */
export function flushDurableStore(): Promise<void> {
  if (timer != null) clearTimeout(timer);
  timer = null;
  writeChain = writeChain.then(writeSnapshot);
  return writeChain;
}

/** Schedules a write after durable keys changed in localStorage, including direct removals. */
export function syncDurableStore(): void {
  if (!available || timer != null) return;
  const delay = Math.max(WRITE_DELAY_MS, lastWriteAt + MIN_WRITE_INTERVAL_MS - Date.now());
  timer = setTimeout(() => {
    timer = null;
    void flushDurableStore();
  }, delay);
}

/** localStorage.setItem for a durable key; throws like setItem when storage refuses the value. */
export function durableSetItem(key: string, value: string): void {
  localStorage.setItem(key, value);
  syncDurableStore();
}

/** The data on this device was not read, so what the app holds now may not replace any of it. */
export const isUnread = (): boolean => localStorage.getItem(UNREAD_KEY) !== null;

/** Reads a file, and once more when that fails: right after a start it can be a short trouble. */
async function readFile(command: string): Promise<string | null> {
  for (const wait of READ_AGAIN_MS) {
    try {
      return await invoke<string | null>(command);
    } catch (error) {
      if (isMissing(error)) throw error;
      await new Promise((resolve) => setTimeout(resolve, wait));
    }
  }
  return await invoke<string | null>(command);
}

/** This app has no such file: the browser version, and the ones without Google's backup. */
const isMissing = (error: unknown): boolean =>
  !("__TAURI_INTERNALS__" in window) ||
  /(?:unexpected|unknown) command|command .*not found/i.test(String(error));

/** Leaves the files alone for this start and tries again at the next. */
async function leaveUnread(error: unknown): Promise<void> {
  available = false;
  console.error("[durable-store] the stored data could not be read and is left as it is", error);
  await markUnread();
}

async function markUnread(): Promise<void> {
  try {
    const how = localStorage.getItem(PROFILES_KEY) === null ? "empty" : "part";
    if (!isUnread()) localStorage.setItem(UNREAD_KEY, how);
    // What is missing now was not taken off, so the other devices must not hear that.
    (await import("@/lib/tv-link/cleared")).noteRestored();
  } catch {
    // Nothing can be written then, and nothing is lost either.
  }
}

/**
 * After Android gave an app back from the person's Google account, only the file google-backup.ts
 * writes is there. It goes into the empty storage before anything reads that.
 */
async function takeGoogleBackup(overOwn: boolean): Promise<void> {
  let raw: string | null = null;
  try {
    raw = await readFile("google_backup_read");
  } catch (error) {
    // Only Google TV has it.
    if (!isMissing(error)) throw error;
  }
  const held = readBag(raw);
  if (Object.keys(held).length === 0) return;
  const entries = Object.entries(held)
    .filter((entry): entry is [string, string] => typeof entry[1] === "string")
    .sort(([, a], [, b]) => a.length - b.length);
  // What is not in it was never taken off, so the other devices must not hear that.
  (await import("@/lib/tv-link/cleared")).noteRestored();
  for (const [key, text] of entries) {
    if (!key.startsWith("harbor.")) continue;
    if (!overOwn && localStorage.getItem(key) !== null) continue;
    try {
      localStorage.setItem(key, text);
    } catch (error) {
      console.warn(`[durable-store] no room for ${key}`, error);
    }
  }
}

/** A damaged file counts as empty; the app's own side keeps a copy of it. */
function readBag(raw: string | null): Record<string, unknown> {
  try {
    const parsed: unknown = raw ? JSON.parse(raw) : null;
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed))
      return parsed as Record<string, unknown>;
  } catch (error) {
    console.warn("[durable-store] a damaged file is kept beside a new one", error);
  }
  return {};
}

/**
 * The app opens although the file hasn't answered yet. Until it does, nothing is written over it,
 * and what it holds goes over what an empty app made meanwhile.
 */
export function openWithoutStore(): void {
  if (!loaded || answered) return;
  openedFirst = true;
  if (localStorage.getItem(PROFILES_KEY) === null) void markUnread();
}

/** Reconciles localStorage with user-data.json once at startup, before any reader runs. */
export async function loadDurableStore(): Promise<void> {
  if (loaded) return;
  loaded = true;
  // The first profile is made at the first start, so without it nothing is here yet.
  const empty = localStorage.getItem(PROFILES_KEY) === null;
  let raw: string | null = null;
  try {
    raw = await readFile("user_data_read");
  } catch (error) {
    answered = true;
    if (empty && !isMissing(error)) await leaveUnread(error);
    return;
  }
  const file = readBag(raw);
  const { noteRestored } = await import("@/lib/tv-link/cleared");
  // Not before this: until the last value is in, nothing else may run and save what is there.
  available = true;
  const overOwn = localStorage.getItem(UNREAD_KEY) === "empty";
  const before = openedFirst ? JSON.stringify(snapshot()) : "";
  try {
    const unread = isUnread();
    if (localStorage.getItem(MARKER_KEY) == null || unread) {
      // The profiles go first: without them nothing else in the file belongs to anybody.
      const { [PROFILES_KEY]: profiles, ...rest } = file;
      const held = Object.entries(rest).filter(
        (entry): entry is [string, string] =>
          isDurableKey(entry[0]) && typeof entry[1] === "string",
      );
      if (typeof profiles === "string") {
        if (overOwn || localStorage.getItem(PROFILES_KEY) == null)
          localStorage.setItem(PROFILES_KEY, profiles);
        if (overOwn) {
          for (const [key] of held) localStorage.removeItem(key);
          // If the storage gets full now, what the person changes until the next start counts.
          // An app that is open already still has its own profiles, so there the file wins again.
          if (!openedFirst) localStorage.setItem(UNREAD_KEY, "part");
        }
      }
      for (const [key, value] of held)
        if (overOwn || localStorage.getItem(key) == null) localStorage.setItem(key, value);
      // The other devices may have brought more meanwhile. It is not in the file, and not taken off.
      if (unread) noteRestored();
      if (raw === null) await takeGoogleBackup(overOwn);
      localStorage.setItem(MARKER_KEY, "1");
      localStorage.removeItem(UNREAD_KEY);
    }
  } catch (error) {
    answered = true;
    await leaveUnread(error);
    return;
  }
  answered = true;
  // The open app doesn't show what came late, and would save its own over it.
  if (openedFirst && JSON.stringify(snapshot()) !== before) {
    available = false;
    window.location.reload();
    return;
  }
  await flushDurableStore();
  window.addEventListener("pagehide", () => void flushDurableStore());
}
