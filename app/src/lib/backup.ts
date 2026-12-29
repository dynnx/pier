import { ARTWORK_KEY } from "./custom-artwork-data";
import {
  buildExtras,
  hasShortExtras,
  isStreamSignIn,
  keepStreamSignIns,
  readExtras,
  restoreExtras,
  type BackupExtras,
} from "./backup-extras";
import { deviceAccountsThatStay, otherAccount } from "./backup-own-accounts";
import { forChild, settingsForChild } from "./backup-for-child";
import { keepOwnText } from "./backup-own-entries";
import { joins, joinWithOwn } from "./backup-join";
import { addOwnLists, ownListOf, ownListText, shareOut } from "./backup-own-lists";
import { askForNewPins, leaveOutPins } from "./backup-pins";
import { settingsWithoutServerKey, takeOutServerKeys } from "./server-key";
import { keepAccounts, keepNuvioKids, nuvioStateName } from "./backup-people";
import { keepWhoIsOpen, keepWhoIsOpenOnNuvio, openIn } from "./backup-who-is-open";
import { type Gaps, withoutKeys, withOwnSettings } from "./backup-without-keys";
import {
  howItGoes,
  rememberSignInsToRepeat,
  SIGN_IN_KEYS,
  signInsIn,
  syncFor,
  withoutSignIns,
} from "./backup-sign-ins";
import { childIsOpen } from "./child-open";
import { customThemesForBackup, restoreCustomThemes } from "./custom-themes";
import { ownListsFrom, type Person, whoShared, whoShares } from "./feed/restore-shared";
import { allFontData, saveFontData } from "./font-storage";
import { musicListsForBackup, restoreMusicLists, takeMusicLists } from "@/lib/music/backup-lists";
import {
  hasSongsHere,
  musicLibrariesForBackup,
  musicOwner,
  musicOwners,
  nuvioLibrariesIn,
  readMusicLibraries,
  restoreMusicLibraries,
  type MusicLibraries,
} from "@/lib/music/backup-library";
import {
  FIRST_LIBRARY_KEY,
  firstLibraryOwner,
  NUVIO_LIBRARIES_KEY,
  sharedCameBack,
  usedPlaces,
} from "@/lib/music/first-library";
import { downloadText } from "@/lib/download-text";
import { isTakenOffKey } from "@/lib/taken-off";
import { CLEARED_KEY, noteRestored } from "@/lib/tv-link/cleared";
import { buildSyncBackup, type SyncBackup } from "@/lib/profile-sync/backup-payload";
import { loadBgImage, saveBgImage } from "@/lib/theme-storage";
import { readAllProfilesIdentity } from "@/lib/profiles";
import { activeProfileId } from "@/lib/active-profile-id";
import {
  flushSecrets,
  getAllSecrets,
  getSecret,
  IPTV_CREDENTIALS_KEY,
  isSecretKey,
  isSharedSignIn,
  secretKeyForProfile,
  secretOwner,
  setSecret,
  STREMIO_SESSION_SECRET_PREFIX,
} from "@/lib/secret-store";
import type { RestorePart } from "@/lib/restore-missing";
import { isPrunable, setItemWithRecovery } from "@/lib/storage-recovery";
import { flushDurableStore } from "@/lib/durable-store";
import { noteNewPeople, noteOwnLists, OWN_LISTS_KEY } from "@/lib/own-lists";
import { isSettingsBackupBlob, restoreSettingsBackup } from "@/lib/settings/backup-restore";
import { isSettingsSecretsKey } from "@/lib/settings/secret-fields";
import { HOME_ALLOWED_KEY } from "@/lib/player/home-allowed";
import { URL_SECRET_PLACEHOLDER, hasUrlSecrets as urlHasSecrets } from "@/lib/iptv/url-credentials";
import {
  localLibraryReady,
  localLibrarySaved,
  readLocalLibrary,
  restoreLocalLibrary,
} from "@/lib/local-library";

declare const __APP_VERSION__: string;

/**
 * Pier up to 1.6.0 reads only `OLD_FORMAT`. It would take the PINs, which a backup no longer holds
 * (BUG 71), away from the profiles; it refuses a file with any other mark before it writes anything.
 */
const FORMAT = "pier-backup";
const OLD_FORMAT = "harbor-backup";
const VERSION = 1;
const CUSTOM_THEMES_KEY = "harbor.custom-themes.v1";

export type BackupSectionKey =
  | "theme"
  | "homeLayout"
  | "settings"
  | "addons"
  | "profiles"
  | "sessions"
  | "watchlist"
  | "watchProgress"
  | "searchHistory"
  | "playerLayouts"
  | "feedDiscover"
  | "iptv"
  | "manga"
  | "miscState"
  | "other";

type BackupSection = {
  key: BackupSectionKey;
  /** English source strings; the UI passes them through t() for translation. */
  label: string;
  description: string;
  /** What to know before choosing it. */
  note?: string;
  /** Holds sign-ins and keys, so it is only in a backup when somebody asks for it. */
  warning?: boolean;
  patterns: string[];
};

/** How localStorage and secret keys map to user-facing export sections; the longest matching pattern wins. */
export const BACKUP_SECTIONS: readonly BackupSection[] = [
  {
    key: "sessions",
    label: "Sign-ins and keys",
    description: "Anyone with this file can use your accounts.",
    warning: true,
    patterns: SIGN_IN_KEYS,
  },
  {
    key: "theme",
    label: "Theme & backgrounds",
    description: "Your chosen theme, custom themes, uploaded fonts, and the background image.",
    patterns: [
      "harbor.theme",
      "harbor.custom-themes.v1",
      "harbor.theme-uploads.v1",
      "harbor.theme-unseen.v1",
      "harbor.opening.v1",
      "harbor.title-art.",
    ],
  },
  {
    key: "homeLayout",
    label: "Home layout",
    description: "Home and detail view layout, page rows, pinned catalogs, and scroll memory.",
    patterns: [
      "harbor.pageRows.",
      "harbor.pagecollrows.v1",
      "harbor.pinnedcatalogs.v1",
      "harbor.discover.libImported",
      "harbor.detailLayout",
      "harbor.library.tab",
      "harbor.scroll.v1",
    ],
  },
  {
    key: "settings",
    label: "Settings",
    description: "App settings and preferences, including parental controls.",
    patterns: ["harbor.settings", "harbor.settingsNew.v1", "harbor.parental"],
  },
  {
    key: "addons",
    label: "Addons",
    description: "Your installed addons, their order, and which ones are disabled.",
    note: "An addon's address can hold a login.",
    patterns: [
      "harbor.installed-addons",
      "harbor.addons.",
      "harbor.addonOrder",
      "harbor.addonOrderBackups",
      "harbor.sa.v1.",
    ],
  },
  {
    key: "profiles",
    label: "Profiles",
    description: "Your profiles, the active profile, and the profile picker.",
    note: "PINs aren't in this file. On a new device, set them again.",
    patterns: ["harbor.profiles.v1", "harbor.profile.lastSelectAt", "harbor.pickerShown"],
  },
  {
    key: "watchlist",
    label: "Watchlist & favorites",
    description: "Your watchlist, local library, custom lists, collections, and favorites.",
    patterns: [
      "harbor.watchlist.",
      "harbor.localwatchlist.",
      "harbor.localcw.",
      "harbor.favorites.",
      "harbor.charfavorites.",
      "harbor.library.local.v1",
      "harbor.library.local.removed.v1",
      "harbor.customlists",
      "harbor.collections",
      "harbor.radio.",
    ],
  },
  {
    key: "watchProgress",
    label: "Watch progress & history",
    description: "Resume positions, watched flags, playback history, and manual watch marks.",
    patterns: [
      "harbor.resume",
      "harbor.watchedFlag.v1",
      "harbor.watchedby.v1",
      "harbor.watchevents.v1",
      "harbor.moviewatched.v1",
      "harbor.manualwatched",
      "harbor.manualunwatched",
      "harbor.hiddenepisodes.v1",
      "harbor.lastseason.v1",
      "harbor.playback-history.v1",
    ],
  },
  {
    key: "searchHistory",
    label: "Search history",
    description: "Your recent search queries.",
    patterns: ["harbor.search.recent"],
  },
  {
    key: "playerLayouts",
    label: "Player layouts & prefs",
    description: "Player UI layout, volume, subtitle presets, and player preferences.",
    patterns: ["harbor.player.", "harbor.sub.presets.v1"],
  },
  {
    key: "iptv",
    label: "Live TV",
    description: "M3U URLs, favorites, the EPG guide style, and stats.",
    note: "A playlist's address can hold a login.",
    patterns: ["harbor.iptv.", "harbor.guide.style"],
  },
  {
    key: "feedDiscover",
    label: "Feed & Discover",
    description: "Feed preferences and Discover row state.",
    patterns: ["harbor.feed", "harbor.discover.", "harbor.taste."],
  },
  {
    key: "manga",
    label: "Manga",
    description: "Manga library, reading progress, favorites, bookmarks, and reader prefs.",
    patterns: [
      "harbor.manga.",
      "harbor.mangaread.",
      "harbor.mangafav.",
      "harbor.mangabookmarks.",
      "harbor.bp.manga.",
    ],
  },
  {
    key: "miscState",
    label: "Onboarding & interface state",
    description:
      "Onboarding flags, dismissed tips, reminders, the discovery queue, and watch party name.",
    patterns: [
      "harbor.onboarding",
      "harbor.hero-muted.v1",
      "harbor.hero-known-audio.v1",
      "harbor.surprise.recent.v1",
      "harbor.voyage.v1",
      "harbor.reminders.",
      "harbor.auto-download.v1",
      "harbor.queue.",
      "harbor.custom-hover.v1",
      "harbor.awardpacks.v1",
      "harbor.cw.dismissed",
      "harbor.advisory.ignored",
      "harbor.calendar.filtersOpen",
      "harbor.multiview.",
      "harbor.memoryHud.open",
      "harbor.webhook.lastTick",
      "harbor.relayBannerDismissed",
      "harbor.presence.status",
      "harbor.kids.learn.v1",
      "harbor.avatar-synced.",
      "harbor.libraryNameRepair.v1.",
      "harbor.together.name",
      "harbor.together.followHostExit",
    ],
  },
  {
    key: "other",
    label: "Cached lookups & misc",
    description: "Recomputable caches like IMDb/TMDB ID maps and award data, plus small UI flags.",
    patterns: [],
  },
];

