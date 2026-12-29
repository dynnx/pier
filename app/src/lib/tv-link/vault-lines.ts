import { materializePlaylistEntry, type PlaylistFormValue } from "@/lib/iptv/playlist-entry";
import type { StoredPlaylist } from "@/lib/iptv/playlists-store";
import { SERVER_PREFIX, serverValues, type HeldServer } from "@/lib/own-servers/link";
import type { Settings } from "@/lib/settings";
import { SECRET_NESTED_PATHS, SECRET_SETTING_KEYS } from "@/lib/settings/secret-fields";
import { ADDON_PREFIX, addonKey } from "./addon-key";
import { knownKeys, lostFrom, lostLogin } from "./playlist-key";
import { canonical, type Json, type SyncLine } from "./sync";
import { cleanText } from "./types";

/** The stores behind the sealed half of the link. */
export type VaultStores = {
  /** False until the secret store has been read, when a missing key would look removed. */
  ready: () => boolean;
  settings: () => Settings;
  update: (patch: Partial<Settings>) => void;
  playlists: () => StoredPlaylist[];
  /** True for a key nobody took off here that is no longer with the others it was kept with. */
  keyLost?: (path: string) => boolean;
  /** Keys of the channel lists by their id here; null until worked out. */
  playlistKeys: () => Map<string, string> | null;
  addPlaylist: (build: (id: string) => StoredPlaylist) => void;
  removePlaylist: (id: string) => void;
  /** This profile's addons in their order; null while they can't be told, such as with Nuvio. */
  addons: () => SealedAddon[] | null;
  /** True while they are another person's, whose removals are not this one's. */
  addonsBorrowed?: () => boolean;
  /** Installs, removes, orders and turns off addons as another device has them. */
  placeAddons: (
    changes: Record<string, Json>,
    agreed?: Record<string, Json>,
    at?: Record<string, number>,
  ) => void;
  /** What this person took off themselves while they are another person's, by its key. */
  addonsGone?: () => Record<string, number>;
  /** Whether this shared addon should be here and isn't, such as while its address can't be reached. */
  addonMissing?: (key: string, value: Json) => boolean;
  /** Sign-ins to trackers and to Stremio, in the shapes every Harbor shares. */
  sessions: Record<SessionName, { get: () => Json; set: (value: Json) => void }>;
  /** This profile's PIN as typed; undefined when it has one that was never kept as typed. */
  pin: () => string | null | undefined;
  setPin: (pin: string | null) => void;
  /** True while a PIN from another device is being set. */
  pinBusy?: () => boolean;
  /** What to do with a PIN that isn't here although none is being set; see `unplaced` in sync.ts. */
  pinUnplaced?: SyncLine["unplaced"];
  /** Own library and audiobook servers with how each signs in; null while some are placed. */
  servers: () => HeldServer[] | null;
  /** True while a server's sign-in can't be read, when a missing one would look removed. */
  serversAway: () => boolean;
  /** Adds, changes and removes own servers as another device has them. */
  placeServers: (changes: Record<string, Json>) => void;
  /** What to do with a server that isn't here; see `unplaced` in sync.ts. */
  serverUnplaced?: SyncLine["unplaced"];
  /** Subling's GitHub sign-in, `{ token, login }`: null without one, undefined while unknown. */
  subling?: { get: () => Json | undefined; set: (value: Json) => void };
};

/** `n`: its place, when that isn't the one it has in the list. */
export type SealedAddon = { url: string; off: boolean; n?: number };
export type SessionName = "trakt" | "simkl" | "anilist" | "mal" | "stremio";

export { ADDON_PREFIX, addonKey };

/** Shared name of a key, and the setting it is kept in here. To share another, add a line. */
const KEYS = {
  "key|tmdb": "tmdbKey",
  "key|debrid|realdebrid": "rdKey",
  "key|debrid|torbox": "tbKey",
  "key|debrid|alldebrid": "adKey",
  "key|debrid|premiumize": "pmKey",
  "key|debrid|debridlink": "dlKey",
  "key|omdb": "omdbKey",
  "key|rpdb": "rpdbKey",
  "key|mdblist": "mdblistKey",
  "key|fanart": "fanartKey",
  "key|wyzie": "wyzieApiKey",
  "key|theintrodb": "theIntroDbKey",
} as const;

/** The other keys kept with the settings, which only Harbors made from this code know. */
const OWN_KEYS = SECRET_SETTING_KEYS.filter(
  (name) => !(Object.values(KEYS) as string[]).includes(name),
);
const OWN_PREFIX = "key|ts|";

/** Enough to see a change by. The value itself is only read while a box is being sealed. */
function stamp(value: Json): string {
  const text = canonical(value);
  let a = 0x811c9dc5;
  let b = 0x1b873593;
  for (let i = 0; i < text.length; i++) {
    a = Math.imul(a ^ text.charCodeAt(i), 16777619);
    b = Math.imul(b ^ text.charCodeAt(i), 2246822507);
  }
  return `${text.length}.${(a >>> 0).toString(36)}.${(b >>> 0).toString(36)}`;
}

