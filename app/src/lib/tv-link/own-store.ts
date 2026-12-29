import { activeProfileId, primaryProfileId, profilesHere } from "@/lib/active-profile-id";
import {
  collectionsToSync,
  MAX_COLLECTIONS,
  placeSyncedCollections,
  type Collection,
} from "@/lib/collections";
import { isStationId } from "@/lib/live-radio/stations";
import { placeSyncedStations, stationsToSync } from "@/lib/live-radio/store";
import { placeSyncedRatings, ratingsToSync } from "@/lib/ratings/store";
import { placeSyncedReminders, remindersToSync } from "@/lib/reminders";
import { setItemWithRecovery } from "@/lib/storage-recovery";
import { publicArtwork } from "./monitor";
import { saveTakenOff, takenOff } from "./own-gone";
import {
  COLLECTION,
  ownId,
  ownName,
  ownRound,
  RADIO,
  RATING,
  readRating,
  readReminder,
  readStationLine,
  REMINDER,
  stampOf,
  type KnownOwn,
  type OwnHere,
} from "./own-lines";
import type { Json, SyncItem, SyncItems } from "./sync";
import { listValue } from "./sync-lines";

/** The reminders, scores, collections and radio stations of the open profile, joined with its file on GitHub. */
export type OwnShelf = {
  /** What the file is missing. A store that can't be read now takes no part. */
  round: (items: SyncItems, now: number) => SyncItems;
};

/** What the file said last, by profile and kind. */
export const OWN_KNOWN_KEY = "harbor.own.known.v1.";
/** Each store as it was before its first round, for when that went wrong. */
export const OWN_BEFORE_KEY = "harbor.own.before.v1.";

type Kind = {
  prefix: string;
  /** Null when the store can't be read now, or belongs to somebody else's file. */
  open: () => { key: string; local: OwnHere["local"] } | null;
  /**
   * False when it could not be kept. Values that make no sense are left out. `held`: what is only
   * still here because the file would take off too much at once.
   */
  place: (changes: Array<[id: string, item: SyncItem]>, held: ReadonlySet<string>) => boolean;
  timed?: boolean;
};

/** A store several people here share goes into the file of the first of them only. */
function mayUse(shared: boolean): boolean {
  return !shared || profilesHere().length === 0 || primaryProfileId() === activeProfileId();
}

const reminders: Kind = {
  prefix: REMINDER,
  open: () => {
    const store = remindersToSync();
    if (!store || !mayUse(true)) return null;
    const local: OwnHere["local"] = {};
    for (const { id, name, type, episodes, seasons, createdAt } of store.held) {
      const v = { name: ownName(name), type, episodes, seasons };
      if (ownId(id) && v.name) local[REMINDER + id] = { at: createdAt || 0, v };
    }
    return { key: store.key, local };
  },
  place: (changes) => {
    const valid = changes.flatMap(([id, { v }]) => {
      const given = v === null ? null : readReminder(v);
      return v === null || given ? [[id, given] as const] : [];
    });
    return valid.length === 0 || placeSyncedReminders(Object.fromEntries(valid));
  },
};

const ratings: Kind = {
  prefix: RATING,
  timed: true,
  open: () => {
    const store = ratingsToSync();
    if (!store || !mayUse(store.shared)) return null;
    const local: OwnHere["local"] = {};
    for (const { itemKey, score, mediaType, title, updatedAt } of store.held) {
      const v = readRating({ score, type: mediaType, name: title });
      if (ownId(itemKey) && v) local[RATING + itemKey] = { at: updatedAt, v };
    }
    return { key: store.key, local };
  },
  place: (changes) => {
    const valid = changes.flatMap(([id, { at, v }]) => {
      const rating = v === null ? null : readRating(v);
      return v === null || rating ? [[id, { rating, at }] as const] : [];
    });
    return valid.length === 0 || placeSyncedRatings(Object.fromEntries(valid));
  },
};

const travels = (item: Collection["items"][number]): boolean =>
  item.type !== "manga" && ownId(item.id);