/** What a backup holds unless somebody chooses otherwise. */
export const USUAL_SECTIONS: readonly BackupSectionKey[] = BACKUP_SECTIONS.filter(
  (section) => !section.warning,
).map((section) => section.key);

/** What a backup on someone's phone holds: the file travels over Wi-Fi as it is, so no keys. */
const PHONE_SECTIONS: BackupSectionKey[] = [
  "theme",
  "homeLayout",
  "settings",
  "profiles",
  "watchlist",
  "watchProgress",
  "playerLayouts",
  "feedDiscover",
  "iptv",
  "manga",
  "other",
];

/**
 * The largest file a phone is given, and the largest one that is taken back. One uploaded font may
 * be 32 MB, which is 43 as text; the rest is for everything else.
 */
export const PHONE_FILE_MAX = 64 * 1024 * 1024;

const bytesOf = (text: string): number =>
  // Pictures and fonts are plain letters already; the rest is written out to be counted.
  /^data:[\w/+.;=-]*;base64,/.test(text)
    ? text.length + 2
    : new TextEncoder().encode(JSON.stringify(text)).length;

const leftOutForSize = new WeakSet<Backup>();

/** Whether something stayed out of this backup, made just now, because of its size. */
export const hasLeftOutForSize = (backup: Backup): boolean =>
  leftOutForSize.has(backup) || hasShortExtras(backup.extras);

/** What can be saved has to come back, so a picture or font that no longer fits stays here. */
function fitForPhone(backup: Backup): void {
  const { bgImages = {}, fonts = {}, ...rest } = backup;
  let size = new TextEncoder().encode(JSON.stringify(rest)).length + 40;
  for (const large of [bgImages, fonts]) {
    const smallFirst = Object.entries(large).sort(([, a], [, b]) => a.length - b.length);
    for (const [id, text] of smallFirst) {
      const more = bytesOf(id) + bytesOf(text) + 2;
      if (size + more <= PHONE_FILE_MAX) size += more;
      else {
        delete large[id];
        leftOutForSize.add(backup);
        console.warn(`[backup] ${id} is too big to go along to the phone`);
      }
    }
  }
}

export async function buildPhoneBackup(): Promise<Backup> {
  const backup = await buildBackup(PHONE_SECTIONS);
  // Narrower than a file that stays with its owner: only what is listed.
  backup.data = withoutKeys(backup.data, backup.gaps);
  backup.withoutKeys = true;
  for (const [id, image] of Object.entries(backup.bgImages ?? {}))
    if (!image.startsWith("data:")) delete backup.bgImages![id];
  // The copy of the account's own records holds the add-ons, and so their keys.
  delete backup.sync;
  // Too much to send, and an extension can be told a password.
  delete backup.extras;
  fitForPhone(backup);
  return backup;
}

export const ALL_SECTION_KEYS: readonly BackupSectionKey[] = BACKUP_SECTIONS.map((s) => s.key);

export function isSectionKey(value: unknown): value is BackupSectionKey {
  return typeof value === "string" && (ALL_SECTION_KEYS as readonly string[]).includes(value);
}

/** The section a localStorage or secret key belongs to; "other" is the catch-all. */
export function sectionOf(key: string): BackupSectionKey {
  if (isSecretKey(key)) return "sessions";
  let best: BackupSectionKey = "other";
  let bestLength = 0;
  for (const section of BACKUP_SECTIONS) {
    for (const p of section.patterns) {
      if (p.length > bestLength && key.startsWith(p)) {
        best = section.key;
        bestLength = p.length;
      }
    }
  }
  return best;
}

export function backupSectionLabel(key: BackupSectionKey): string {
  return BACKUP_SECTIONS.find((s) => s.key === key)?.label ?? "Cached lookups & misc";
}

export function backupSectionNote(key: BackupSectionKey): string | undefined {
  return BACKUP_SECTIONS.find((s) => s.key === key)?.note;
}

export function backupSectionDescription(key: BackupSectionKey): string {
  return BACKUP_SECTIONS.find((s) => s.key === key)?.description ?? "";
}

export type UnreadPart = "themes" | "music";

export type Backup = {
  format: string;
  version: number;
  app: string;
  exportedAt: string;
  data: Record<string, string>;
  /** Which sections this backup contains. Absent on legacy files (= everything). */
  sections?: BackupSectionKey[];
  /** Made without keys and sign-ins, so it says nothing about the ones on a device. */
  withoutKeys?: true;
  /** What could not be read when it was made, so that some of it may be missing. */
  unread?: UnreadPart[];
  /** Some songs are not in it: the address they play from holds a key. */
  songsLeftOut?: true;
  /** By name, the sign-ins and keys that were there but are not in the file. */
  leftOut?: string[];
  /** Who was there, when the list of profiles is not in it. */
  people?: Person[];
  /** The same out of 1.5.1 and 1.6.1, which say no more than the ids. */
  who?: string[];
  /** Whose part this is, once it was chosen. Never in a file. */
  chosen?: string;
  /** Where it left something out: this device keeps its own there. */
  gaps?: Gaps;
  bgImages?: Record<string, string>;
  /** Uploaded fonts by id, as data URLs. */
  fonts?: Record<string, string>;
  /** Own artwork, avatar packs and extensions. */
  extras?: BackupExtras;
  /** Liked songs, songs played last and own playlists, by profile. */
  music?: MusicLibraries;
  /** @deprecated legacy single-image field from before per-profile backgrounds; still read on restore */
  bgImage?: string | null;
  /**
   * A resolved snapshot of everything account sync owns, so the server side never
   * becomes the only copy of a household's customisation. That is the standing wound on
   * the :8799 community sync service and it must not repeat here with higher stakes.
   */
  sync?: SyncBackup;
};