/** Keeps the values out of the book: it only ever holds their stamps. */
function sealedLine(
  key: string,
  values: () => Record<string, Json> | null,
  write: SyncLine["write"],
  away?: SyncLine["away"],
  more?: Pick<SyncLine, "late" | "unplaced" | "lacks">,
): SyncLine {
  return {
    ...more,
    key,
    away,
    read: () => {
      const held = values();
      if (!held) return null;
      return Object.fromEntries(Object.entries(held).map(([name, v]) => [name, stamp(v)]));
    },
    load: (name) => values()?.[name],
    write,
  };
}

const webAddress = (value: Json | undefined): string => {
  const text = cleanText(value, 2000);
  if (!text) return "";
  try {
    return /^https?:$/.test(new URL(text).protocol) ? text : "";
  } catch {
    return "";
  }
};

function playlistValue(list: StoredPlaylist): Json {
  if (list.kind === "xtream" && list.xtream)
    return { kind: "xtream", name: list.name, ...list.xtream };
  return {
    kind: "m3u",
    name: list.name,
    url: list.url,
    epg: list.epgUrl ?? "",
  };
}

function playlistForm(value: Json): PlaylistFormValue | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const name = cleanText(value.name, 120);
  if (!name) return null;
  const empty = { server: "", username: "", password: "" };
  if (value.kind === "xtream") {
    const server = webAddress(value.server);
    const username = cleanText(value.username, 300);
    const password = cleanText(value.password, 300);
    if (!server || !username || !password) return null;
    return {
      name,
      kind: "xtream",
      url: "",
      epgUrl: "",
      xtream: { server, username, password },
    };
  }
  const url = webAddress(value.url);
  if (value.kind !== "m3u" || !url) return null;
  return {
    name,
    kind: "m3u",
    url,
    epgUrl: webAddress(value.epg),
    xtream: empty,
  };
}

const record = (value: Json | undefined): Record<string, Json> | null =>
  value && typeof value === "object" && !Array.isArray(value) ? value : null;

const keyText = (value: Json): value is string =>
  typeof value === "string" && /^[\x21-\x7e]{1,2000}$/.test(value);

/** A setting kept by its dotted path, such as webhooks.discordUrl. */
function readPath(settings: Settings, path: string): unknown {
  return path.split(".").reduce<unknown>((at, part) => (record(at as Json) ?? {})[part], settings);
}

function patchPath(settings: Settings, path: string, value: string): Partial<Settings> {
  const [top, inner] = path.split(".") as [keyof Settings, string | undefined];
  if (!inner) return { [top]: value };
  return {
    [top]: { ...(settings[top] as object), [inner]: value },
  } as Partial<Settings>;
}