const collections: Kind = {
  prefix: COLLECTION,
  open: () => {
    const store = collectionsToSync();
    if (!store || !mayUse(store.shared)) return null;
    const local: OwnHere["local"] = {};
    for (const { id, name, items, updatedAt, sourceHandle, sourceId } of store.held) {
      // A copy of somebody else's collection is not this person's own.
      if (sourceHandle || sourceId || !ownId(id) || !ownName(name)) continue;
      const own = items.filter(travels).map((item) => ({ ...item, name: ownName(item.name) }));
      local[COLLECTION + id] = { at: updatedAt, v: listValue(ownName(name), own) };
    }
    return { key: store.key, local };
  },
  place: (changes, heldBack) => {
    const store = collectionsToSync();
    if (!store) return false;
    // Those are gone everywhere else, so they take no room from new ones.
    const room = MAX_COLLECTIONS + heldBack.size;
    const held = new Map(store.held.map((entry) => [entry.id, entry]));
    let changed = false;
    for (const [id, { at, v }] of changes) {
      if (v === null) {
        changed = held.delete(id) || changed;
        continue;
      }
      const row = v && typeof v === "object" && !Array.isArray(v) ? v : {};
      const name = ownName(row.name);
      const old = held.get(id);
      if (!ownId(id) || !name || !Array.isArray(row.items)) continue;
      if (!old && held.size >= room) continue;
      const known = new Map(old?.items.map((item) => [item.id, item]));
      const items = new Map<string, Collection["items"][number]>();
      for (const raw of row.items) {
        const given = raw && typeof raw === "object" && !Array.isArray(raw) ? raw : {};
        if (!ownId(given.id)) continue;
        items.set(
          given.id,
          known.get(given.id) ?? {
            id: given.id,
            type: given.type === "series" ? "series" : "movie",
            name: ownName(given.name),
            poster: publicArtwork(given.poster) ?? undefined,
          },
        );
      }
      // What was never sent can't have been taken off elsewhere.
      for (const item of old?.items ?? []) if (!travels(item)) items.set(item.id, item);
      held.set(id, {
        createdAt: at,
        ...old,
        id,
        name,
        items: [...items.values()],
        updatedAt: at,
      });
      changed = true;
    }
    return !changed || placeSyncedCollections([...held.values()]);
  },
};

const stations: Kind = {
  prefix: RADIO,
  open: () => {
    const store = stationsToSync();
    if (!store) return null;
    const local: OwnHere["local"] = {};
    for (const station of store.held) {
      const v = readStationLine(station);
      if (v) local[RADIO + station.id] = { at: station.at, v };
    }
    return { key: store.key, local };
  },
  place: (changes) => {
    const valid = changes.flatMap(([id, { at, v }]) => {
      const station = v === null ? null : readStationLine(v);
      return isStationId(id) && (v === null || station) ? [[id, { station, at }] as const] : [];
    });
    return valid.length === 0 || placeSyncedStations(Object.fromEntries(valid));
  },
};

function readKnown(key: string): KnownOwn | null {
  try {
    const value: unknown = JSON.parse(localStorage.getItem(key) ?? "null");
    return value && typeof value === "object" && !Array.isArray(value) ? (value as KnownOwn) : null;
  } catch {
    return null;
  }
}

function keepCopy(store: string): boolean {
  const key = OWN_BEFORE_KEY + store;
  if (localStorage.getItem(key) !== null) return true;
  return setItemWithRecovery(key, localStorage.getItem(store) ?? "");
}

function roundOf(kind: Kind, items: SyncItems): SyncItems {
  const { prefix } = kind;
  const store = kind.open();
  if (!store || !keepCopy(store.key)) return {};
  const knownKey = `${OWN_KNOWN_KEY}${activeProfileId()}.${prefix.slice(0, -1)}`;
  const known = readKnown(knownKey);
  const gone = Object.fromEntries(
    Object.entries(takenOff(store.key)).map(([id, at]) => [prefix + id, at]),
  );
  const here = { ...store, known, gone, timed: kind.timed };
  let round = ownRound(prefix, items, here);
  if (round.stopped) {
    console.warn("[sync] far more would be taken off than a person does: kept", prefix);
    round = ownRound(prefix, items, here, true);
  }
  const taken = Object.entries(round.take);
  const heldBack = new Set(round.held.map((key) => key.slice(prefix.length)));
  if (
    !kind.place(
      taken.map(([key, item]) => [key.slice(prefix.length), item]),
      heldBack,
    )
  )
    return {};

  const after = taken.length > 0 ? (kind.open()?.local ?? {}) : store.local;
  const next: KnownOwn = {};
  for (const [key, at] of [
    ...Object.entries(round.at),
    ...taken.map(([key, item]) => [key, item.at] as const),
  ]) {
    const said: Json | undefined = (round.news[key] ?? items[key])?.v;
    if (after[key]) next[key] = { at, v: stampOf(after[key].v) };
    else if (said === null) next[key] = { at, v: null };
  }
  // Without this nothing may be sent either: the next round would not know what it said.
  if (!setItemWithRecovery(knownKey, JSON.stringify(next))) return {};
  saveTakenOff(
    store.key,
    Object.fromEntries(
      Object.entries(round.gone).map(([key, at]) => [key.slice(prefix.length), at]),
    ),
  );
  return round.news;
}

export const ownShelf: OwnShelf = {
  round: (items: SyncItems) =>
    Object.assign(
      {},
      ...[reminders, ratings, collections, stations].map((kind) => roundOf(kind, items)),
    ),
};