export function isPortable(key: string): boolean {
  if (!key.startsWith("harbor.")) return false;
  // Update enrollment and staged-install state belong to this installation.
  if (key.startsWith("harbor.update.")) return false;
  // Whether this device has read its own files: elsewhere that would put old data over new.
  if (key.startsWith("harbor.durable-store.") || key === "harbor.settings-file.wins") return false;
  if (key === "harbor.auth" || key.startsWith("harbor.auth.")) return false;
  if (key.startsWith(`${STREMIO_SESSION_SECRET_PREFIX}.`)) return false;
  // What waits for Stremio, each with the key of its account.
  if (key === "harbor.stremio.write-queue.v1") return false;
  if (key === "harbor.together.clientId") return false;
  // What add-ons found when they were tested from here.
  if (key === "harbor.addon-tests.v1") return false;
  // What was here before a shared setup was taken: elsewhere or later it would undo something else.
  if (key.startsWith("harbor.setup.before.")) return false;
  // Who was on this device when the shared lists became everybody's own.
  if (key === OWN_LISTS_KEY) return false;
  // Says when lists here were emptied, which means nothing on another device or at another time.
  if (key === CLEARED_KEY || isTakenOffKey(key)) return false;
  // Proves this device, and only this one, to the iPhones it was paired with.
  if (key === "harbor.tvlink.identity.v1" || key.startsWith("harbor.tvlink.vault.v1."))
    return false;
  // The same the other way round: what lets this device play on other Harbors.
  if (key === "harbor.tvlink.harbors.v1") return false;
  // Who this device is on the network, and who may control it. Two devices with one id hide from each other.
  if (key === "harbor.tvlink.id" || key === "harbor.tvlink.devices.v1") return false;
  // What the storage of this device is called, and what was installed in it.
  if (key === "harbor.tvlink.storage.v1" || key === "harbor.tvlink.extensions.v1") return false;
  // Only says which picture was chosen, so it goes with the picture itself, in `extras`.
  if (key === ARTWORK_KEY) return false;
  // This device's own sign-in to GitHub, and which of its profiles is which there.
  if (key.startsWith("harbor.github.")) return false;
  // Whose words this device's main Subling store holds. The store itself is not in a backup.
  if (key === "harbor.subling.link.v1") return false;
  // The same for the songs of this device.
  if (key === FIRST_LIBRARY_KEY || key === NUVIO_LIBRARIES_KEY) return false;
  // A PIN as it was typed, kept only so that it can go sealed to this person's other devices.
  if (key.startsWith("harbor.pin.v1.")) return false;
  // Wrong PINs tried on this device: a restore must neither end a wait here nor bring one along.
  if (key === "harbor.pin.tries.v1") return false;
  // The PIN of a grown-up who is gone here. A backup would bring it to a device they never used.
  if (key.startsWith("harbor.profiles.pin-kept.v1")) return false;
  // What a handover that failed here still has to give back; elsewhere or later it would undo others.
  if (key.startsWith("harbor.nuvio.handover.")) return false;
  // What a child watched here today: a restore gives no time back.
  if (key.startsWith("harbor.curfew.")) return false;
  // A film on another screen in this house, for the daily limit.
  if (key === "harbor.cast.time.v1") return false;
  // Devices in this home that videos may lead to. Elsewhere the same address is something else.
  if (key === HOME_ALLOWED_KEY) return false;
  // A link back to a watch party on this device, not something to restore elsewhere.
  if (key === "harbor.together.lastRoom") return false;
  return true;
}

/**
 * What this device and the others last told each other. Older versions need it back with the lists,
 * so it is in the file. Here it stays as it is, or what came back would look long known.
 */
export const isSyncBook = (key: string): boolean =>
  /^harbor\.(tvlink\.sync|seen\.known|own\.known|own\.gone|books\.known)\.v1(\.|$)/.test(key);
function everythingHere(): Record<string, string> {
  const all = getAllSecrets();
  for (let i = 0; i < localStorage.length; i++) {
    const key = localStorage.key(i);
    if (key) all[key] ??= localStorage.getItem(key) ?? "";
  }
  return all;
}

/** Xtream, or a typed address with a login in it. */
function needsLogin(playlist: unknown): boolean {
  const held = playlist as { kind?: string; url?: unknown; epgUrl?: unknown } | null;
  const secret = (url: unknown) =>
    typeof url === "string" && (urlHasSecrets(url) || url.includes(URL_SECRET_PLACEHOLDER));
  return held?.kind === "xtream" || secret(held?.url) || secret(held?.epgUrl);
}

/** A file to take along: it holds no PINs, and only a Pier that knows that opens it. */
export const buildBackup = (selected?: BackupSectionKey[]): Promise<Backup> => build(selected);

/**
 * The copy made before an update goes back to an older Pier, which knows only the old mark and would
 * take the PINs away if they were missing. So it holds them, and must never leave this device.
 */
export const buildCopyBeforeUpdate = (): Promise<Backup> => build(undefined, true);

async function build(selected?: BackupSectionKey[], staysHere = false): Promise<Backup> {
  const sectionSet = selected && selected.length > 0 ? new Set<BackupSectionKey>(selected) : null;
  const data: Record<string, string> = {};
  for (let i = 0; i < localStorage.length; i++) {
    const key = localStorage.key(i);
    if (!key || !isPortable(key)) continue;
    if (sectionSet && !sectionSet.has(sectionOf(key))) continue;
    const value = localStorage.getItem(key);
    if (value != null) data[key] = value;
  }
  for (const [key, value] of Object.entries(getAllSecrets())) {
    if (!isPortable(key)) continue;
    if (sectionSet && !sectionSet.has(sectionOf(key))) continue;
    if (data[key] == null) data[key] = value;
  }
  const wants = (key: BackupSectionKey) => !sectionSet || sectionSet.has(key);
  // Logins belong to playlists: without those they would take the place of the ones over there.
  if (!wants("iptv")) delete data[IPTV_CREDENTIALS_KEY];
  if (!sectionSet || sectionSet.has("watchlist")) {
    await localLibraryReady();
    data["harbor.library.local.v1"] = JSON.stringify(readLocalLibrary());
  }
  leaveOutDeletedProfiles(data);
  if (!staysHere) {
    leaveOutPins(data, PROFILES_STATE_KEY);
    const settings = Object.keys(data).filter(isSettingsBackupBlob);
    // The settings of this device tell the key also when they stay out of this backup.
    const here = Object.entries(everythingHere()).filter(([key]) => isSettingsBackupBlob(key));
    for (const key of settings) data[key] = settingsWithoutServerKey(data[key]);
    takeOutServerKeys(
      data,
      here.map(([, raw]) => raw),
    );
  }
  leaveOutDamagedHistory(data);
  normalizeMangaHistory(data);
  // Without the sign-ins, playlists that need a login (Xtream or a redacted typed URL) are left out entirely.
  if (sectionSet?.has("iptv") && !sectionSet.has("sessions")) {
    const raw = data["harbor.iptv.playlists.v1"];
    if (raw != null) {
      try {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) {
          const filtered = parsed.filter((playlist) => !needsLogin(playlist));
          if (filtered.length === 0) {
            delete data["harbor.iptv.playlists.v1"];
          } else {
            data["harbor.iptv.playlists.v1"] = JSON.stringify(filtered);
          }
        }
      } catch {
        /* leave malformed playlists data untouched */
      }
    }
  }
  const includeBg = !sectionSet || sectionSet.has("theme");
  const bgImages: Record<string, string> = {};
  const unread: UnreadPart[] = [];
  if (includeBg) {
    for (const { id } of readAllProfilesIdentity()) {
      const image = await loadBgImage(id);
      if (image) bgImages[id] = image;
    }
    const themes = await customThemesForBackup();
    if (themes.text) data[CUSTOM_THEMES_KEY] = themes.text;
    if (themes.unread) unread.push("themes");
  }
  // The settings hold the list of fonts, so they need the files as well.
  const { fonts, tooBig } =
    includeBg || sectionSet.has("settings") ? await fontsForBackup() : { fonts: {}, tooBig: false };
  let music: MusicLibraries = {};
  let songsLeftOut = false;
  if (wants("other")) {
    addOwnLists(data);
    const lists = await musicListsForBackup();
    Object.assign(data, lists.data);
    const own = await musicLibrariesForBackup();
    music = own.libraries;
    songsLeftOut = own.songsLeftOut;
    if (lists.unread || own.unread) unread.push("music");
  }
  const extras = await buildExtras({
    artwork: includeBg,
    avatars: wants("profiles"),
    reading: wants("manga"),
    watching: wants("addons"),
    signIns: wants("sessions"),
  });
  const gaps: Gaps = {};
  const bare = sectionSet && !sectionSet.has("sessions") ? sectionSet : null;
  // A picture from a site can be one with a key in its address.
  if (bare)
    for (const [id, image] of Object.entries(bgImages))
      if (!image.startsWith("data:")) delete bgImages[id];
  const backup: Backup = {
    format: staysHere ? OLD_FORMAT : FORMAT,
    version: VERSION,
    app: typeof __APP_VERSION__ === "string" ? __APP_VERSION__ : "dev",
    exportedAt: new Date().toISOString(),
    data: bare ? withoutSignIns(data, bare, sectionOf, gaps) : data,
    ...(bare ? { withoutKeys: true as const, gaps, leftOut: signInsIn(everythingHere()) } : {}),
    sync: syncFor(buildSyncBackup(), wants),
    sections: sectionSet
      ? (ALL_SECTION_KEYS.filter((k) => sectionSet.has(k)) as BackupSectionKey[])
      : [...ALL_SECTION_KEYS],
    ...(Object.keys(bgImages).length > 0 ? { bgImages } : {}),
    ...(Object.keys(fonts).length > 0 ? { fonts } : {}),
    ...(extras ? { extras } : {}),
    ...(Object.keys(music).length > 0 ? { music } : {}),
    ...(unread.length > 0 ? { unread } : {}),
    ...(songsLeftOut ? { songsLeftOut } : {}),
    // Somebody with nothing in these parts is told apart from somebody who was never there.
    ...(!wants("profiles") ? { people: whoShares() } : {}),
  };
  if (tooBig) leftOutForSize.add(backup);
  return backup;
}

