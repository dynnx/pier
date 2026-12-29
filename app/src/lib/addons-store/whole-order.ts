import { activeProfileId } from "@/lib/active-profile-id";
import { subscribeWhoIsHere } from "@/lib/child-open";
import { durableSetItem } from "@/lib/durable-store";
import { ADDON_PREFIX, addonKey } from "@/lib/tv-link/addon-key";

/**
 * The order of everything that is installed: Stremio add-ons, plugins, manga and book sources and
 * video sites. The order of the Stremio add-ons among themselves is still kept where it always was
 * (reorder.ts), for their account and for older versions; this list says what stands between them.
 * Without it everything is in the order it had before there was one. Each profile has its own.
 */
const WHOLE_KEY = "harbor.addonOrder.all.";
/** As many as fit in one synced value. */
const MOST = 2500;

/** What stands for one add-on in the list, the same on every device. An address can hold a password. */
export type Place = { key: string; stremio?: boolean };
export type PartKind = "stream" | "manga" | "ebook" | "source" | "site" | "free";

const digest = (text: string): string => addonKey(text).slice(ADDON_PREFIX.length);

/** `copy`: an account can hold the same address more than once. */
export const stremioPlace = (url: string, copy = 0): Place => ({
  key: digest(copy ? `${url}#${copy}` : url),
  stremio: true,
});
export const partPlace = (kind: PartKind, id: string): Place => ({ key: digest(`${kind}|${id}`) });

export const readOrder = (value: unknown): string[] | null =>
  Array.isArray(value)
    ? [...new Set(value.filter((key): key is string => /^[0-9a-f]{16}$/.test(String(key))))].slice(
        0,
        MOST,
      )
    : null;

const listeners = new Set<() => void>();
let revision = 0;
let held: { text: string | null; keys: string[] } = { text: null, keys: [] };

const textOf = (profile: string): string | null => {
  try {
    return localStorage.getItem(WHOLE_KEY + profile);
  } catch {
    return null;
  }
};
const parse = (text: string | null): string[] => {
  try {
    return (text && readOrder(JSON.parse(text) as unknown)) || [];
  } catch {
    return [];
  }
};

export function loadWholeOrder(profile = activeProfileId()): string[] {
  const text = textOf(profile);
  if (text !== held.text) held = { text, keys: parse(text) };
  return held.keys;
}

/** Goes up with every change, for answers that are kept in the order they were asked for in. */
export const wholeOrderRevision = (): number => revision;

/** The same for answers that are also kept on disk: nothing while there is no order. */
export const wholeOrderMark = (): string => {
  const keys = loadWholeOrder();
  return keys.length ? `~${digest(keys.join())}` : "";
};

function changed(): void {
  told = textOf(activeProfileId());
  revision += 1;
  for (const listener of listeners) listener();
}
/** What was read from last. Somebody else's order counts as a change too. */
let told: string | null = null;
if (typeof window !== "undefined") {
  told = textOf(activeProfileId());
  subscribeWhoIsHere(() => {
    if (textOf(activeProfileId()) !== told) changed();
  });
}

export function subscribeWholeOrder(listener: () => void): () => void {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}

export function saveWholeOrder(keys: string[], profile = activeProfileId()): void {
  const next = readOrder(keys) ?? [];
  const now = loadWholeOrder(profile);
  if (next.length === now.length && next.every((key, i) => key === now[i])) return;
  try {
    durableSetItem(WHOLE_KEY + profile, JSON.stringify(next));
  } catch (error) {
    console.warn("[addons] couldn't persist the order of all add-ons", error);
    return;
  }
  if (profile === activeProfileId()) changed();
  if (typeof window !== "undefined") window.dispatchEvent(new Event("harbor:addon-list-saved"));
}

/** `inside` in its new order, in the spots its members have among `all`. */
export function refill<T>(all: readonly T[], inside: readonly T[]): T[] {
  const members = new Set(inside);
  const next = inside[Symbol.iterator]();
  return all.map((one) => (members.has(one) ? (next.next().value as T) : one));
}

/**
 * The items in the saved order. One without a place keeps its spot. Stremio add-ons stay in the
 * order they come in, whatever stands between them. One nobody has placed yet goes to the end; a
 * Stremio add-on that was put between others elsewhere goes behind the one before it there.
 */
export function inWholeOrder<T>(
  items: T[],
  placeOf: (item: T) => Place | null,
  saved: readonly string[] = loadWholeOrder(),
): T[] {
  if (!saved.length) return items;
  const at = new Map(saved.map((key, i) => [key, i]));
  const all = items.flatMap((item) => {
    const place = placeOf(item);
    return place ? [{ item, stremio: !!place.stremio, at: at.get(place.key) }] : [];
  });
  const known = all.filter((one) => one.at !== undefined).sort((a, b) => a.at! - b.at!);
  const stremio = all.filter((one) => one.stremio);
  const out = refill(
    known,
    stremio.filter((one) => one.at !== undefined),
  );
  const last = stremio.map((one) => one.at !== undefined).lastIndexOf(true);
  stremio.slice(0, last + 1).forEach((one, i) => {
    if (one.at !== undefined) return;
    if (i) out.splice(out.indexOf(stremio[i - 1]!) + 1, 0, one);
    else out.splice(out.indexOf(stremio.find((other) => other.at !== undefined)!), 0, one);
  });
  const placed = new Set(out);
  const sorted = [...out, ...all.filter((one) => !placed.has(one))].map((one) => one.item);
  if (sorted.length === items.length) return sorted;
  return refill(items, sorted);
}

/** Saves the order of what is on screen. What other devices have, or had, keeps its spot. */
export function saveShownOrder(shown: string[]): void {
  const queue = [...shown];
  const visible = new Set(shown);
  const merged = loadWholeOrder().map((key) => (visible.has(key) ? queue.shift()! : key));
  // Each one that was not in the list yet pushed another off its spot.
  saveWholeOrder([...merged, ...queue]);
}

/** The Stremio add-ons were put in this order somewhere else; they trade spots among themselves. */
export function followStremioOrder(urls: string[]): void {
  const now = loadWholeOrder();
  const there = new Set(now);
  const keys = [...new Set(urls.map((url) => stremioPlace(url).key))].filter((key) =>
    there.has(key),
  );
  if (keys.length > 1) saveWholeOrder(refill(now, keys));
}

/** An add-on that was set up anew has another address and keeps its spot. */
export function replaceInWholeOrder(oldUrls: string[], newUrl: string): void {
  const now = loadWholeOrder();
  const fresh = stremioPlace(newUrl).key;
  const old = new Set(oldUrls.map((url) => stremioPlace(url).key));
  if (now.includes(fresh) || !now.some((key) => old.has(key))) return;
  saveWholeOrder(now.map((key) => (old.has(key) ? fresh : key)));
}
