import type { BackupSectionKey } from "./backup";
import type { Rule } from "./backup-own-entries";
import {
  type Gaps,
  harmless,
  isListed,
  LEAVE,
  type SpecialKeys,
  withoutKeys,
} from "./backup-without-keys";
import { staysOut, unlisted } from "./backup-unlisted";
import type { SyncBackup } from "./profile-sync/backup-payload";
import type { SecretPath } from "./settings/secret-fields";

export const THEME_SESSION = "harbor.theme-session";

/** Where sign-ins and keys are stored, with what each is for. No name: nothing to do again. */
const STORED: Record<string, string | null> = {
  "harbor.trakt.session.v1": "Trakt",
  "harbor.simkl.session.v1": "Simkl",
  "harbor.mal.session.v1": "MyAnimeList",
  "harbor.mal.authorization.v1": null,
  "harbor.anilist.session.v1": "AniList",
  "harbor.letterboxd.session.v1": "Letterboxd",
  "harbor.nuvio.state": "Nuvio",
  "harbor.nuvio.pin_cache": null,
  "harbor.publicmetadb.session.v1": "PublicMetaDB",
  "harbor.lastfm.v1": "Last.fm",
  "harbor.media-server.token.v1": "Plex, Jellyfin and Emby",
  "harbor.own-server.token.v1": "Your own servers",
  "harbor.plex-auth.device.v1": null,
  "harbor.manga.suwayomi.servers.v1": "Suwayomi",
  "harbor.iptv.credentials.v1": "Live TV",
  [THEME_SESSION]: "Community",
  "harbor.theme-client-id": null,
  "harbor.sports.api-sports.v1": "API-Sports",
  "harbor.refract.key.v1": "Refract",
  "harbor.ebook.google-books-key": "Google Books",
  "harbor.tvdb.token.v1": null,
  "harbor.remote.key.v1": null,
  "harbor.plugin.secret.v1": null,
  "harbor.settings-secrets.v1": null,
};

/** The keys that are part of the settings, with what each is for. */
const IN_SETTINGS: Record<SecretPath, string | null> = {
  tmdbKey: "TMDB",
  tvdbKey: "TheTVDB",
  tvdbPin: null,
  rdKey: "Real-Debrid",
  tbKey: "TorBox",
  adKey: "AllDebrid",
  pmKey: "Premiumize",
  dlKey: "Debrid-Link",
  traktClientSecret: null,
  omdbKey: "OMDb",
  rpdbKey: "RPDB",
  fanartKey: "Fanart.tv",
  mdblistKey: "MDBList",
  auddKey: "AudD",
  auddApiKey: "AudD",
  songIdAiKey: "Song ID",
  aiSearchKey: "AI search",
  aiGroqKey: "Groq",
  jinaKey: "Jina",
  keenableKey: "Keenable",
  seekrApiKey: "Seekr",
  opensubtitlesApiKey: "OpenSubtitles",
  wyzieApiKey: "Wyzie",
  theIntroDbKey: "TheIntroDB",
  jimakuToken: "Jimaku",
  subdlApiKey: "SubDL",
  subsourceApiKey: "SubSource",
  nytKey: "New York Times",
  sportsApiKey: "TheSportsDB",
  togetherCfToken: "Cloudflare",
  "webhooks.discordUrl": "Discord",
  "webhooks.telegramUrl": "Telegram",
};

export const SIGN_IN_KEYS = Object.keys(STORED);

const parsed = (text: string | undefined): unknown => {
  try {
    return JSON.parse(text ?? "null");
  } catch {
    return null;
  }
};
const at = (value: unknown, path: string) =>
  path
    .split(".")
    .reduce<unknown>((held, name) => (held as Record<string, unknown> | null)?.[name], value);

const signedIn: Record<string, (text: string) => boolean> = {
  "harbor.nuvio.state": (text) => text.includes('"access_token"'),
  "harbor.manga.suwayomi.servers.v1": (text) => /"password":"[^"]/.test(text) || hasLogin(text),
};

/** What `data` is signed in to or has a key for, by name. */
export function signInsIn(data: Record<string, string>): string[] {
  const names = new Set<string>();
  for (const [key, text] of Object.entries(data)) {
    if (!text || text === "null" || text === "{}" || text === "[]") continue;
    if (/^harbor\.(?:auth|stremio\.session\.v1)\./.test(key)) names.add("Stremio");
    if (/^harbor\.settings(?:-secrets)?(?:\.|$)/.test(key)) {
      const held = parsed(text) as Record<string, unknown> | null;
      for (const [path, name] of Object.entries(IN_SETTINGS))
        if (name && (held?.[path] || at(held, path))) names.add(name);
      continue;
    }
    const stored = SIGN_IN_KEYS.find((start) => key.startsWith(start));
    const name = stored && STORED[stored];
    if (name && (signedIn[stored]?.(text) ?? true)) names.add(name);
  }
  return [...names].sort((a, b) => a.localeCompare(b));
}

