import { useSyncExternalStore } from "react";
import { knownTime } from "@/lib/cloud/clock";
import { durableSetItem } from "@/lib/durable-store";
import { listOwner, onListOwner, ownListKey, readOwnList } from "@/lib/own-lists";
import { cleanChannel, lineupAt, MAX_CHANNELS, type OwnChannel, type OwnItem } from "./schedule";

// The channels a person made, per profile. A child has their own.

export const OWN_CHANNELS_KEY = "harbor.own-channels.v1";
/** All of them travel together with the rest of the sync, which takes 400 KB at once. */
const MAX_BYTES = 24 * 1024;
/** Right after a change it holds what runs now as well as what comes. */
const MAX_BOTH = 32 * 1024;
const MAX_GONE = 60;

type Stored = {
  channels: OwnChannel[];
  /** What was deleted by hand, and when. */
  gone: Record<string, number>;
};

const EMPTY: Stored = { channels: [], gone: {} };
const subscribers = new Set<() => void>();
const tell = () => subscribers.forEach((notify) => notify());
let cacheText: string | null = null;
let cache: Stored = EMPTY;

function parse(raw: string | null): Stored {
  if (raw === null) return EMPTY;
  try {
    const value = JSON.parse(raw) as Partial<Stored> | null;
    const channels = (Array.isArray(value?.channels) ? value.channels : [])
      .map(cleanChannel)
      .filter((channel) => channel !== null);
    const gone = Object.entries(value?.gone ?? {}).filter(([, at]) => typeof at === "number");
    return { channels, gone: Object.fromEntries(gone) };
  } catch {
    return EMPTY;
  }
}

function read(): Stored {
  let raw: string | null;
  try {
    raw = readOwnList(OWN_CHANNELS_KEY);
  } catch {
    return cache;
  }
  if (raw !== cacheText) {
    cacheText = raw;
    cache = parse(raw);
  }
  return cache;
}

function write(next: Stored): void {
  const gone = Object.entries(next.gone)
    .sort((a, b) => b[1] - a[1])
    .slice(0, MAX_GONE);
  durableSetItem(
    ownListKey(OWN_CHANNELS_KEY),
    JSON.stringify({ channels: next.channels, gone: Object.fromEntries(gone) }),
  );
  tell();
}

const bytes = (value: unknown): number => new TextEncoder().encode(JSON.stringify(value)).length;

/** Without what is long over, and small enough to go to the other devices. */
export function tidyChannel(channel: OwnChannel, now = Date.now()): OwnChannel {
  const current = lineupAt(channel, now);
  const lineups = current
    ? channel.lineups.slice(channel.lineups.indexOf(current))
    : channel.lineups;
  if (bytes(lineups) <= MAX_BYTES) return { ...channel, lineups };
  const small = lineups.map((lineup) => {
    let items = lineup.items.map((item) => ({ ...item, p: undefined }) as OwnItem);
    while (bytes(items) > MAX_BYTES && items.length > 10) items = items.slice(0, -10);
    return { ...lineup, items };
  });
  // Rather what comes starts now than that a title gets lost.
  while (small.length > 1 && bytes(small) > MAX_BOTH) small.shift();
  return { ...channel, lineups: small };
}

export const readOwnChannels = (): OwnChannel[] => read().channels;
export const ownChannel = (id: string): OwnChannel | null =>
  read().channels.find((channel) => channel.id === id) ?? null;
export const deletedOwnChannels = (): Record<string, number> => read().gone;

/** Adds it, or puts it in place of the one with its id. False when there are enough already. */
export function saveOwnChannel(channel: OwnChannel, now = Date.now()): boolean {
  const { channels, gone } = read();
  const tidy = tidyChannel(channel, now);
  const at = channels.findIndex((one) => one.id === channel.id);
  if (at < 0 && channels.length >= MAX_CHANNELS) return false;
  const { [channel.id]: _, ...left } = gone;
  write({
    channels: at < 0 ? [...channels, tidy] : channels.map((one, i) => (i === at ? tidy : one)),
    gone: left,
  });
  return true;
}

export function deleteOwnChannel(id: string, now = knownTime(Date.now())): void {
  const { channels, gone } = read();
  if (!channels.some((channel) => channel.id === id)) return;
  write({
    channels: channels.filter((channel) => channel.id !== id),
    gone: { ...gone, [id]: now },
  });
}

/** What the person's other devices changed: null for one that was deleted there. */
export function placeSyncedChannels(changes: Record<string, unknown>): void {
  const held = read();
  const channels = new Map(held.channels.map((channel) => [channel.id, channel]));
  const gone = { ...held.gone };
  for (const [id, value] of Object.entries(changes)) {
    if (value === null) {
      channels.delete(id);
      continue;
    }
    const channel = cleanChannel(value);
    if (!channel || channel.id !== id) continue;
    if (!channels.has(id) && channels.size >= MAX_CHANNELS * 2) continue;
    channels.set(id, channel);
    delete gone[id];
  }
  write({ channels: [...channels.values()], gone });
}

/** Where they are kept, and whether what is there can't be read. */
export function ownChannelStore(): { name: string; lost: boolean } {
  const name = ownListKey(OWN_CHANNELS_KEY, listOwner());
  try {
    const raw = readOwnList(OWN_CHANNELS_KEY);
    return { name, lost: raw === null || !Array.isArray(JSON.parse(raw)?.channels) };
  } catch {
    return { name, lost: true };
  }
}

export function newChannelId(): string {
  const parts = crypto.getRandomValues(new Uint32Array(2));
  return `c${parts[0].toString(36)}${parts[1].toString(36)}`;
}
export const newSeed = (): number => crypto.getRandomValues(new Uint32Array(1))[0];

export function subscribeOwnChannels(notify: () => void): () => void {
  subscribers.add(notify);
  return () => {
    subscribers.delete(notify);
  };
}
onListOwner(tell);
if (typeof window !== "undefined")
  window.addEventListener?.("storage", (event) => {
    if (event.key === null || event.key.startsWith(OWN_CHANNELS_KEY)) tell();
  });

export const useOwnChannels = (): OwnChannel[] =>
  useSyncExternalStore(subscribeOwnChannels, readOwnChannels, readOwnChannels);
