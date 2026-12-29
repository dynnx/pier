import { ownListOf } from "@/lib/backup-own-lists";
import { HIDDEN_RECENTS_KEY as HIDDEN, listOwners, ownListKey, readOwnList } from "@/lib/own-lists";
import {
  flushLocalJson,
  forgetLocalJson,
  localJsonClosed,
  localJsonUnsaved,
  peekClosedJson,
  writeClosedJson,
  writeLocalJson,
} from "./local-store";
import { closeOwnMusicLists, hasOnlyShown, openOwnMusicList } from "./own-list";
import { musicDestinationIdentity, uniqueMusicRecents } from "./recent-identity";

type Row = Record<string, unknown>;

/**
 * The Music lists that are files of the desktop app, each under the name it has in a backup. That
 * is also the name it once had in localStorage, so an older version can restore it. The list of one
 * person has the profile behind its name.
 */
type MusicList = {
  store: string;
  join: (own: unknown, saved: unknown) => unknown;
  kidsToo?: boolean;
};
const LISTS: Record<string, MusicList> = {
  "harbor.music.liked-artists.v1": {
    store: "liked-artists",
    join: (own, saved) => added(own, saved, ["key"]),
  },
  "harbor.music.artist-blocks.v1": {
    store: "artist-blocks",
    join: (own, saved) => added(own, saved, ["key", "match"]),
    kidsToo: true,
  },
  "harbor.music.recent-destinations.v1": { store: "recent-destinations", join: joinDestinations },
  "harbor.music.recent-contexts.v1": { store: "recent-contexts", join: joinContexts },
};
// The most of each that the app keeps.
const DESTINATIONS = 12;
const CONTEXTS = 200;
const LINKS = 8000;
const HIDDEN_LIMIT = 200;

const inApp = () => typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
const row = (value: unknown): Row =>
  value && typeof value === "object" && !Array.isArray(value) ? (value as Row) : {};
const rows = (value: unknown): Row[] =>
  Array.isArray(value) ? value.map(row).filter((one) => Object.keys(one).length > 0) : [];
const named = (value: unknown) => typeof value === "string" && value !== "";

/** What is here, and behind it what only the file has. */
function added(own: unknown, saved: unknown, names: string[]): Row[] {
  const out = rows(own);
  for (const one of rows(saved))
    if (
      names.every((name) => named(one[name])) &&
      named(one.name) &&
      !out.some((here) => names.some((name) => here[name] === one[name]))
    )
      out.push(one);
  return out;
}

function joinDestinations(own: unknown, saved: unknown): Row[] {
  type Destination = Parameters<typeof musicDestinationIdentity>[0] & { at: number };
  const known = (list: unknown) =>
    uniqueMusicRecents(
      rows(list).filter(
        (one) => named(one.kind) && named(one.id) && named(one.name) && typeof one.at === "number",
      ) as unknown as Destination[],
      musicDestinationIdentity,
    );
  const here = known(own);
  const ids = new Set(here.map(musicDestinationIdentity));
  const more = known(saved).filter((one) => !ids.has(musicDestinationIdentity(one)));
  return [...here, ...more].slice(0, DESTINATIONS) as unknown as Row[];
}

function joinContexts(own: unknown, saved: unknown): Row {
  const idOf = (one: Row) => `${one.kind}:${one.id}`;
  const good = (one: Row) => named(one.kind) && named(one.id);
  const here = rows(row(own).contexts);
  const ids = new Set(here.map(idOf));
  const contexts = [
    ...here,
    ...rows(row(saved).contexts).filter(
      (one) => good(one) && named(one.name) && !ids.has(idOf(one)),
    ),
  ].slice(0, CONTEXTS);
  const held = new Set(contexts.map(idOf));
  const links = rows(row(own).links);
  const keys = new Set(links.map((one) => one.key));
  for (const one of rows(row(saved).links))
    if (good(one) && named(one.key) && !keys.has(one.key) && held.has(idOf(one))) links.push(one);
  return { contexts, links: links.slice(0, LINKS) };
}