/** An address with a name and password in it, or with a key behind the question mark. */
const hasLogin = (text: string) =>
  /:\/\/[^\s"'/?#]*@|[?&][\w.-]*(?:key|token|pass|pwd|auth|secret|user|sig)[\w.-]*=/i.test(text);

/** Only a computer's name: a path can hold a key as well. */
const PLAIN_SERVER = /^https?:\/\/[^\s/?#@]+\/?$/i;

function plainServers(text: string): string | null {
  const servers = parsed(text);
  if (!Array.isArray(servers)) return null;
  const plain = servers.filter(
    ({ baseUrl, ...rest }) =>
      (rest.kind === "local" || PLAIN_SERVER.test(baseUrl)) && harmless(rest, true) !== LEAVE,
  );
  return plain.length > 0 ? JSON.stringify(plain) : null;
}

/** Hold the add-ons' own addresses, so they follow that choice. */
const WITH_ADDONS = ["harbor.pagecollrows.v1", "harbor.pinnedcatalogs.v1"];

/** `data` for a backup in which "Sign-ins and keys" was not chosen. */
export function withoutSignIns(
  data: Record<string, string>,
  chosen: ReadonlySet<BackupSectionKey>,
  sectionOf: (key: string) => BackupSectionKey,
  gaps?: Gaps,
): Record<string, string> {
  const special: SpecialKeys = (key, text, listed) => {
    // The window says that these can hold a login.
    if (sectionOf(key) === "addons") return text;
    if (WITH_ADDONS.includes(key)) return chosen.has("addons") ? text : undefined;
    // Without those that need a login; see buildBackup.
    if (key === "harbor.iptv.playlists.v1") return text;
    if (key === "harbor.custom-themes.v1") return hasLogin(text) ? undefined : text;
    if (key === "harbor.manga.sources.v1") return plainServers(text);
    return listed ? undefined : unlisted(key, text, gaps);
  };
  return withoutKeys(data, gaps, special);
}

/** How a key goes into such a backup, for what stays here when it is restored. Null: all of it goes. */
export function howItGoes(
  key: string,
  sectionOf: (key: string) => BackupSectionKey,
): Partial<Rule> | null {
  if (sectionOf(key) === "addons" || WITH_ADDONS.includes(key)) return null;
  // Themes from here stay anyway; see restoreCustomThemes.
  if (key === "harbor.custom-themes.v1") return null;
  if (key === "harbor.manga.sources.v1")
    return { staysHere: (server) => plainServers(JSON.stringify([server])) === null };
  if (isListed(key)) return {};
  const leaves = staysOut(key);
  return leaves ? { leaves } : { whole: true };
}

const ADDON_SECTIONS = ["catalogs", "pinned", "collrows", "services", "home"];

/** The copy of what the account holds, with no more in it than was chosen. */
export function syncFor(
  sync: SyncBackup,
  wants: (key: BackupSectionKey) => boolean,
): SyncBackup | undefined {
  if (wants("addons") && wants("sessions")) return sync;
  const sections: Record<string, unknown> = {};
  for (const [name, value] of Object.entries(sync.sections)) {
    const addons = ADDON_SECTIONS.includes(name.slice(name.indexOf(":") + 1));
    const kept = addons && wants("addons") ? value : harmless(value, false);
    if (kept !== LEAVE) sections[name] = kept;
  }
  // What was parked can be anything, so it only goes along with everything.
  const rest = harmless({ ...sync, account: "", parked: [], sections: {} }, false) as SyncBackup;
  return { ...rest, sections };
}

const AGAIN = "harbor-sign-in-again";

/** For after the reload that follows a restore. */
export function rememberSignInsToRepeat(names: string[]): void {
  try {
    if (names.length > 0) sessionStorage.setItem(AGAIN, JSON.stringify(names));
    else sessionStorage.removeItem(AGAIN);
  } catch {
    // Then the restore is just quiet about it.
  }
}

export function signInsToRepeat(): string[] {
  try {
    const names: unknown = JSON.parse(sessionStorage.getItem(AGAIN) ?? "[]");
    return Array.isArray(names) ? names.filter((name) => typeof name === "string") : [];
  } catch {
    return [];
  }
}
