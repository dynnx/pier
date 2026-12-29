import {
  appendMissingAvatars,
  loadAvatarPacks,
  type AvatarPack,
  type AvatarPackItem,
} from "@/lib/avatars/packs";
import { cleanAddresses, cleanText } from "@/lib/backup-addresses";
import { artworkChoice, type ArtworkChoice, type ArtworkRole } from "@/lib/custom-artwork-data";
import { loadArtworkBlob, readArtworkChoices, saveArtwork } from "@/lib/custom-artwork-store";
import {
  ebookExtensionsKnown,
  ebookRepoUrls,
  installedEBookPlugins,
  loadEBookExtensions,
  restoreEBookExtensions,
} from "@/lib/ebook/extensions";
import { knownNewer } from "@/lib/known-newer";
import * as manga from "@/lib/manga/plugins/store";
import * as mangayomi from "@/lib/manga/sources/mangayomi/store";
import { getSecret } from "@/lib/secret-store";
import type { RestorePart } from "@/lib/restore-missing";
import { SECRET_PREFIX } from "@/lib/streams/plugins/source";
import {
  keepTitlePicture,
  readTitlePictures,
  savedTitlePictures,
  type TitlePicture,
} from "@/lib/title-pictures";
import * as streams from "@/lib/streams/plugins/store";
import * as sites from "@/lib/video-sites/store";

type Row = Record<string, unknown>;
export type ExtensionKind = "manga" | "mangayomi" | "ebook" | "stream" | "site";
export type SavedExtensions = { plugins: Row[]; repos: Row[] };

/** What the browser database holds besides fonts and themes, as it goes in a backup file. */
export type BackupExtras = {
  artwork?: Partial<Record<ArtworkRole, { choice: ArtworkChoice; data: string }>>;
  /** The person's own pictures for titles, by id. */
  titlePictures?: Record<string, TitlePicture>;
  avatarPacks?: AvatarPack[];
  extensions?: Partial<Record<ExtensionKind, SavedExtensions>>;
};

export type ExtrasWanted = {
  artwork: boolean;
  avatars: boolean;
  /** Manga and book extensions. */
  reading: boolean;
  /** Stream extensions and video sites. */
  watching: boolean;
  /** Also what was typed into an extension's settings, which can be a password. */
  signIns: boolean;
};

/** Past these the file would get too big to write and open again. */
export const AVATARS_LIMIT = 48 * 1024 * 1024;
export const EXTENSIONS_LIMIT = 48 * 1024 * 1024;

const ROLES: ArtworkRole[] = ["loading", "launch"];
const ARTWORK_DATA_RE = /^data:([\w/+.-]*);base64,([A-Za-z0-9+/]*={0,2})$/;
const AVATAR_DATA_RE = /^(?:data:image\/|https:\/\/)/;

type Kind = {
  /** Null when they could not be read. */
  read: () => Promise<SavedExtensions | null>;
  held: () => Row[];
  save: (plugin: Row) => Promise<void>;
  saveRepo?: (repo: Row) => Promise<void>;
  /** The field with the code, and the one with what the person typed. */
  code: string;
  typed?: string;
  /** The same, where the password fields are kept apart. A key can still be in any other one. */
  settings?: string;
  /** What else an update keeps. */
  keeps?: string[];
};

const rows = (list: readonly object[]) => list as Row[];
const urls = (list: string[]) => list.map((url) => ({ url }));