/** One font may be 32 MB; past this the file would get too big to write and open again. */
const FONTS_LIMIT = 64 * 1024 * 1024;
const FONT_DATA_RE = /^data:[\w/+.;=-]*,[A-Za-z0-9+/=]+$/;

async function fontsForBackup(): Promise<{ fonts: Record<string, string>; tooBig: boolean }> {
  const fonts: Record<string, string> = {};
  let tooBig = false;
  if (typeof indexedDB === "undefined") return { fonts, tooBig };
  try {
    let size = 0;
    const smallFirst = Object.entries(await allFontData()).sort(
      ([, a], [, b]) => a.length - b.length,
    );
    for (const [id, font] of smallFirst) {
      size += font.length;
      if (size <= FONTS_LIMIT) fonts[id] = font;
      else {
        tooBig = true;
        console.warn(`[backup] font ${id} is too big to go along`);
      }
    }
  } catch (error) {
    console.warn("[backup] the uploaded fonts could not be read", error);
  }
  return { fonts, tooBig };
}

export type SavedBackup = { backup: Backup; bytes: number };

/** The backup that was saved, or null when no file was made. */
export async function downloadBackup(selected?: BackupSectionKey[]): Promise<SavedBackup | null> {
  const backup = await buildBackup(selected);
  const text = JSON.stringify(backup, null, 2);
  const stamp = new Date().toISOString().slice(0, 10);
  const name = `harbor-backup-${stamp}.harbx`;
  // Without "throw" a full disk would count as saved, with no file anywhere.
  const saved = await downloadText(name, text, ["harbx"], "Pier backup", {
    nativeFailure: "throw",
  });
  return saved ? { backup, bytes: new Blob([text]).size } : null;
}

/**
 * Opens the native picker and returns the backup file's text, or null when the
 * user cancels. The web `<input type="file">` builds its filter from known MIME
 * types, which hides `.harbx` files in the Linux file chooser, so restoring must
 * use the native dialog with an extension filter.
 */
export async function pickBackupFile(): Promise<string | null> {
  const { open } = await import("@tauri-apps/plugin-dialog");
  const path = await open({
    multiple: false,
    directory: false,
    filters: [{ name: "Pier backup", extensions: ["harbx", "json"] }],
  });
  if (typeof path !== "string") return null;
  const { readTextFile } = await import("@tauri-apps/plugin-fs");
  return readTextFile(path);
}

export type BackupValidationError =
  | "That file is not valid JSON."
  | "Unrecognized file."
  | "This is not a Pier backup file."
  | "This backup has no data in it."
  | "This backup contained nothing restorable.";

export type ParsedBackup =
  | { ok: true; backup: Backup }
  | { ok: false; error: BackupValidationError };

export function parseBackup(text: string): ParsedBackup {
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    return { ok: false, error: "That file is not valid JSON." };
  }
  if (!json || typeof json !== "object") {
    return { ok: false, error: "Unrecognized file." };
  }
  const b = json as Partial<Backup>;
  if (b.format !== FORMAT && b.format !== OLD_FORMAT) {
    return { ok: false, error: "This is not a Pier backup file." };
  }
  if (!b.data || typeof b.data !== "object") {
    return { ok: false, error: "This backup has no data in it." };
  }
  const data: Record<string, string> = {};
  for (const [k, v] of Object.entries(b.data)) {
    if (typeof v === "string" && isPortable(k)) data[k] = v;
  }
  const extras = readExtras(b.extras);
  const music = readMusicLibraries(b.music);
  if (Object.keys(data).length === 0 && !extras && !music) {
    return { ok: false, error: "This backup contained nothing restorable." };
  }
  // Xtream logins were a choice of their own once.
  const named = (name: unknown) => (name === "iptvCredentials" ? "sessions" : name);
  const sections = Array.isArray(b.sections)
    ? [...new Set(b.sections.map(named).filter(isSectionKey))]
    : undefined;
  const bgImages: Record<string, string> = {};
  if (b.bgImages && typeof b.bgImages === "object") {
    for (const [id, value] of Object.entries(b.bgImages)) {
      if (typeof value === "string") bgImages[id] = value;
    }
  }
  const fonts: Record<string, string> = {};
  if (b.fonts && typeof b.fonts === "object") {
    for (const [id, value] of Object.entries(b.fonts)) {
      if (typeof value === "string" && FONT_DATA_RE.test(value)) fonts[id] = value;
    }
  }
  const gaps: Gaps = {};
  for (const [key, paths] of Object.entries(b.gaps ?? {}))
    if (Array.isArray(paths)) gaps[key] = paths.filter(Array.isArray);
  return {
    ok: true,
    backup: {
      format: FORMAT,
      version: typeof b.version === "number" ? b.version : VERSION,
      app: typeof b.app === "string" ? b.app : "unknown",
      exportedAt: typeof b.exportedAt === "string" ? b.exportedAt : "",
      data,
      ...(sections && sections.length > 0 ? { sections } : {}),
      ...(b.withoutKeys === true ? { withoutKeys: true as const, gaps } : {}),
      ...(b.people ? { people: whoShared(b.people) } : {}),
      ...(Array.isArray(b.who)
        ? { who: b.who.filter((id) => typeof id === "string").slice(0, 200) }
        : {}),
      ...(Array.isArray(b.leftOut)
        ? { leftOut: b.leftOut.filter((name) => typeof name === "string").slice(0, 60) }
        : {}),
      ...(Object.keys(bgImages).length > 0 ? { bgImages } : {}),
      ...(Object.keys(fonts).length > 0 ? { fonts } : {}),
      ...(extras ? { extras } : {}),
      ...(music ? { music } : {}),
      ...(typeof b.bgImage === "string" || b.bgImage === null ? { bgImage: b.bgImage } : {}),
    },
  };
}

/** How many entries a restore on this device brings back. */
export function backupKeyCount(backup: Backup): number {
  const roster = backup.data[PROFILES_STATE_KEY];
  const music = backup.music ?? {};
  const onNuvio = Object.keys(nuvioLibrariesIn(music)).length;
  if (roster != null) {
    const { data } = shareOut(backup, (key) => key, listPeopleOf(roster));
    const keys = Object.keys(data).filter((key) => !isSyncBook(key));
    return profileIds(roster) ? keys.length + musicOwners(music).size + onNuvio : 0;
  }
  const places = placesFor(backup);
  if (!places) return 0;
  const { data } = shareOut(backup, (key) => placeOf(key, places), listPeopleHere(places));
  const settings = Object.keys(settingsToRestore(backup.data, places)).filter(isSettingsBackupBlob);
  const rest = Object.fromEntries(
    Object.entries(data).filter(([key]) => !isSyncBook(key) && !isSettingsBackupBlob(key)),
  );
  const stays = staysOwn(places);
  const placed = Object.keys(placeEntries(rest, places)).filter(
    (key) => !stays(key) || joins(key) || ownText(key) === null,
  );
  const libraryPlace = musicPlaces(music, places);
  const libraries = [...musicOwners(music)].filter((id) => libraryPlace(id) !== null);
  return settings.length + placed.length + libraries.length + onNuvio;
}

