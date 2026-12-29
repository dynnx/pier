import {
  MAX_COLLECTIONS,
  MAX_COLLECTION_ITEMS,
  type Collection,
  type CollectionItem,
} from "@/lib/collections";
import { hashStr } from "@/lib/feed/daily-rows-types";
import { ownId } from "@/lib/tv-link/own-lines";

/** One collection as this device and the account last agreed on it. Texts are kept as marks. */
export type Agreed = { at: number; items: string[]; texts: Record<string, string> };

export type EditedCollection = {
  id: string;
  /** The collection when editing began: what is gone since then was taken off here. */
  before?: Collection | null;
  /** What the account last agreed on, also from an earlier start. Null when nothing is known. */
  agreed?: Agreed | null;
  /** Only the share switch decides this. Any other edit keeps what the account says. */
  shared?: boolean;
};

const TEXTS = ["description", "coverImage", "bgImage", "tags", "numbered"] as const;

const NONE = "";

/** Enough to see whether a text changed. A picture can be too big to keep a second time. */
function markOf(value: unknown): string {
  const text = JSON.stringify(value) ?? NONE;
  return text.length > 200 ? `${text.length}:${hashStr(text)}` : text;
}

export function agreedOf(entry: Collection): Agreed {
  const texts: Agreed["texts"] = {};
  for (const field of ["name", ...TEXTS] as const) texts[field] = markOf(entry[field]);
  return { at: entry.updatedAt, items: entry.items.map((item) => item.id), texts };
}

/** The copy here and the one in the account say the same, whoever changed them last. */
export function isSame(held: Collection, account: Collection): boolean {
  const [one, other] = [agreedOf(held), agreedOf(account)];
  return (
    JSON.stringify(one.texts) === JSON.stringify(other.texts) &&
    JSON.stringify([...one.items].sort()) === JSON.stringify([...other.items].sort())
  );
}

const isCopy = (entry: Collection): boolean => !!(entry.sourceHandle || entry.sourceId);

/** Devices tell each other names and titles, but no manga and no titles of their own files. */
const travels = (item: CollectionItem): boolean => item.type !== "manga" && ownId(item.id);

/** A collection that came from another device has no share mark, text, pictures or manga. */
const isBare = (held: Collection, account: Collection): boolean =>
  !isCopy(held) && account.shared === true && held.shared !== true;

function merged(held: Collection, account: Collection, edited: EditedCollection): Collection {
  const { agreed } = edited;
  const start = edited.before ? agreedOf(edited.before) : null;
  // Older than the last agreement, it says nothing any more.
  const opened = start && (!agreed || start.at >= agreed.at) ? start : null;
  const base = agreed ?? opened ?? agreedOf(held);
  const newer = account.updatedAt > base.at;
  const bare = isBare(held, account);
  // The other devices only look again at a later time, also when the clock here is behind.
  const updatedAt = Math.max(held.updatedAt, account.updatedAt + 1);
  const out: Collection = { ...held, shared: edited.shared ?? account.shared, updatedAt };
  // Edited elsewhere since: only what was changed here counts.
  if (newer && markOf(held.name) === base.texts.name) out.name = account.name;
  for (const text of TEXTS) {
    const missing = held[text] === undefined;
    const neverHere = bare && missing && (opened?.texts[text] ?? NONE) === NONE;
    if (neverHere || (markOf(held[text]) === base.texts[text] && (newer || missing)))
      Object.assign(out, { [text]: account[text] });
  }
  const there = new Set(account.items.map((item) => item.id));
  const agreedItems = new Set(agreed?.items);
  const openedItems = new Set(opened?.items);
  const has = new Set(held.items.map((item) => item.id));
  // Without an agreement nothing tells a title taken off elsewhere from one never sent: it stays.
  const mine =
    agreed && newer
      ? held.items.filter((item) => there.has(item.id) || !agreedItems.has(item.id))
      : held.items;
  const takenOffHere = (item: CollectionItem): boolean =>
    openedItems.has(item.id) || (agreedItems.has(item.id) && (!bare || travels(item)));
  const kept = account.items.filter((item) => !has.has(item.id) && !takenOffHere(item));
  out.items = [...mine, ...kept].slice(0, MAX_COLLECTION_ITEMS);
  return out;
}

/**
 * The list to send. The server keeps exactly what it is sent, so everything the account has goes
 * back in, and only the edited collection changes.
 */
export function mergeWithAccount(
  account: Collection[],
  held: Collection[],
  edited?: EditedCollection,
): Collection[] {
  const mine = new Map(held.map((entry) => [entry.id, entry]));
  const out = account.map((entry) => {
    const own = entry.id === edited?.id ? mine.get(entry.id) : undefined;
    return own && edited ? merged(own, entry, edited) : entry;
  });
  const there = new Set(account.map((entry) => entry.id));
  const wanted = (entry: Collection): boolean =>
    entry.id === edited?.id || (entry.shared === true && !isCopy(entry));
  const added = held
    .filter((entry) => !there.has(entry.id))
    .map((entry) =>
      entry.id === edited?.id && edited.shared !== undefined
        ? { ...entry, shared: edited.shared }
        : entry,
    );
  out.push(...added.filter(wanted));
  // Private ones only fill what room is left: they are safe on this device.
  out.push(
    ...added.filter((entry) => !wanted(entry)).slice(0, Math.max(0, MAX_COLLECTIONS - out.length)),
  );
  return out;
}

/**
 * What was published, put into the copy here, or the next edit would take off what another device
 * had added. `sent` is the copy as it was read for the publication: an edit made since stays.
 */
export function withPublished(
  now: Collection,
  sent: Collection,
  published: Collection,
): Collection {
  const out: Collection = {
    ...now,
    shared: published.shared,
    updatedAt: Math.max(now.updatedAt, published.updatedAt),
  };
  for (const field of ["name", ...TEXTS] as const)
    if (JSON.stringify(now[field]) === JSON.stringify(sent[field]))
      Object.assign(out, { [field]: published[field] });
  const had = new Set(sent.items.map((item) => item.id));
  const has = new Set(now.items.map((item) => item.id));
  const there = new Set(published.items.map((item) => item.id));
  out.items = [
    ...now.items.filter((item) => there.has(item.id) || !had.has(item.id)),
    ...published.items.filter((item) => !has.has(item.id) && !had.has(item.id)),
  ].slice(0, MAX_COLLECTION_ITEMS);
  return out;
}

/** What this device lacks of a collection of its own. Null when there is nothing to add. */
export function filledFromAccount(held: Collection, account: Collection): Collection | null {
  if (!isBare(held, account)) return null;
  const out: Collection = { ...held, shared: true };
  for (const text of TEXTS)
    if (held[text] === undefined && account[text] !== undefined)
      Object.assign(out, { [text]: account[text] });
  const known = new Set(held.items.map((item) => item.id));
  const more = account.items.filter((item) => !known.has(item.id) && !travels(item));
  if (more.length) out.items = [...held.items, ...more].slice(0, MAX_COLLECTION_ITEMS);
  return out;
}