const KINDS: Record<ExtensionKind, Kind> = {
  manga: {
    read: async () => {
      const plugins = rows(await manga.loadInstalledPlugins());
      return manga.installedPluginsKnown()
        ? { plugins, repos: urls(await manga.loadRepoUrls()) }
        : null;
    },
    held: () => rows(manga.installedPluginsSync()),
    save: (plugin) => manga.savePlugin(plugin as never),
    saveRepo: (repo) => manga.saveRepoUrl(repo.url as string),
    code: "source",
    typed: "config",
  },
  mangayomi: {
    read: async () => {
      const plugins = rows(await mangayomi.loadMangayomiSources());
      return mangayomi.mangayomiSourcesKnown() ? { plugins, repos: [] } : null;
    },
    held: () => rows(mangayomi.mangayomiSourcesSync()),
    save: (plugin) => mangayomi.saveMangayomiSource(plugin as never),
    code: "source",
  },
  ebook: {
    read: async () => {
      await loadEBookExtensions();
      return ebookExtensionsKnown()
        ? {
            plugins: rows(installedEBookPlugins()),
            repos: urls(ebookRepoUrls()),
          }
        : null;
    },
    held: () => rows(installedEBookPlugins()),
    save: (plugin) => restoreEBookExtensions([plugin as never], []),
    saveRepo: (repo) => restoreEBookExtensions([], [repo.url as string]),
    code: "source",
    typed: "config",
  },
  stream: {
    read: async () => {
      const plugins = rows(await streams.loadInstalledStreamPlugins());
      return streams.installedStreamPluginsKnown()
        ? { plugins, repos: rows(await streams.loadStreamRepoRecords()) }
        : null;
    },
    held: () => rows(streams.installedStreamPluginsSync()),
    save: (plugin) => streams.saveStreamPlugin(plugin as never),
    saveRepo: (repo) => streams.saveStreamRepoRecord(repo as never),
    code: "code",
    settings: "settingsValues",
    keeps: ["learnedHosts", "limitHosts"],
  },
  site: {
    // What a site's plugin remembers for itself, a sign-in for one, stays on this device.
    read: async () => {
      const plugins = rows(await sites.loadSites());
      return sites.sitesKnown() ? { plugins, repos: [] } : null;
    },
    held: () => rows(sites.sitesSync()),
    save: (plugin) => sites.saveSite(plugin as never),
    code: "script",
    typed: "settings",
  },
};

const READING: ExtensionKind[] = ["manga", "mangayomi", "ebook"];
const WATCHING: ExtensionKind[] = ["stream", "site"];

/** One thing that can't be read must not keep a person from backing up all the rest. */
async function attempt<T>(what: string, work: () => Promise<T>): Promise<T | undefined> {
  try {
    return await work();
  } catch (error) {
    console.warn(`[backup] ${what} failed`, error);
    return undefined;
  }
}

async function dataUrl(blob: Blob): Promise<string> {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let text = "";
  for (let i = 0; i < bytes.length; i += 0x8000)
    text += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return `data:${blob.type};base64,${btoa(text)}`;
}

function blobFrom(data: string): Blob {
  const [, type, body] = ARTWORK_DATA_RE.exec(data)!;
  return new Blob([Uint8Array.from(atob(body), (c) => c.charCodeAt(0))], {
    type,
  });
}

const short = new WeakSet<BackupExtras>();
/** Whether an avatar pack or extension stayed out of these, made just now, because of its size. */
export const hasShortExtras = (extras: BackupExtras | undefined): boolean =>
  !!extras && short.has(extras);

/** Small ones first, so one huge pack doesn't keep out all the others. */
function thatFit<T>(list: T[], limit: number, what: string, tooBig: () => void): T[] {
  let size = 0;
  return list
    .map((value) => ({ value, size: JSON.stringify(value).length }))
    .sort((a, b) => a.size - b.size)
    .flatMap((one) => {
      size += one.size;
      if (size <= limit) return [one.value];
      console.warn(`[backup] ${what} too big to go along`);
      tooBig();
      return [];
    });
}

async function savedArtwork(): Promise<BackupExtras["artwork"]> {
  const artwork: NonNullable<BackupExtras["artwork"]> = {};
  const choices = readArtworkChoices();
  for (const role of ROLES) {
    const choice = choices[role];
    if (!choice) continue;
    const data = await attempt("reading the artwork", async () =>
      dataUrl(await loadArtworkBlob(choice.id)),
    );
    if (data) artwork[role] = { choice, data };
  }
  return Object.keys(artwork).length ? artwork : undefined;
}

/** `saved` with the addresses of this device where the file only has them without the sign-in. */
function ownAddresses(saved: unknown, here: unknown, field = ""): unknown {
  if (typeof saved === "string")
    return typeof here === "string" && saved !== here && cleanText(here, field) === saved
      ? here
      : saved;
  if (Array.isArray(saved))
    return Array.isArray(here) ? saved.map((one, i) => ownAddresses(one, here[i], field)) : saved;
  const [row, own] = [object(saved), object(here)];
  if (!row || !own) return saved;
  return Object.fromEntries(
    Object.entries(row).map(([name, one]) => [name, ownAddresses(one, own[name], name)]),
  );
}