/**
 * Sections this backup actually restores. Legacy files without a sections
 * field restore everything, which keeps old backups working unchanged.
 */
export function backupSections(backup: Backup): BackupSectionKey[] {
  return backup.sections && backup.sections.length > 0 ? backup.sections : [...ALL_SECTION_KEYS];
}

/**
 * Final-segment shape of a stored profile id: the fallback "default", or a
 * generated id like "p_mqxx2agk_ez1zro" (see createProfile in profiles.tsx).
 */
const PROFILE_ID_RE = /^(?:default|p_[a-z0-9]+_[a-z0-9]+)$/;
const PROFILES_STATE_KEY = "harbor.profiles.v1";

// Backups use the original portable history format, not internal bucket keys.
// Flatten before retargeting, including backups produced by earlier builds.
const MANGA_HISTORY_BASE =
  /^harbor\.mangaread\.(?:chapters\.)?v1\.(?:default|p_[a-z0-9]+_[a-z0-9]+)$/;
const MANGA_HISTORY_BUCKET =
  /^(harbor\.mangaread\.(?:chapters\.)?v1\.(?:default|p_[a-z0-9]+_[a-z0-9]+))\.bucket\.([0-9]+)$/;
/** One part that can't be read must not keep a person from backing up all the rest. */
function leaveOutDamagedHistory(data: Record<string, string>): void {
  for (const [key, value] of Object.entries(data)) {
    const base = MANGA_HISTORY_BUCKET.exec(key)?.[1];
    if (!base) continue;
    const read = base.startsWith("harbor.mangaread.chapters.");
    try {
      const shard: unknown = JSON.parse(value);
      if (!!shard && typeof shard === "object" && Array.isArray(shard) === !read) continue;
    } catch {
      // Left out below.
    }
    data[key] = read ? "{}" : "[]";
  }
}

function normalizeMangaHistory(data: Record<string, string>): void {
  for (const [base, value] of Object.entries(data)) {
    if (!MANGA_HISTORY_BASE.test(base) || value !== '{"sharded":1}') continue;
    const read = base.startsWith("harbor.mangaread.chapters.");
    const progress: unknown[] = [];
    const chapters: Record<string, unknown> = Object.create(null);
    for (let i = 0; i < 32; i++) {
      const raw = data[`${base}.bucket.${i}`];
      // Do not replace a destination history with an incomplete backup.
      if (raw == null) throw new Error(`Incomplete manga history backup: ${base}`);
      const shard: unknown = JSON.parse(raw);
      if (read) {
        if (!shard || typeof shard !== "object" || Array.isArray(shard))
          throw new Error(`Invalid manga history bucket: ${base}`);
        Object.assign(chapters, shard);
      } else {
        if (!Array.isArray(shard)) throw new Error(`Invalid manga progress bucket: ${base}`);
        for (const entry of shard) progress.push(entry);
      }
    }
    // The legacy array is ordered by most recent reading activity.
    progress.sort((a, b) => {
      const updatedAt = (entry: unknown) =>
        Number((entry as { updatedAt?: number } | null)?.updatedAt) || 0;
      return updatedAt(b) - updatedAt(a);
    });
    data[base] = JSON.stringify(read ? chapters : progress);
  }
  // Ignore obsolete or interrupted migration shards when the base is legacy.
  for (const key of Object.keys(data)) if (MANGA_HISTORY_BUCKET.test(key)) delete data[key];
}

function profileSuffixOf(key: string): string | null {
  const dot = key.lastIndexOf(".");
  if (dot < 0) return null;
  const id = key.slice(dot + 1);
  return PROFILE_ID_RE.test(id) ? id : null;
}

/** Older versions kept these without a profile id. */
const BARE_BASES = new Set([
  "harbor.watchlist.v1",
  "harbor.watchlist.aggregate.v1",
  "harbor.search.recent",
]);
const PERSON_IN_KEY = /(?<=[.:])p_[a-z0-9]+_[a-z0-9]+(?=$|[.:@])/;

/** Whose entry this is: a profile id, "default" for before there were profiles, or null. */
const ownerOf = (key: string): string | null =>
  PERSON_IN_KEY.exec(key)?.[0] ?? profileSuffixOf(key);

/**
 * Where a file without a list of profiles puts what belongs to one person. `only` is set when
 * nobody in the file is on this device: that one person's entries are then added to `open`.
 */
type Places = {
  here: ReadonlySet<string>;
  open: string;
  only: string | null;
  /** The file names people, and none of them is here. */
  strangers: boolean;
  add: boolean;
};

/** The ids in a list of profiles, or null when it can't be read in full. */
function profileIds(text: string | null | undefined): Set<string> | null {
  try {
    const list: unknown = JSON.parse(text ?? "null")?.profiles;
    if (!Array.isArray(list) || list.length === 0) return null;
    const ids = list.map((person) => person?.id);
    return ids.every((id) => typeof id === "string" && id !== "") ? new Set(ids) : null;
  } catch {
    return null;
  }
}

type ListPerson = { id: string; kid?: unknown };
const listPeople = (roster: string | null | undefined): ListPerson[] =>
  profileIds(roster) ? (JSON.parse(roster!) as { profiles: ListPerson[] }).profiles : [];

/** The people of a file. Who is a child here stays one, whatever the file says. */
function listPeopleOf(roster: string | undefined): ListPerson[] {
  const here = new Map(
    listPeople(localStorage.getItem(PROFILES_STATE_KEY)).map((person) => [person.id, person]),
  );
  return listPeople(roster).map((person) => here.get(person.id) ?? person);
}

/** Who gets the lists of a file without profiles that were everybody's. */
function listPeopleHere(places: Places): ListPerson[] {
  const here = listPeople(localStorage.getItem(PROFILES_STATE_KEY));
  if (here.length === 0) return [{ id: places.open }];
  return places.strangers ? here.filter(({ id }) => id === places.open) : here;
}

const profilesHere = () => profileIds(localStorage.getItem(PROFILES_STATE_KEY));

/** A deleted profile leaves things behind, which would make it a person of the file. */
function leaveOutDeletedProfiles(data: Record<string, string>): void {
  const here = profilesHere();
  // Not knowing who is here is no reason to leave anybody out.
  if (!here) return;
  here.add("default").add(activeProfileId());
  for (const key of Object.keys(data)) {
    const owner = ownerOf(key);
    if (owner !== null && !here.has(owner)) delete data[key];
  }
}

const holdsSomething = (value: string) => !["", "null", "[]", "{}"].includes(value.trim());

/** Null when the file holds several people and none of them is here. */
function placesFor(backup: Backup): Places | null {
  const { data, people = [], who = [], chosen } = backup;
  // Service sign-ins are for the whole device, whoever made them.
  const all = Object.entries(data).filter(
    ([key]) => ownerOf(key) && !isSecretKey(key) && !isSyncBook(key),
  );
  const holding = all.filter(([, value]) => holdsSomething(value));
  const open = activeProfileId();
  const here = (profilesHere() ?? new Set<string>()).add(open);
  if (chosen) return { here, open, only: chosen, strangers: true, add: true };
  // Someone here who is in the file gets nobody else's, also with nothing but an empty list in it.
  const known =
    holding.some(([key]) => here.has(ownerOf(key)!)) ||
    all.some(([key]) => ownerOf(key) !== "default" && here.has(ownerOf(key)!)) ||
    [...people.map(({ id }) => id), ...who].some((id) => here.has(id));
  if (known) return { here, open, only: null, strangers: false, add: false };
  // Their books and music are also in the file as one list of all of them, for who isn't here.
  const owned = holding.filter(([key]) => !ownListOf(key));
  // A deleted profile can leave small things behind, which make nobody a person of this file.
  const real = owned.filter(([key]) => sectionOf(key) !== "other");
  const theirs = [real, owned, all].find((entries) => entries.length > 0) ?? [];
  const ids = new Set(theirs.map(([key]) => ownerOf(key)!));
  ids.delete("default");
  // Known only by a sign-in, songs or a picture: they get those, and the lists of others stay out.
  if (ids.size > 0 && signedOwners(backup).some((id) => here.has(id)))
    return { here, open, only: null, strangers: false, add: real.length === 0 };
  // Several people with nothing but empty lists: there is nothing to bring back or to mix up.
  if (ids.size > 1 && owned.length > 0) return null;
  const only = ids.size === 1 ? [...ids][0] : null;
  return { here, open, only, strangers: ids.size > 0, add: true };
}