const KEY_NAME =
  /[?&;#](?:[upts]|pw|[^=&;#/?]*(?:token|key|auth|pass|pwd|user|secret|sig|session|credential|jwt)[^=&;#/?]*)=/i;
const LOGIN = /\/\/[^/?#]*@|^[^/?#\\]*:[^/?#\\]*@/;

/** Whether an address can hold a sign-in, itself or in an address inside it. */
function holdsKey(address: string): boolean {
  let text = address;
  for (let depth = 0; depth < 5; depth++) {
    if (KEY_NAME.test(text) || LOGIN.test(text)) return true;
    const inside = text.replace(/%([0-9a-f]{2})/gi, (_all, code: string) =>
      String.fromCharCode(Number.parseInt(code, 16)),
    );
    if (inside === text) return false;
    text = inside;
  }
  return true;
}

/** `value` without an address that can hold a sign-in to somebody's own music server. */
function withoutKeys(value: unknown, name = ""): unknown {
  if (typeof value === "string") {
    if (name === "playbackUrl") return undefined;
    const address = name === "artwork" || /^(?:[a-z][a-z0-9+.-]*:)?\/\//i.test(value.trim());
    return address && !/^data:/i.test(value) && holdsKey(value) ? "" : value;
  }
  if (Array.isArray(value))
    return value.map((one) => withoutKeys(one, name)).filter((one) => one !== "");
  if (!value || typeof value !== "object") return value;
  return Object.fromEntries(
    Object.entries(value).map(([field, held]) => [field, withoutKeys(held, field)]),
  );
}

/**
 * Somebody's list, also from a file that could not be opened at the start but can be now. The lists
 * on screen are without it, so the file stays closed for them.
 */
async function openLater(store: string, key: string, owner: string, kidsToo?: boolean) {
  const list = await openOwnMusicList(store, key, owner, kidsToo);
  if (!list.closed) return list;
  const name = ownListKey(store, owner);
  const held = await peekClosedJson(localJsonClosed(name) ? name : store);
  return held === null
    ? list
    : { ...list, held, closed: false, unread: hasOnlyShown(store, owner) };
}

/**
 * Everybody's lists as text by name, and those of all together under the old one. `unread`: one of
 * them is there but can't be read, or not all of it.
 */
export async function musicListsForBackup(): Promise<{
  data: Record<string, string>;
  unread: boolean;
}> {
  const data: Record<string, string> = {};
  let unread = false;
  if (!inApp()) return { data, unread };
  for (const [key, { store, join, kidsToo }] of Object.entries(LISTS)) {
    let all: unknown = null;
    for (const owner of listOwners()) {
      const list = await openLater(store, key, owner, kidsToo);
      if (list.unread) unread = true;
      if (list.held === null) continue;
      const held = withoutKeys(list.held);
      data[ownListKey(key, owner)] = JSON.stringify(held);
      all = all === null ? held : join(all, held);
    }
    // An older version has one list for everybody.
    if (all !== null) data[key] = JSON.stringify(all);
  }
  return { data, unread };
}

const parsed = (text: string | null | undefined): unknown => {
  try {
    return JSON.parse(text ?? "null");
  } catch {
    return null;
  }
};

/** Takes out of `data`, which is about to be written, the lists that are files here. */
export function takeMusicLists(data: Record<string, string>): Record<string, string> {
  const lists: Record<string, string> = {};
  for (const key of Object.keys(data)) {
    const list = ownListOf(key);
    if (list?.base === HIDDEN) {
      const texts = (value: unknown) => (Array.isArray(value) ? value.filter(named) : []);
      const own = texts(parsed(readOwnList(HIDDEN, list.owner)));
      const more = texts(parsed(data[key])).filter((id) => !own.includes(id));
      data[key] = JSON.stringify([...more, ...own].slice(-HIDDEN_LIMIT));
    } else if (inApp() && list && LISTS[list.base]) {
      lists[key] = data[key];
      delete data[key];
    }
  }
  return lists;
}

/** Only adds: what is on this device stays as it is. False when one could not be put back. */
export async function restoreMusicLists(lists: Record<string, string>): Promise<boolean> {
  let all = true;
  const written: string[] = [];
  for (const [key, text] of Object.entries(lists)) {
    const { base, owner } = ownListOf(key)!;
    const { store, join, kidsToo } = LISTS[base];
    const saved = parsed(text);
    if (!saved) continue;
    const own = await openLater(store, base, owner, kidsToo);
    // What was left of a damaged file is beside it by now.
    if (own.closed) {
      // There may be more here, and it would be written over.
      console.warn(`[backup] the Music list ${store} here could not be read, so it stays as it is`);
      all = false;
      continue;
    }
    const name = ownListKey(store, owner);
    const joined = join(own.held, saved);
    if (localJsonClosed(name)) {
      try {
        await writeClosedJson(name, joined);
      } catch {
        all = false;
      }
      continue;
    }
    writeLocalJson(name, joined);
    written.push(name);
  }
  await flushLocalJson();
  return all && !written.some(localJsonUnsaved);
}

export async function forgetOwnMusicLists(id: string): Promise<void> {
  closeOwnMusicLists(id);
  for (const [key, { store }] of Object.entries(LISTS)) {
    localStorage.removeItem(ownListKey(key, id));
    await forgetLocalJson(ownListKey(store, id)).catch(() => {});
  }
}