/** The extension without anything typed in that could be a password, a key or a token. */
function withoutTyped({ code, typed, settings }: Kind, plugin: Row): Row {
  const copy = { ...plugin };
  if (typed) delete copy[typed];
  if (settings) {
    // What was only switched on or off is no sign-in.
    copy[settings] = Object.fromEntries(
      Object.entries(object(plugin[settings]) ?? {}).filter(([, v]) => typeof v === "boolean"),
    );
    copy.secretKeys = [];
  }
  return cleanAddresses(copy, code) as Row;
}

const withoutLogins = ({ code }: Kind, repos: Row[]): Row[] =>
  repos
    .filter((repo) => cleanText(repo.url as string, "url") === repo.url)
    .map((repo) => cleanAddresses(repo, code) as Row);

/** What a file has, without anything typed into an extension's settings and no login in an address. */
export function extrasWithoutSignIns(extras: BackupExtras): BackupExtras {
  if (!extras.extensions) return extras;
  const extensions = Object.fromEntries(
    Object.entries(extras.extensions).map(([name, { plugins, repos }]) => {
      const kind = KINDS[name as ExtensionKind];
      return [
        name,
        {
          plugins: plugins.map((plugin) => withoutTyped(kind, plugin)),
          repos: withoutLogins(kind, repos),
        },
      ];
    }),
  );
  return { ...extras, extensions };
}

async function savedExtensions(
  kinds: ExtensionKind[],
  signIns: boolean,
  tooBig: () => void,
): Promise<BackupExtras["extensions"]> {
  const all: { kind: ExtensionKind; plugin: Row }[] = [];
  const extensions: NonNullable<BackupExtras["extensions"]> = {};
  for (const kind of kinds) {
    const { read } = KINDS[kind];
    const saved = await attempt(`reading the ${kind} extensions`, read);
    if (!saved) {
      console.warn(`[backup] the ${kind} extensions could not be read`);
      continue;
    }
    const repos = signIns ? saved.repos : withoutLogins(KINDS[kind], saved.repos);
    if (repos.length) extensions[kind] = { plugins: [], repos };
    for (const plugin of saved.plugins)
      all.push({ kind, plugin: signIns ? plugin : withoutTyped(KINDS[kind], plugin) });
  }
  for (const { kind, plugin } of thatFit(all, EXTENSIONS_LIMIT, "an extension is", tooBig))
    (extensions[kind] ??= { plugins: [], repos: [] }).plugins.push(plugin);
  return Object.keys(extensions).length ? extensions : undefined;
}

/** Undefined when there is nothing to save. */
export async function buildExtras(wanted: ExtrasWanted): Promise<BackupExtras | undefined> {
  if (typeof indexedDB === "undefined") return undefined;
  const extras: BackupExtras = {};
  const tooBig = () => void short.add(extras);
  if (wanted.artwork) {
    const artwork = await savedArtwork();
    if (artwork) extras.artwork = artwork;
    const own = Object.entries((await savedTitlePictures()) ?? {});
    const fit = thatFit(own, AVATARS_LIMIT, "an own picture is", tooBig);
    if (fit.length) extras.titlePictures = Object.fromEntries(fit);
  }
  if (wanted.avatars) {
    const packs = await attempt("reading the avatar packs", loadAvatarPacks);
    if (packs?.length)
      extras.avatarPacks = thatFit(packs, AVATARS_LIMIT, "an avatar pack is", tooBig);
  }
  const kinds = [...(wanted.reading ? READING : []), ...(wanted.watching ? WATCHING : [])];
  const extensions = await savedExtensions(kinds, wanted.signIns, tooBig);
  if (extensions) extras.extensions = extensions;
  return Object.keys(extras).length || short.has(extras) ? extras : undefined;
}

const object = (value: unknown): Row | null =>
  value && typeof value === "object" && !Array.isArray(value) ? (value as Row) : null;
const list = (value: unknown): Row[] =>
  Array.isArray(value) ? value.map(object).filter((one) => one !== null) : [];
const named = (value: unknown): value is string => typeof value === "string" && value !== "";