/** Somebody in a file. Older files name nobody. */
export type BackupPerson = { id: string; name: string | null };

/** Whose an entry is, also when it is a sign-in; null when it doesn't say. */
const personOf = (key: string): string | null => {
  const owner = isSecretKey(key) && !isSettingsSecretsKey(key) ? secretOwner(key) : ownerOf(key);
  return owner === "default" ? null : owner;
};

/** Who has a sign-in, songs or a picture in a file. */
const signedOwners = ({ data, bgImages = {}, music = {} }: Backup): string[] => [
  ...Object.keys(bgImages),
  ...musicOwners(music),
  ...Object.keys(data).flatMap((key) =>
    isSecretKey(key) && holdsSomething(data[key]) ? (personOf(key) ?? []) : [],
  ),
];

/**
 * The people of a file that knows nobody who is here, so that it has to be asked who it is for:
 * empty when it doesn't say whose it is. Null when there is nothing to ask.
 */
export function strangersIn(backup: Backup): BackupPerson[] | null {
  if (backup.data[PROFILES_STATE_KEY] != null || placesFor(backup)?.add === false) return null;
  const { data, people = [], who = [], bgImages = {}, music = {} } = backup;
  const names = new Map<string, string | null>([
    ...who.map((id) => [id, null] as const),
    ...people.map(({ id, name }) => {
      const shown = typeof name === "string" ? name.trim().slice(0, 60) : "";
      return [id, shown || null] as const;
    }),
  ]);
  const found = new Set<string>([...Object.keys(bgImages), ...musicOwners(music)]);
  const small = new Set<string>();
  for (const [key, value] of Object.entries(data)) {
    const owner = isSyncBook(key) || !holdsSomething(value) ? null : personOf(key);
    if (owner !== null) (sectionOf(key) === "other" ? small : found).add(owner);
  }
  found.delete("default");
  // Without a list of the people, small things can be what a deleted profile left behind.
  const here = (profilesHere() ?? new Set<string>()).add(activeProfileId());
  // Everybody who is here gets their own back, also when only a sign-in or songs tell who it is.
  if ([...found, ...small].some((id) => here.has(id))) return null;
  const having = [...(names.size > 0 || found.size === 0 ? [...found, ...small] : found)];
  const listed = having.filter((id) => names.size === 0 || names.has(id));
  const ids = listed.length > 0 ? listed : [...names.keys()];
  return [...new Set(ids)].map((id) => ({ id, name: names.get(id) ?? null }));
}

/** Only what one person of the file has, and what is the whole device's. */
export function backupOf(backup: Backup, id: string): Backup {
  const { data, people, who: _who, bgImages, music, ...rest } = backup;
  const person = people?.find((one) => one.id === id);
  const mine = Object.entries(data).filter(([key]) => {
    const owner = personOf(key);
    if (owner !== null) return owner === id;
    // From before there were profiles, which was the main one.
    return person?.isPrimary !== false || (!BARE_BASES.has(key) && ownerOf(key) !== "default");
  });
  const kept = Object.fromEntries(mine);
  // The one list of all of them is only theirs when nobody in the file has a list of their own.
  const hasOwnLists = (key: string) =>
    !/^default$|^nuvio-/.test(ownListOf(key)?.owner ?? "default");
  if (Object.keys(data).some(hasOwnLists))
    for (const key of Object.keys(kept)) if (ownListOf(key)?.owner === "default") delete kept[key];
  const inUse = settingsOwner(kept["harbor.settings"]);
  if (inUse !== null && inUse !== "default" && inUse !== id) delete kept["harbor.settings"];
  const only = <T>(all: Record<string, T> | undefined, ownerIn: (key: string) => string) =>
    Object.fromEntries(Object.entries(all ?? {}).filter(([key]) => ownerIn(key) === id));
  return {
    ...rest,
    data: kept,
    // All of them: who the first one is, and since when, says whether the shared lists were theirs.
    people: people ?? [{ id }],
    chosen: id,
    ...(bgImages ? { bgImages: only(bgImages, (key) => key) } : {}),
    ...(music
      ? {
          music: {
            ...only(music, musicOwner),
            // With the rest that is kept by place on a Nuvio account.
            ...(person?.isPrimary !== false ? nuvioLibrariesIn(music) : {}),
          },
        }
      : {}),
  };
}

/** The key an entry of the file gets on this device, or null when its owner isn't here. */
function placeOf(key: string, places: Places): string | null {
  const owner = ownerOf(key);
  if (owner === null) {
    if (!BARE_BASES.has(key)) return key;
    return places.add ? `${key}.${places.open}` : null;
  }
  if (isSecretKey(key) || places.here.has(owner)) return key;
  if (!places.add || (owner !== places.only && owner !== "default")) return null;
  return owner === "default"
    ? `${key.slice(0, -owner.length)}${places.open}`
    : key.replace(PERSON_IN_KEY, places.open);
}

/** Everybody's entries under their own id. `places` is null for a file with its own profiles. */
function placeEntries(data: Record<string, string>, places: Places | null): Record<string, string> {
  if (!places) return { ...data };
  // What has an owner goes before what is left from before there were profiles.
  const rank = (key: string) => (BARE_BASES.has(key) ? 0 : ownerOf(key) === "default" ? 1 : 2);
  const out: Record<string, string> = {};
  for (const [key, value] of Object.entries(data).sort(([a], [b]) => rank(a) - rank(b))) {
    const place = placeOf(key, places);
    if (place !== null) out[place] = value;
  }
  if (places.add) hideNothing(out, places.open);
  return out;
}

/** Someone else's entries for the open profile replace nothing of it. */
const staysOwn =
  (places: Places | null) =>
  (key: string): boolean =>
    places?.add === true && ownerOf(key) === places.open;

/** What hides or unticks titles stays out when the open profile has titles of its own. */
function hideNothing(data: Record<string, string>, open: string): void {
  let hasTitles = false;
  for (let i = 0; i < localStorage.length; i++) {
    const key = localStorage.key(i) ?? "";
    if (ownerOf(key) !== open || !["watchlist", "watchProgress"].includes(sectionOf(key))) continue;
    hasTitles ||= holdsSomething(localStorage.getItem(key) ?? "");
  }
  for (const key of Object.keys(data)) {
    if (ownerOf(key) !== open || isSecretKey(key)) continue;
    if (hasTitles && TAKES_AWAY.test(key)) delete data[key];
  }
}

/** The settings of the whole device, and those of the people who are here. */
function settingsToRestore(
  data: Record<string, string>,
  places: Places | null,
): Record<string, string> {
  if (!places || places.add) return data;
  const out = Object.fromEntries(
    Object.entries(data).filter(([key]) => {
      const owner = isSettingsBackupBlob(key) || isSettingsSecretsKey(key) ? ownerOf(key) : null;
      return owner === null || places.here.has(owner);
    }),
  );
  // The settings that were in use when the file was made can be one person's own.
  const inUse = settingsOwner(data["harbor.settings"]);
  if (inUse !== null && inUse !== places.open) delete out["harbor.settings"];
  return out;
}

function settingsOwner(text: string | undefined): string | null {
  try {
    const source: unknown = JSON.parse(text ?? "null")?._savedSource;
    return typeof source === "string" ? ownerOf(source) : null;
  } catch {
    return null;
  }
}

/** Who gets each library of the file. After the profiles are restored, so that they are known. */
function musicPlaces(
  music: MusicLibraries,
  places: Places | null,
): (profile: string) => string | null {
  const here = profilesHere() ?? new Set([activeProfileId()]);
  const owners = musicOwners(music);
  return (id) => {
    if (here.has(id)) return id;
    // One person's library, in a file that holds nobody else who is here.
    const alone = places?.add && owners.size === 1;
    return alone && (id === "default" || [null, id].includes(places.only)) ? places.open : null;
  };
}

/** What hides or unticks titles. Added to someone's lists it would take something away there. */
const TAKES_AWAY =
  /^harbor\.(cw\.dismissed|newEpisodes\.dismissed|manualwatched\.dismissed|manualunwatched|hiddenepisodes)/;

/** Whether a profile here has a sign-in of its own. */
const isSignedIn = (profileId: string) =>
  localStorage.getItem(`harbor.auth.${profileId}`) != null ||
  Object.keys(getAllSecrets()).some(
    (key) => !isSettingsSecretsKey(key) && key.endsWith(`.${profileId}`),
  );

