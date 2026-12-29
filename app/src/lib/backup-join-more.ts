// The parts of a restore where several stores only make sense together: add-ons, the video files
// of this device, and what is kept with a Nuvio account. Here too it only adds.

import { localPathKey } from "./local-library/removals";

type Bag = Record<string, unknown>;
type Texts = Record<string, string>;
type Own = (key: string) => string | null;

const isBag = (value: unknown): value is Bag =>
  !!value && typeof value === "object" && !Array.isArray(value);

function read(text: string | null | undefined): unknown {
  try {
    return JSON.parse(text ?? "null");
  } catch {
    return null;
  }
}
const texts = (value: unknown): string[] =>
  Array.isArray(value) ? value.filter((item): item is string => typeof item === "string") : [];
const rows = (value: unknown): Bag[] | null => (Array.isArray(value) ? value.filter(isBag) : null);

/** What a store of this device says stays; without one here the file is left as it is. */
function keepOwn(data: Texts, own: Own, key: string): void {
  const held = own(key);
  if (held !== null) data[key] = held;
}
/** Nothing of the file: what waits there to be sent would now take things off an account. */
function onlyOwn(data: Texts, own: Own, key: string): void {
  const held = own(key);
  if (held !== null) data[key] = held;
  else delete data[key];
}

const INSTALLED = /^harbor\.installed-addons(\..+)?$/;
const DISABLED = "harbor.addons.disabled";
const HIDDEN = "harbor.addons.hidden.v1";
const WAITING = "harbor.addons.waiting.v1";
const ORDER = "harbor.addonOrder";

function joinAddons(data: Texts, own: Own): void {
  for (const key of Object.keys(data)) if (key.startsWith(WAITING)) onlyOwn(data, own, key);
  const returned = new Map<string, Set<string>>();
  for (const key of Object.keys(data)) {
    const match = INSTALLED.exec(key);
    const file = match ? rows(read(data[key])) : null;
    if (!match || !file) continue;
    const held = rows(read(own(key))) ?? [];
    const here = new Set(held.map((addon) => addon.transportUrl));
    const back = file.filter((addon) => !here.has(addon.transportUrl));
    data[key] = JSON.stringify([...held, ...back]);
    returned.set(match[1] ?? "", new Set(back.map((addon) => String(addon.transportUrl))));
  }
  for (const key of Object.keys(data)) {
    if (key !== DISABLED && !key.startsWith(`${DISABLED}.`)) continue;
    const held = read(own(key));
    const suffix = key.slice(DISABLED.length);
    const back = returned.get(suffix);
    // One that is on here stays on. One that comes back is as it was.
    if (held === null && own(`harbor.installed-addons${suffix}`) === null) continue;
    const off = texts(read(data[key])).filter((url) => back?.has(url));
    data[key] = JSON.stringify([...new Set([...texts(held), ...off])]);
  }
  for (const key of Object.keys(data)) if (key.startsWith(HIDDEN)) onlyOwn(data, own, key);
  for (const [suffix, back] of returned) {
    const key = `${HIDDEN}${suffix}`;
    const held = read(own(key));
    if (isBag(held))
      data[key] = JSON.stringify({
        ...held,
        urls: texts(held.urls).filter((url) => !back.has(url)),
      });
  }
  for (const key of Object.keys(data)) {
    if (key !== ORDER && !key.startsWith(`${ORDER}.all.`)) continue;
    const order = read(own(key));
    if (Array.isArray(order))
      data[key] = JSON.stringify([...new Set([...texts(order), ...texts(read(data[key]))])]);
  }
}

const FILES = "harbor.library.local.v1";
const FILES_REMOVED = "harbor.library.local.removed.v1";

function joinFiles(data: Texts, own: Own): void {
  const pathOf = (entry: Bag) => localPathKey(String(entry.path));
  const file = rows(read(data[FILES]));
  const held = rows(read(own(FILES))) ?? [];
  const here = new Set(held.map(pathOf));
  const back = (file ?? []).filter((entry) => !here.has(pathOf(entry)));
  if (file) data[FILES] = JSON.stringify([...held, ...back]);
  if (!file && data[FILES_REMOVED] === undefined) return;
  // Taken off here since: it is back now, so it isn't left out of the next scan either.
  const shown = new Set(back.map(pathOf));
  const removed = texts(read(own(FILES_REMOVED))).filter((path) => !shown.has(localPathKey(path)));
  data[FILES_REMOVED] = JSON.stringify(removed);
}