function readPack(row: Row): AvatarPack | null {
  if (!named(row.id) || typeof row.name !== "string") return null;
  const items = list(row.items).filter(
    (item) =>
      named(item.id) &&
      typeof item.name === "string" &&
      typeof item.data === "string" &&
      AVATAR_DATA_RE.test(item.data),
  ) as AvatarPackItem[];
  const createdAt = Number(row.createdAt) || 0;
  return items.length ? { id: row.id, name: row.name, createdAt, items } : null;
}

/** Only what has the right shape; undefined when that is nothing. */
export function readExtras(value: unknown): BackupExtras | undefined {
  const from = object(value);
  if (!from) return undefined;
  const extras: BackupExtras = {};
  const artwork = object(from.artwork);
  if (artwork)
    for (const role of ROLES) {
      const own = object(artwork[role]);
      const choice = artworkChoice(own?.choice);
      if (choice && typeof own?.data === "string" && ARTWORK_DATA_RE.test(own.data))
        (extras.artwork ??= {})[role] = { choice, data: own.data };
    }
  const pictures = readTitlePictures(from.titlePictures);
  if (Object.keys(pictures).length) extras.titlePictures = pictures;
  const packs = list(from.avatarPacks).flatMap((row) => readPack(row) ?? []);
  if (packs.length) extras.avatarPacks = packs;
  const extensions = object(from.extensions);
  for (const kind of Object.keys(KINDS) as ExtensionKind[]) {
    const saved = object(extensions?.[kind]);
    if (!saved) continue;
    const plugins = list(saved.plugins).filter((p) => named(p.id) && named(p[KINDS[kind].code]));
    const repos = list(saved.repos).filter((repo) => named(repo.url));
    if (plugins.length || repos.length) (extras.extensions ??= {})[kind] = { plugins, repos };
  }
  return Object.keys(extras).length ? extras : undefined;
}

/** Only a name whose picture is certainly gone counts as none. One that can't be read now is there. */
async function hasOwnArtwork(role: ArtworkRole): Promise<boolean> {
  const choice = readArtworkChoices()[role];
  if (!choice) return false;
  return loadArtworkBlob(choice.id).then(
    () => true,
    (error) => (error as Error)?.message !== "missing",
  );
}

async function restoreArtwork(
  role: ArtworkRole,
  { choice, data }: { choice: ArtworkChoice; data: string },
): Promise<void> {
  if (await hasOwnArtwork(role)) return;
  // The other role can have a picture with this id, which has to stay.
  const taken = ROLES.some((one) => readArtworkChoices()[one]?.id === choice.id);
  await saveArtwork(role, taken ? { ...choice, id: crypto.randomUUID() } : choice, blobFrom(data));
}

const blank = (value: unknown) => value === undefined || value === null || value === "";

/** The settings the extension itself calls a switch or a choice. Not every kind keeps that. */
function notTyped(plugin: Row): Set<unknown> {
  const fields = [
    ...list(plugin.fields),
    ...list(object(plugin.foreign)?.fields),
    ...list(object(plugin.config)?.settings),
  ];
  return new Set(fields.filter((one) => (one.type ?? one.kind) !== "text").map((one) => one.key));
}

/**
 * A password must never go with somebody else's name or server, and which setting is one of those
 * can't be told from what it is called. So any text here that the file has otherwise counts.
 */
function typedOtherwise(here: Row, saved: Row, plugin: Row): boolean {
  const skip = notTyped(plugin);
  return Object.entries(here).some(
    ([name, value]) =>
      !blank(value) &&
      !skip.has(name) &&
      !/^(?:true|false)$/.test(String(value)) &&
      JSON.stringify(value) !== JSON.stringify(saved[name]),
  );
}

const secretOf = (id: unknown, name: unknown) => `${SECRET_PREFIX}.${id}.${name}`;
const secretNames = (plugin: Row) =>
  (Array.isArray(plugin.secretKeys) ? plugin.secretKeys : []).filter(named);

/** Stream extensions keep their passwords in the secret store. */
export const isStreamSignIn = (key: string) => key.startsWith(`${SECRET_PREFIX}.`);

function streamSignedIn(here: Row, saved: Row | undefined): boolean {
  return (
    secretNames(here).some((name) => getSecret(secretOf(here.id, name)) !== null) ||
    typedOtherwise(object(here.settingsValues) ?? {}, object(saved?.settingsValues) ?? {}, here)
  );
}

