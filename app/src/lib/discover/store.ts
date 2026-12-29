import { buildAffinity } from "./affinity";
import { onProfileSwitch, ownKey, readOwn } from "@/lib/feed/own-key";
import { freshAffinity, type DiscoverStore, type EventKind, type ProfileSnapshot } from "./types";

const KEY = "harbor.discover.v1";
const MAX_EVENTS = 500;
const PERSIST_DEBOUNCE_MS = 5000;
const DUP_WINDOW_MS = 90_000;

let memKey = ownKey(KEY);
let mem: DiscoverStore = load();
const subs = new Set<() => void>();
let persistTimer: number | null = null;
let affinityDirty = false;

function flushAffinity() {
  if (!affinityDirty) return;
  mem.affinity = buildAffinity(mem.events, Date.now());
  affinityDirty = false;
}

function load(): DiscoverStore {
  try {
    const raw = readOwn(KEY);
    if (!raw) return { events: [], affinity: freshAffinity() };
    const parsed = JSON.parse(raw);
    return {
      events: Array.isArray(parsed.events) ? parsed.events : [],
      affinity: parsed.affinity ?? freshAffinity(),
    };
  } catch {
    return { events: [], affinity: freshAffinity() };
  }
}

function persist() {
  if (persistTimer) clearTimeout(persistTimer);
  persistTimer = null;
  flushAffinity();
  try {
    localStorage.setItem(memKey, JSON.stringify(mem));
  } catch {
    mem = { ...mem, events: mem.events.slice(-Math.floor(MAX_EVENTS / 2)) };
    try {
      localStorage.setItem(memKey, JSON.stringify(mem));
    } catch {
      /* give up silently — we're on a constrained device */
    }
  }
}

function persistSoon() {
  if (persistTimer) clearTimeout(persistTimer);
  persistTimer = window.setTimeout(persist, PERSIST_DEBOUNCE_MS);
}

/** Another profile took over: keep what is not written yet with its owner, then read theirs. */
function followProfile() {
  const key = ownKey(KEY);
  if (key === memKey) return;
  if (persistTimer) persist();
  memKey = key;
  affinityDirty = false;
  mem = load();
}

function notify() {
  subs.forEach((fn) => fn());
}

export function trackEvent(id: string, kind: EventKind, meta?: ProfileSnapshot, ts?: number) {
  if (!id) return;
  followProfile();
  const now = ts ?? Date.now();
  const recent = mem.events[mem.events.length - 1];
  if (recent && recent.id === id && recent.kind === kind && now - recent.ts < DUP_WINDOW_MS) {
    if (meta) recent.meta = meta;
  } else {
    mem.events.push({ id, kind, ts: now, meta });
    while (mem.events.length > MAX_EVENTS) mem.events.shift();
  }
  affinityDirty = true;
  persistSoon();
  notify();
}

onProfileSwitch(notify);

export function getStore(): DiscoverStore {
  followProfile();
  flushAffinity();
  return mem;
}

export function subscribe(fn: () => void): () => void {
  subs.add(fn);
  return () => {
    subs.delete(fn);
  };
}

export function clearStore() {
  followProfile();
  mem = { events: [], affinity: freshAffinity() };
  affinityDirty = false;
  // Written empty, not removed: without a list of its own a profile goes on from the shared one.
  persist();
  notify();
}