const NUVIO = "harbor.nuvio.";
const LIBRARY = "harbor.nuvio.library.";
const LIBRARY_PART = /^harbor\.nuvio\.library\.(cursor|pending_upsert|pending_delete|tombstone)\./;
const NUVIO_WAITING =
  /^harbor\.nuvio\.(library\.(pending_upsert|pending_delete|tombstone)|pending-sync|dismissedNextUp\.pending)\./;
/** Copies of what the account holds. It sends them again, so those of now stay. */
const NUVIO_COPIES =
  /^harbor\.nuvio\.(library\.cursor|watch_progress|watched_items|playback_items|local_progress|dismissedNextUp)\./;

const isLibrary = (key: string) => key.startsWith(LIBRARY) && !LIBRARY_PART.test(key);
const isList = (key: string) =>
  INSTALLED.test(key) ||
  key === DISABLED ||
  key.startsWith(`${DISABLED}.`) ||
  key === ORDER ||
  key === FILES ||
  key === FILES_REMOVED ||
  isLibrary(key);

/** What can't be read in the file is left out: it says nothing about what is here. */
export function leaveOutDamaged(data: Texts, own: Own, joined: (key: string) => boolean): void {
  for (const key of Object.keys(data)) {
    const value = isList(key) || joined(key) ? read(data[key]) : undefined;
    if (value === null || (isList(key) && !Array.isArray(value))) onlyOwn(data, own, key);
  }
}

/** What comes back in the library is sent to the account, which would take it off again. */
function joinNuvio(data: Texts, own: Own): void {
  for (const key of Object.keys(data)) {
    if (NUVIO_WAITING.test(key)) onlyOwn(data, own, key);
    else if (NUVIO_COPIES.test(key)) keepOwn(data, own, key);
  }
  const idOf = (item: unknown) => (isBag(item) ? String(item.content_id) : "");
  for (const key of Object.keys(data)) {
    const file = isLibrary(key) ? rows(read(data[key])) : null;
    if (!file) continue;
    const held = rows(read(own(key))) ?? [];
    const nothingHere = own(key) === null;
    const here = new Set(held.map(idOf));
    const part = (name: string) => `${LIBRARY}${name}.${key.slice(LIBRARY.length)}`;
    const off = ["pending_delete", "tombstone"].map(
      (name) => [part(name), rows(read(own(part(name))))] as const,
    );
    // Also one that is here already but still counts as taken off: this restore was cut short.
    const leaving = new Set(off.flatMap(([, items]) => items ?? []).map(idOf));
    // A new install only shows the list, and has nothing to send.
    const back = file.filter(
      (item) => leaving.has(idOf(item)) || (!nothingHere && !here.has(idOf(item))),
    );
    const returned = new Set(back.map(idOf));
    data[key] = JSON.stringify([...held, ...file.filter((item) => !here.has(idOf(item)))]);
    // An old file that doesn't name them would clear what still has to go out.
    for (const name of ["pending_upsert", "pending_delete", "tombstone"])
      keepOwn(data, own, part(name));
    if (back.length === 0) continue;
    const waiting = rows(read(own(part("pending_upsert")))) ?? [];
    const others = waiting.filter((item) => !returned.has(idOf(item)));
    data[part("pending_upsert")] = JSON.stringify([...others, ...back]);
    for (const [name, items] of off)
      if (items) data[name] = JSON.stringify(items.filter((item) => !returned.has(idOf(item))));
  }
}

/** Whether a key is joined here, together with others. */
export const joinsMore = (key: string): boolean =>
  INSTALLED.test(key) ||
  [DISABLED, HIDDEN, WAITING].some((name) => key.startsWith(name)) ||
  key === ORDER ||
  key === FILES ||
  key === FILES_REMOVED ||
  isLibrary(key) ||
  (key.startsWith(NUVIO) && (NUVIO_WAITING.test(key) || NUVIO_COPIES.test(key)));

export function joinMore(data: Texts, own: Own): void {
  joinAddons(data, own);
  if (data[FILES] !== undefined || data[FILES_REMOVED] !== undefined) joinFiles(data, own);
  joinNuvio(data, own);
}