/** Whether a profile here is more than the empty one a new device starts with. */
function hasSomething(profileId: string): boolean {
  if (isSignedIn(profileId)) return true;
  for (let i = 0; i < localStorage.length; i++) {
    const key = localStorage.key(i) ?? "";
    if (ownerOf(key) !== profileId || isSettingsBackupBlob(key) || sectionOf(key) === "other")
      continue;
    if (holdsSomething(localStorage.getItem(key) ?? "")) return true;
  }
  return false;
}

/** What this device has under a key, in the form a backup has it. */
function ownText(key: string): string | null {
  if (key === "harbor.library.local.v1") return JSON.stringify(readLocalLibrary());
  const text = ownListOf(key) ? ownListText(key) : localStorage.getItem(key);
  if (text == null || !MANGA_HISTORY_BASE.test(key)) return text;
  const parts: Record<string, string> = { [key]: text };
  for (let i = 0; i < 32; i++) {
    const part = localStorage.getItem(`${key}.bucket.${i}`);
    if (part != null) parts[`${key}.bucket.${i}`] = part;
  }
  leaveOutDamagedHistory(parts);
  try {
    normalizeMangaHistory(parts);
  } catch {
    return null;
  }
  return parts[key];
}

/** What a backup without keys had to leave out is still here, and stays. */
async function keepWhatIsMissing(
  data: Record<string, string>,
  gaps: Gaps,
  places: Places | null,
): Promise<void> {
  if (data["harbor.library.local.v1"] != null) await localLibraryReady();
  const texts = Object.entries(gaps).map(([key, paths]) => [key, JSON.stringify(paths)]);
  const placed = placeEntries(Object.fromEntries(texts), places);
  for (const [key, text] of Object.entries(data)) {
    const rule =
      key === "harbor.iptv.playlists.v1" ? { staysHere: needsLogin } : howItGoes(key, sectionOf);
    if (rule)
      data[key] = keepOwnText(key, text, ownText(key), JSON.parse(placed[key] ?? "[]"), rule);
  }
}

const LASTFM_PARTS = ["apiKey", "apiSecret", "sessionKey", "username"].map(
  (part) => `harbor.lastfm.v1.${part}`,
);

/**
 * The file's Last.fm sign-in for a device that has none, with its own key and secret: it works with
 * no others. Null when this device is signed in, or when the file only has a key.
 */
function lastfmSignIn(data: Record<string, string>): Record<string, string> | null {
  const [key, secret, session] = LASTFM_PARTS;
  if (!data[key] || !data[secret] || !data[session]) return null;
  const own = getSecret(session);
  // The file's own one is here when this restore was stopped halfway.
  if (own && own !== data[session]) return null;
  return Object.fromEntries(LASTFM_PARTS.map((part) => [part, data[part] ?? ""]));
}

/**
 * The one person of the file, when it is for who is open here. Everybody named by a sign-in counts,
 * also by only a key of the settings, or one person's account would go to another.
 */
function onlyPersonOf(data: Record<string, string>, places: Places | null): string | null {
  if (!places?.add) return null;
  const people = new Set(places.only ? [places.only] : []);
  for (const key of Object.keys(data)) {
    if (!isPortable(key) || !isSecretKey(key)) continue;
    const owner = isSettingsSecretsKey(key) ? ownerOf(key) : secretOwner(key);
    if (owner !== null && owner !== "default") people.add(owner);
  }
  return people.size === 1 ? [...people][0] : null;
}

/** What a restore leaves out because it is somebody's who isn't on this device. */
function ofNobodyHere(data: Record<string, string>, places: Places | null): Set<RestorePart> {
  const parts = new Set<RestorePart>();
  if (!places) return parts;
  const only = onlyPersonOf(data, places);
  for (const [key, value] of Object.entries(data)) {
    if (!isPortable(key) || isSyncBook(key) || !holdsSomething(value)) continue;
    const secret = isSecretKey(key);
    if (secret && isSharedSignIn(key)) continue;
    const owner = secret && !isSettingsSecretsKey(key) ? secretOwner(key) : ownerOf(key);
    if (owner === null || owner === "default" || places.here.has(owner)) continue;
    if (secret) {
      if (owner !== only) parts.add("signIns");
    } else if (isSettingsBackupBlob(key) ? !places.add : placeOf(key, places) === null) {
      // A deleted profile can leave small things behind, which nobody misses.
      if (sectionOf(key) !== "other") parts.add("lists");
    }
  }
  return parts;
}

/**
 * Everybody's sign-ins under their own id, once the profiles are back. Someone who isn't here is
 * left out, or their account would become another person's. What names nobody is for who was open
 * when the file was made, or is here when it doesn't say, unless that is a child.
 */
function placeSignIns(
  data: Record<string, string>,
  places: Places | null,
  open: string,
  missing: Set<RestorePart>,
): Record<string, string> {
  const child = childIsOpen() || childIsOpen(open);
  const here = (profilesHere() ?? new Set<string>()).add(open);
  // Settings secrets follow their blob's scope, so restoreSettingsBackup places them.
  const signIns = Object.entries(data).filter(
    ([key]) => isPortable(key) && isSecretKey(key) && !isSettingsSecretsKey(key),
  );
  const ownerIn = (key: string) => {
    const owner = secretOwner(key);
    return owner === "default" ? null : owner;
  };
  // Without a list of profiles, a file of one person who isn't here is added to who is open.
  const only = onlyPersonOf(data, places);

  const named: Record<string, string> = {};
  const nameless: Record<string, string> = {};
  // The parts of one sign-in for the whole device belong together: all from here, or all from the
  // file. Some of them can be from this same restore, when it was stopped halfway.
  const isFree = (parts: string[]) =>
    parts.every((part) => [null, data[part]].includes(getSecret(part)));
  const shared: Record<string, string> = {};
  const say = (part: RestorePart | null) => part && missing.add(part);
  Object.assign(named, lastfmSignIn(data));
  for (const [key, value] of signIns) {
    if (key.startsWith("harbor.lastfm.v1.")) {
      if (LASTFM_PARTS.includes(key) && isFree(LASTFM_PARTS)) named[key] = value;
      continue;
    }
    if (key === "harbor.sports.api-sports.v1") {
      if (isFree([key])) named[key] = value;
      continue;
    }
    const owner = ownerIn(key);
    if (isSharedSignIn(key)) shared[secretKeyForProfile(key, open)] = value;
    else if (owner === null && child) missing.add("signIns");
    else if (owner === null) nameless[secretKeyForProfile(key, open)] = value;
    else if (here.has(owner)) named[key] = value;
    else if (owner === only) {
      const place = secretKeyForProfile(key, open);
      const own = getSecret(place);
      if (own === null) named[place] = value;
      else say(otherAccount(key, getSecret(key.slice(0, -owner.length - 1)) ?? own, value));
    }
  }
  const out = { ...nameless, ...named, ...shared };
  deviceAccountsThatStay(data, out, open).forEach(say);
  return out;
}

/**
 * Another Nuvio account, with what is set for the people in it. All of it or nothing: a child whose
 * setting is missing would be a grown-up, and one who is here must not be let go for nothing.
 */
function putNuvioAccount(
  data: Record<string, string>,
  change: Record<string, string | null>,
): boolean {
  const state = nuvioStateName((key) => data[key]);
  const next = { ...change };
  for (const key of Object.keys(data)) {
    if (key !== state && !/^harbor\.nuvio\.(?:kid|locked-tabs)\./.test(key)) continue;
    next[key] = data[key];
    delete data[key];
  }
  const before = Object.keys(next).map((key) => [key, localStorage.getItem(key)] as const);
  const put = ([key, text]: readonly [string, string | null]) => {
    if (text !== null) return setItemWithRecovery(key, text);
    localStorage.removeItem(key);
    return true;
  };
  try {
    if (Object.entries(next).every(put)) return true;
  } catch {
    // As when it is refused.
  }
  // Only what did change. What came first goes, so that what was here fits again.
  const changed = before.filter(([key, text]) => localStorage.getItem(key) !== text);
  for (const [key] of changed) localStorage.removeItem(key);
  for (const one of changed) {
    try {
      put(one);
    } catch {
      // The rest goes on.
    }
  }
  return false;
}

/**
 * What can't be put back doesn't stop the rest: it is given back, for the person to know. Only when
 * profiles, read chapters or settings can't be written does the whole restore fail.
 */