export function vaultLines(stores: VaultStores): SyncLine[] {
  const sealed = (
    key: string,
    values: () => Record<string, Json> | null,
    write: SyncLine["write"],
    away?: SyncLine["away"],
    more?: Pick<SyncLine, "late" | "unplaced" | "lacks">,
  ) => sealedLine(key, () => (stores.ready() ? values() : null), write, away, more);
  // A sign-out or a refresh that failed on one device never signs the others out; the newest
  // sign-in arrives when any device refreshes it.
  const session = (name: SessionName) =>
    sealed(
      `key|${name}`,
      () => {
        const value = stores.sessions[name].get();
        return value === null ? {} : { [`key|${name}`]: value };
      },
      (changes) => {
        const value = record(changes[`key|${name}`]);
        if (value) stores.sessions[name].set(value);
      },
      () => true,
    );
  const ownPaths = [...OWN_KEYS, ...SECRET_NESTED_PATHS];
  const keyed = () => {
    const keys = stores.playlistKeys();
    if (!keys) return null;
    const out: Record<string, Json> = {};
    for (const list of stores.playlists()) {
      const key = keys.get(list.id);
      if (key && list.kind !== "epg") out[`live.list|${key}`] = playlistValue(list);
    }
    return out;
  };
  return [
    sealed(
      "live.list|",
      keyed,
      (changes) => {
        const keys = stores.playlistKeys();
        if (!keys) return;
        for (const [key, value] of Object.entries(changes)) {
          const held = [...keys].flatMap(([id, own]) => (`live.list|${own}` === key ? [id] : []));
          if (value === null) {
            for (const id of held) stores.removePlaylist(id);
            continue;
          }
          const form = playlistForm(value);
          if (!form) continue;
          // A new password or name on the same list: the list keeps its id, and so its favorites.
          for (const id of held) stores.addPlaylist(() => materializePlaylistEntry(id, form));
          if (held.length > 0) continue;
          // Here without its login: it gets that back, and keeps its favorites.
          const whole = materializePlaylistEntry("", form);
          const bare = stores.playlists().filter((list) => lostFrom(list, whole));
          const known = knownKeys();
          const own =
            bare.find((list) => `live.list|${known[list.id]}` === key) ??
            bare.find((list) => list.name === form.name) ??
            (bare.length === 1 ? bare[0] : undefined);
          stores.addPlaylist((id) => materializePlaylistEntry(own?.id ?? id, form, own));
        }
      },
      undefined,
      {
        lacks: (key) => {
          const known = knownKeys();
          return stores
            .playlists()
            .some((list) => lostLogin(list) && `live.list|${known[list.id]}` === key);
        },
      },
    ),
    ...Object.entries(KEYS).map(([key, name]) =>
      sealed(
        key,
        () => {
          const value = stores.settings()[name];
          return value ? { [key]: value } : {};
        },
        (changes) => {
          const value = changes[key];
          if (value === null) stores.update({ [name]: "" });
          else if (typeof value === "string" && /^[\x21-\x7e]{4,400}$/.test(value))
            stores.update({ [name]: value });
        },
        undefined,
        { lacks: () => stores.keyLost?.(name) === true },
      ),
    ),
    sealed(
      OWN_PREFIX,
      () => {
        const out: Record<string, Json> = {};
        for (const path of ownPaths) {
          const value = readPath(stores.settings(), path);
          if (typeof value === "string" && value) out[OWN_PREFIX + path] = value;
        }
        return out;
      },
      (changes) => {
        let settings = stores.settings();
        const patch: Partial<Settings> = {};
        for (const [key, value] of Object.entries(changes)) {
          const path = key.slice(OWN_PREFIX.length);
          if (!(ownPaths as string[]).includes(path)) continue;
          if (value !== null && !keyText(value)) continue;
          const next = patchPath(settings, path, value ?? "");
          Object.assign(patch, next);
          settings = { ...settings, ...next };
        }
        if (Object.keys(patch).length > 0) stores.update(patch);
      },
      undefined,
      { lacks: (key) => stores.keyLost?.(key.slice(OWN_PREFIX.length)) === true },
    ),
    ...(["trakt", "simkl", "anilist", "mal", "stremio"] as const).map(session),
    // Subling's own sign-in (its word sync), like the sign-ins above: a sign-out stays here.
    sealed(
      "key|subling",
      (): Record<string, Json> | null => {
        const value = stores.subling ? stores.subling.get() : null;
        if (value === undefined) return null;
        return value === null ? {} : { "key|subling": value };
      },
      (changes) => {
        const value = record(changes["key|subling"]);
        if (value) stores.subling?.set(value);
      },
      () => true,
    ),
    sealed(
      "key|pin",
      (): Record<string, Json> | null => {
        if (stores.pinBusy?.()) return null;
        const pin = stores.pin();
        return pin ? { "key|pin": pin } : {};
      },
      (changes) => {
        const pin = changes["key|pin"];
        if (pin === null) stores.setPin(null);
        else if (typeof pin === "string" && /^\S{1,64}$/.test(pin)) stores.setPin(pin);
      },
      // A PIN set before this version was never kept as typed, and that says nothing.
      () => stores.pin() === undefined,
      // Pier may have closed while it was being set. Then it is asked for again.
      { late: true, unplaced: stores.pinUnplaced ?? (() => "again") },
    ),
    // The iPhone's separate parental PIN (key|pin|parental) has no line here: these apps lock
    // their tabs with the profile PIN, which is key|pin. Like the Apple TV, they leave it alone.
    sealed(
      SERVER_PREFIX,
      () => {
        const held = stores.servers();
        return held && serverValues(held);
      },
      (changes) => stores.placeServers(changes),
      () => stores.serversAway(),
      { late: true, unplaced: stores.serverUnplaced },
    ),
    {
      key: ADDON_PREFIX,
      read: () => {
        const list = stores.ready() ? stores.addons() : null;
        if (!list) return null;
        const out: Record<string, Json> = {};
        list.forEach(({ url, off, n: given }, at) => {
          const n = given ?? at;
          out[addonKey(url)] = off ? { url, n, off: true } : { url, n };
        });
        return out;
      },
      away: () => stores.addonsBorrowed?.() === true,
      gone: () => stores.addonsGone?.() ?? {},
      // An addon that couldn't be installed yet is tried again at the next look. Until it is here
      // the places of the others mean nothing: each keeps the one that was agreed on.
      retry: true,
      late: true,
      fit: (held, known) => {
        const missing = Object.entries(known).filter(
          ([key, value]) => !(key in held) && stores.addonMissing?.(key, value),
        ).length;
        if (missing === 0) return held;
        return Object.fromEntries(
          Object.entries(held).map(([key, value]) => {
            const own = record(value);
            const agreed = record(known[key])?.n;
            if (!own) return [key, value];
            return [key, { ...own, n: agreed ?? Number(own.n) + missing }];
          }),
        );
      },
      write: (changes, at, _before, agreed) => stores.placeAddons(changes, agreed, at),
    },
    sealed(
      "together",
      () => {
        const address = stores.settings().togetherRelayUrl;
        const out: Record<string, Json> = {};
        if (address) out.together = address;
        return out;
      },
      (changes) => {
        const value = changes.together;
        if (value === null) stores.update({ togetherRelayUrl: "" });
        else if (typeof value === "string" && /^(?:wss?|https?):\/\/[^\s@]+$/.test(value))
          stores.update({ togetherRelayUrl: value });
      },
    ),
  ];
}