/** Leaves out of `data`, which is about to be written, the passwords of those signed in here. */
export async function keepStreamSignIns(
  data: Record<string, string>,
  extras: BackupExtras | undefined,
): Promise<void> {
  const keys = Object.keys(data).filter(isStreamSignIn);
  if (!keys.length) return;
  await attempt("reading the stream extensions", KINDS.stream.read);
  const saved = extras?.extensions?.stream?.plugins ?? [];
  const signedIn = KINDS.stream.held().filter((here) =>
    streamSignedIn(
      here,
      saved.find((one) => one.id === here.id),
    ),
  );
  for (const key of keys)
    if (getSecret(key) !== null || signedIn.some((one) => key.startsWith(secretOf(one.id, ""))))
      delete data[key];
}

/** The extension as it should be here after the restore. */
function joinPlugin(kind: Kind, saved: Row, here: Row): Row {
  const version = (plugin: Row) =>
    kind === KINDS.site ? object(plugin.config)?.version : plugin.version;
  // The same id from another address is another extension, and gets no sign-in of this one.
  const same = (saved.repoUrl ?? saved.configUrl) === (here.repoUrl ?? here.configUrl);
  const newer = same && knownNewer(version(saved), version(here));
  const next = newer ? (ownAddresses(saved, here) as Row) : { ...here };
  if (newer) for (const name of kind.keeps ?? []) if (name in here) next[name] = here[name];

  const field = kind.typed ?? kind.settings;
  if (field) {
    const mine = object(here[field]) ?? {};
    const theirs = object(saved[field]) ?? {};
    const stays = !same || typedOtherwise(mine, theirs, here) || streamSignedIn(here, saved);
    const given = stays ? [] : Object.entries(theirs).filter(([name]) => blank(mine[name]));
    if (given.length) next[field] = { ...mine, ...Object.fromEntries(given) };
    else if (newer) next[field] = here[field] ?? {};
    if (kind.settings)
      next.secretKeys = [...new Set([...secretNames(here), ...(stays ? [] : secretNames(saved))])];
  }

  if (typeof saved.enabled === "boolean") next.enabled = saved.enabled;
  else if (newer && "enabled" in here) next.enabled = here.enabled;
  if (kind === KINDS.site && !!next.off !== !!saved.off) next.off = !!saved.off;
  return next;
}

/** Only adds: what is on this device stays, and a newer version of an extension takes its place.
 * Gives back what could not be restored. */
export async function restoreExtras(extras: BackupExtras): Promise<Set<RestorePart>> {
  const missing = new Set<RestorePart>();
  const put = async (part: RestorePart, what: string, work: () => Promise<unknown>) => {
    const done = await attempt(what, async () => {
      await work();
      return true;
    });
    if (!done) missing.add(part);
  };
  for (const role of ROLES) {
    const saved = extras.artwork?.[role];
    if (saved) await put("pictures", "restoring the artwork", () => restoreArtwork(role, saved));
  }
  for (const [id, picture] of Object.entries(extras.titlePictures ?? {}))
    await put("pictures", "restoring an own picture", () => keepTitlePicture(picture, id));
  for (const pack of extras.avatarPacks ?? [])
    await put("avatars", "restoring an avatar pack", () => appendMissingAvatars(pack));
  for (const [name, saved] of Object.entries(extras.extensions ?? {})) {
    const kind = KINDS[name as ExtensionKind];
    const { read, held, save, saveRepo, typed } = kind;
    const own = await attempt(`reading the ${name} extensions`, read);
    if (!own) {
      // There may be some here, and they would be written over.
      console.warn(
        `[backup] the ${name} extensions here could not be read, so they stay as they are`,
      );
      missing.add("extensions");
      continue;
    }
    for (const repo of saved.repos)
      if (!own.repos.some((one) => one.url === repo.url))
        await put("extensions", `restoring a ${name} address`, async () => saveRepo?.(repo));
    for (const plugin of saved.plugins)
      await put("extensions", `restoring a ${name} extension`, async () => {
        const here = held().find((one) => one.id === plugin.id);
        if (!here) return save(typed ? { ...plugin, [typed]: plugin[typed] ?? {} } : plugin);
        const next = joinPlugin(kind, plugin, here);
        if (JSON.stringify(next) !== JSON.stringify(here)) await save(next);
      });
  }
  return missing;
}