export async function applyBackup(given: Backup): Promise<RestorePart[]> {
  const places = given.data[PROFILES_STATE_KEY] != null ? null : placesFor(given);
  if (!places && given.data[PROFILES_STATE_KEY] == null)
    throw new Error("Nobody in this backup is on this device");
  const shared = shareOut(
    given,
    (key) => (places ? placeOf(key, places) : key),
    places ? listPeopleHere(places) : listPeopleOf(given.data[PROFILES_STATE_KEY]),
  );
  // No child gets a key or a sign-in from a file, whoever it is of.
  const { file, leftOut: missing } = childIsOpen()
    ? forChild(shared, sectionOf, needsLogin)
    : { file: shared, leftOut: new Set<RestorePart>() };
  const backup = {
    ...file,
    data: file.withoutKeys ? withOwnSettings(file.data) : { ...file.data },
  };
  for (const part of ofNobodyHere(backup.data, places)) missing.add(part);
  const roster = backup.data[PROFILES_STATE_KEY];
  // It would take the place of the good one here, and everybody would be gone.
  if (roster != null && !profileIds(roster))
    throw new Error("The list of profiles in this backup is damaged");
  // Before anybody new is here.
  noteOwnLists();
  if (roster != null) {
    const songs = await hasSongsHere();
    backup.data[PROFILES_STATE_KEY] = askForNewPins(
      keepAccounts(
        roster,
        localStorage.getItem(PROFILES_STATE_KEY),
        // Only asked when there is one profile here.
        (id) => songs || hasSomething(id),
      ),
    );
  }
  // The songs here stay with who is the main profile now, also when the file has another one.
  firstLibraryOwner(backup.data[PROFILES_STATE_KEY]);
  const portable = Object.fromEntries(
    Object.entries(backup.data).filter(([key]) => !isSettingsBackupBlob(key) && !isSyncBook(key)),
  );
  normalizeMangaHistory(portable);
  const data = placeEntries(portable, places);
  const after = data[PROFILES_STATE_KEY] ?? localStorage.getItem(PROFILES_STATE_KEY);
  const lists = ownListsFrom(data, roster, after, places, backup.people, (part) =>
    missing.add(part),
  );
  for (const [key, text] of Object.entries(lists))
    if (text === null) delete data[key];
    else data[key] = text;
  const otherNuvio = keepNuvioKids(data, (key) => localStorage.getItem(key));
  // Set once the kids here have the age that was the whole device's before. Never again after that.
  if (localStorage.getItem("harbor.kids.age.adopted")) data["harbor.kids.age.adopted"] = "1";
  const music = takeMusicLists(data);
  if (file.withoutKeys) await keepWhatIsMissing(data, file.gaps ?? {}, places);
  await keepStreamSignIns(data, backup.extras);
  const stays = staysOwn(places);
  for (const [key, text] of Object.entries(data)) {
    const other = stays(key) && otherAccount(key, localStorage.getItem(key), text);
    if (other) missing.add(other);
  }
  joinWithOwn(data, ownText, Date.now(), (key) => !(key in lists) && stays(key));
  const wasOpen = openIn(data[PROFILES_STATE_KEY]) ?? activeProfileId();
  const own = (key: string) => localStorage.getItem(key);
  if (data[PROFILES_STATE_KEY] != null)
    data[PROFILES_STATE_KEY] = keepWhoIsOpen(data[PROFILES_STATE_KEY], own(PROFILES_STATE_KEY));
  const nuvio = nuvioStateName((key) => data[key]);
  if (data[nuvio] != null)
    data[nuvio] = keepWhoIsOpenOnNuvio(data[nuvio], own(nuvioStateName(own)));
  const usedBefore = usedPlaces();
  // Before the first write, and after everything that can still stop the restore.
  noteRestored();
  const localLibrary = data["harbor.library.local.v1"];
  if (localLibrary != null) {
    if (restoreLocalLibrary(localLibrary) === false) missing.add("lists");
    delete data["harbor.library.local.v1"];
  }
  const themes = data[CUSTOM_THEMES_KEY];
  delete data[CUSTOM_THEMES_KEY];

  if (otherNuvio && !putNuvioAccount(data, otherNuvio)) {
    missing.add("lists");
    missing.add("signIns");
  }

  // Restore localStorage-backed entries first so a restored profiles list can
  // change which profile the sign-ins land on. Small personal keys are written
  // before bulky recomputable caches so a full storage degrades by dropping
  // caches instead of user data; recovery prunes quotas and retries.
  const entries = Object.entries(data)
    .filter(([k]) => isPortable(k) && !isSecretKey(k) && !isStreamSignIn(k))
    .sort(([, a], [, b]) => a.length - b.length);
  for (const [k, v] of entries) {
    try {
      if (!setItemWithRecovery(k, v)) {
        if (k === PROFILES_STATE_KEY) throw new Error("Could not restore profile roster");
        if (MANGA_HISTORY_BASE.test(k)) throw new Error(`Could not restore manga history: ${k}`);
        console.warn(`[backup] storage refused "${k}" during restore`);
        if (!isPrunable(k)) missing.add("lists");
      } else if (MANGA_HISTORY_BASE.test(k)) {
        // The complete portable value is now authoritative. Remove obsolete shards.
        for (let i = 0; i < 32; i++) localStorage.removeItem(`${k}.bucket.${i}`);
      }
    } catch (e) {
      if (k === PROFILES_STATE_KEY || MANGA_HISTORY_BASE.test(k)) throw e;
      console.warn(`[backup] failed to restore "${k}"`, e);
      missing.add("lists");
    }
  }
  noteNewPeople();
  for (const [k, v] of Object.entries(placeSignIns(backup.data, places, wasOpen, missing))) {
    try {
      setSecret(k, v);
    } catch {
      // The rest goes on.
      missing.add("signIns");
    }
  }
  for (const [k, v] of Object.entries(data)) {
    if (!isStreamSignIn(k)) continue;
    try {
      setSecret(k, v);
    } catch {
      // The rest goes on.
      missing.add("signIns");
    }
  }
  const restoresTheme =
    backup.sections == null || backup.sections.length === 0 || backup.sections.includes("theme");
  if (restoresTheme) {
    const put = async (image: string | null, id?: string) => {
      if ((await saveBgImage(image, id).catch(() => false)) === false) missing.add("pictures");
    };
    if (backup.bgImages) {
      for (const [id, image] of Object.entries(backup.bgImages)) {
        if (!places || places.here.has(id)) await put(image, id);
        else if (!places.add || id !== places.only) missing.add("pictures");
        else if (!(await loadBgImage(places.open))) await put(image, places.open);
      }
    } else if (backup.bgImage !== undefined) await put(backup.bgImage);
  }
  if ((await restoreMusicLists(music)) === false) missing.add("music");
  if (
    backup.music &&
    (await restoreMusicLibraries(backup.music, musicPlaces(backup.music, places), () =>
      sharedCameBack(
        usedBefore,
        Object.keys(data),
        Object.keys(nuvioLibrariesIn(backup.music ?? {})).map((key) => key.slice(-1)),
      ),
    )) === false
  )
    missing.add("music");
  if (
    themes != null &&
    (await restoreCustomThemes(themes, file.gaps?.[CUSTOM_THEMES_KEY])) === false
  )
    missing.add("themes");
  for (const [id, font] of Object.entries(backup.fonts ?? {})) {
    try {
      await saveFontData(id, font);
    } catch (error) {
      console.warn(`[backup] font ${id} could not be restored`, error);
      missing.add("fonts");
    }
  }
  if (backup.extras)
    for (const part of (await restoreExtras(backup.extras)) ?? []) missing.add(part);
  if ((await flushSecrets()) === false) missing.add("signIns");
  await flushDurableStore();
  if (localLibrary != null && (await localLibrarySaved()) === false) missing.add("lists");
  const settings = settingsToRestore(backup.data, places);
  await restoreSettingsBackup(
    childIsOpen() ? settingsForChild(settings) : settings,
    places?.add === false,
    onlyPersonOf(backup.data, places),
  );
  noteRestored();
  // These profiles count from now on, also when the file on this device couldn't be read before.
  if (roster != null) localStorage.removeItem("harbor.durable-store.unread");
  const here = new Set(signInsIn(everythingHere()));
  rememberSignInsToRepeat((backup.leftOut ?? []).filter((name) => !here.has(name)));
  return [...missing];
}
