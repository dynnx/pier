import type { LocalProfileLike, RosterApply } from "@/lib/profile-sync/types";
import { holdLimits, kidElsewhere, limitsHeld } from "@/lib/kid-changed";
import { keptPins } from "@/lib/kept-pin";
import { hasPin, PIN_ELSEWHERE, pinIsElsewhere } from "@/lib/pin-needed";
import { canonical, type Json, type SyncItems } from "@/lib/tv-link/sync";
import {
  BY,
  changeOf,
  markFor,
  NAME_MAX,
  PINNED,
  readPinned,
  type ChildChange,
  type PinNews,
} from "./child-change";
import {
  ASK,
  holdsPin,
  isChild,
  LOCK,
  lockOf,
  lockValue,
  nextItem,
  WAIT,
  writesLocks,
  type Opens,
} from "./locks";

/** The person whose Harbor this is has the same name in the sync file on every device. */
export const MAIN = "main";
const PREFIX = "profile|";
/** What stands beside the cards in the same file. */
const BESIDE = [BY, PINNED, LOCK, ASK, WAIT];
const COLOR = /^#[0-9a-f]{6}$/i;
const PLACEHOLDERS = new Set(["", "me", "you", "profile", "profile 1", "primary", "guest"]);

/**
 * What a profile looks like on every device. PINs and sign-ins are not part of it. Beside a kid's
 * age the file only says whether there is a parent PIN (`pin`: true or false, and in `pins` which
 * device said so and when), never the PIN or anything made from it. Without that word nobody knows:
 * an older version wrote it.
 */
export type CloudProfile = {
  name: string;
  color: string;
  avatar: string | null;
  kid: { age: number } | null;
};

export type Asked = { id: string; opens: Opens };

export type RosterBook = {
  /** This device's profile ids, and the names they have in the sync file. */
  ids: Record<string, string>;
  items: SyncItems;
  /** How each profile looked here at the last round; only a difference from this is a change. */
  marks: Record<string, CloudProfile>;
  /** Profiles somebody deleted here. One that is only missing comes back instead. */
  gone: string[];
  /** Kid's profiles with a parent PIN on this device ("on"), or with one that was taken off here. */
  pins: Record<string, "on" | "off">;
  /** This device among the others: a number made up here, only for what it says about its PINs. */
  me: string;
  /** Children another device deleted, by shared id, that nobody here has answered for yet. */
  asking: Record<string, true>;
  /** The last mark (`by|`) of each child that was done here. It counts once. */
  dealt: Record<string, string>;
  /**
   * By profile here, for the next round. `who`: the grown-up whose PIN was given for changing or
   * deleting this child, or for what another device did to it. `keep`: it stays as it is here.
   */
  granted: Record<string, { who: string } | { keep: true }>;
  /**
   * The grown-ups whose first PIN somebody set on this device by hand. `since`: GitHub's time at the
   * first round after it, as this device's clock can be moved. `told` once it is in the file.
   */
  pinSet: Record<string, { since: number | null; told?: boolean }>;
  /** By shared id, the last PIN of another device this one knows of, and what is still to be said. */
  pinsSeen: Record<string, string>;
  pinNews: PinNews[];
  /**
   * By profile here: it came while its PIN is on another device, and nobody was let in yet. True for
   * one that was in use here before somebody signed in.
   */
  locked: Record<string, boolean>;
  /** By shared id of the lock, what this device itself asked for, and who was to be opened. */
  asks: Record<string, Asked>;
  /** The same for the wait of 24 hours. */
  waits: Record<string, Asked>;
  /** Whether the account has a sync passphrase, which may hold the PINs. */
  passphrase: boolean;
};

export type RosterRound = {
  /** Null when the profiles here are as they should be. */
  apply: RosterApply | null;
  /** The registers newer here than in the file. */
  news: SyncItems;
  changed: boolean;
};

export const emptyRoster = (): RosterBook => ({
  ids: {},
  items: {},
  marks: {},
  gone: [],
  pins: {},
  me: "",
  asking: {},
  dealt: {},
  granted: {},
  pinSet: {},
  pinsSeen: {},
  pinNews: [],
  locked: {},
  asks: {},
  waits: {},
  passphrase: false,
});

export function readRoster(raw: string | null): RosterBook {
  try {
    const parsed = JSON.parse(raw ?? "") as Partial<RosterBook>;
    const plain = (value: unknown) =>
      value && typeof value === "object" && !Array.isArray(value) ? value : {};
    return {
      ids: plain(parsed.ids) as RosterBook["ids"],
      items: plain(parsed.items) as SyncItems,
      marks: plain(parsed.marks) as RosterBook["marks"],
      gone: Array.isArray(parsed.gone) ? parsed.gone.filter((id) => typeof id === "string") : [],
      pins: plain(parsed.pins) as RosterBook["pins"],
      me: typeof parsed.me === "string" ? parsed.me : "",
      asking: plain(parsed.asking) as RosterBook["asking"],
      dealt: plain(parsed.dealt) as RosterBook["dealt"],
      granted: plain(parsed.granted) as RosterBook["granted"],
      pinSet: plain(parsed.pinSet) as RosterBook["pinSet"],
      pinsSeen: plain(parsed.pinsSeen) as RosterBook["pinsSeen"],
      pinNews: Array.isArray(parsed.pinNews) ? parsed.pinNews : [],
      locked: plain(parsed.locked) as RosterBook["locked"],
      asks: plain(parsed.asks) as RosterBook["asks"],
      waits: plain(parsed.waits) as RosterBook["waits"],
      passphrase: parsed.passphrase === true,
    };
  } catch {
    return emptyRoster();
  }
}

const isPlaceholder = (name: string): boolean => {
  const plain = name.trim().toLowerCase();
  return PLACEHOLDERS.has(plain) || /^guest \d+$/.test(plain);
};
const same = (a: unknown, b: unknown): boolean => canonical(a as Json) === canonical(b as Json);

/** A picture other devices can fetch too, or an emoji. */
function portableAvatar(avatar: string | null): string | null {
  if (!avatar) return null;
  if (/^https:\/\//i.test(avatar)) return avatar.length <= 2000 ? avatar : null;
  return isEmoji(avatar) ? avatar : null;
}

const isEmoji = (value: string): boolean =>
  value.length <= 24 && /\p{Extended_Pictographic}|\p{Regional_Indicator}/u.test(value);

export function portable(profile: LocalProfileLike, id: string): CloudProfile {
  const kid = id === MAIN || profile.isPrimary ? null : kidElsewhere(profile.kid);
  return {
    name: profile.name.trim().slice(0, 32),
    color: COLOR.test(profile.color) ? profile.color.toLowerCase() : "#7dd3fc",
    avatar: portableAvatar(profile.avatar),
    kid: kid && { age: kid.age },
  };
}

/** A register as this app can show it; null when it is not a profile. */
function shown(value: Json): CloudProfile | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const name = typeof value.name === "string" ? value.name.trim().slice(0, 32) : "";
  if (!name) return null;
  // A damaged kid's part still says that this is a child's profile.
  const kid = value.kid;
  const age = Number(kidOf(value)?.age ?? NaN);
  return {
    name,
    color:
      typeof value.color === "string" && COLOR.test(value.color)
        ? value.color.toLowerCase()
        : "#7dd3fc",
    avatar: typeof value.avatar === "string" ? portableAvatar(value.avatar) : null,
    kid:
      kid && value.main !== true
        ? { age: Number.isFinite(age) ? Math.max(0, Math.min(17, Math.round(age))) : 7 }
        : null,
  };
}

type KidJson = Record<string, Json>;

/** The kid's part of a register, with whatever another version put in it. */
function kidOf(value: Json | undefined): KidJson | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const kid = value.kid;
  return kid && typeof kid === "object" && !Array.isArray(kid) ? (kid as KidJson) : null;
}

/** A kid's part written for the first time by this device, which knows whether there is a PIN. */
function firstKid(profile: LocalProfileLike, own: CloudProfile): Json {
  if (!own.kid || !profile.kid) return null;
  if (profile.kid.parentPinHash) return { ...own.kid, pin: true };
  return profile.kid.pinNeeded || profile.kid.pinWanted ? own.kid : { ...own.kid, pin: false };
}

type PinNotes = Record<string, { at: number; on: boolean }>;

/** How long a device has to say again that it has a PIN after one was taken off elsewhere. */
const PIN_PATIENCE = 30 * 86_400_000;

/** What each device said about its own parent PIN, with the time. The devices are only numbers. */
function pinNotes(value: Json | undefined): PinNotes {
  const said = kidOf(value)?.pins;
  if (!said || typeof said !== "object" || Array.isArray(said)) return {};
  const notes = Object.entries(said).filter(([, note]) => {
    const one = note as { at?: unknown; on?: unknown } | null;
    return Number.isFinite(one?.at) && typeof one?.on === "boolean";
  });
  return Object.fromEntries(notes) as PinNotes;
}

/** Per device the later word counts, whichever register it came in. */
function joinNotes(...all: PinNotes[]): PinNotes {
  const joined: PinNotes = {};
  for (const [device, note] of all.flatMap((notes) => Object.entries(notes))) {
    const held = joined[device];
    if (!held || note.at > held.at || (note.at === held.at && note.on)) joined[device] = note;
  }
  return joined;
}

const lastOff = (notes: PinNotes): number =>
  Math.max(0, ...Object.values(notes).map((note) => (note.on ? 0 : note.at)));

/**
 * Whether one of the devices has a parent PIN. Each speaks for itself. When one is taken off, the
 * others still count, but they have to say so again: one that was reset, or is gone, never does.
 */
function anyPin(notes: PinNotes, now: number): boolean {
  const off = lastOff(notes);
  return Object.values(notes).some(
    (note) => note.on && (note.at >= off || now < off + PIN_PATIENCE),
  );
}

/** Says for this device whether it has a parent PIN, and from that whether there is one at all. */
function tellPins(
  book: RosterBook,
  local: readonly LocalProfileLike[],
  heard: (id: string) => PinNotes,
  opts: { now: number; newId: () => string; after: (id: string) => number },
): void {
  const { now } = opts;
  for (const profile of local) {
    const id = book.ids[profile.id];
    const value = book.items[PREFIX + id]?.v;
    const there = kidOf(value);
    if (id === MAIN || profile.isPrimary || !profile.kid || !there) {
      delete book.pins[id];
      continue;
    }
    if (!book.me) book.me = opts.newId().toLowerCase();
    const notes = joinNotes(heard(id), pinNotes(value));
    const mine = notes[book.me];
    const has = !!profile.kid.parentPinHash;
    const removed = !has && (book.pins[id] === "on" || mine?.on === true);
    if (has) book.pins[id] = "on";
    else if (removed) book.pins[id] = "off";
    const again = has && (!mine?.on || mine.at < lastOff(notes));
    if (again || removed)
      notes[book.me] = { at: Math.max(now, (mine?.at ?? 0) + 1, lastOff(notes) + 1), on: has };
    if (Object.keys(notes).length === 0) continue;
    const pin = anyPin(notes, now);
    // An older version wrote this and said nothing: what it knows of a PIN is not known here.
    if (!pin && there.pin === undefined && !removed) continue;
    if (pin === there.pin && same(notes, there.pins)) continue;
    book.items[PREFIX + id] = {
      at: opts.after(id),
      v: { ...(value as object), kid: { ...there, pin, pins: notes } } as Json,
    };
  }
}

/** A PIN set here this short a time ago stands behind nothing on the other devices. */
const NEW_PIN = 86_400_000;
/** How long GitHub's file remembers that a profile was deleted. */
const FORGOTTEN = 90 * 86_400_000;

/** What a register makes of a child, as this app reads it. */
const madeOf = (value: Json | undefined): ChildChange | null =>
  changeOf(value, value ? (shown(value)?.kid ?? null) : null);

type Told = { now: number; newId: () => string; device: string };

/** Says beside the card what this device made of a child, and whether a grown-up's PIN was given. */
function writeMark(
  book: RosterBook,
  id: string,
  is: ChildChange,
  leave: { ok: boolean; who?: string },
  { now, newId, device }: Told,
): void {
  const key = BY + id;
  const mark = {
    id: newId().toLowerCase(),
    from: device.trim().slice(0, NAME_MAX),
    is,
    ok: leave.ok,
    ...(leave.who ? { who: leave.who } : null),
  };
  book.items[key] = { at: Math.max(now, (book.items[key]?.at ?? 0) + 1), v: mark };
  book.dealt[id] = mark.id;
}

/**
 * With whose PIN this was done. None when it was set here only a short time ago, or when nobody
 * knows how long: then the other devices ask, and nothing is lost.
 */
function leaveOf(
  book: RosterBook,
  localId: string,
  time: number | null,
): { ok: boolean; who?: string } {
  const given = book.granted[localId];
  if (!given || !("who" in given)) return { ok: false };
  const who = book.ids[given.who];
  const set = book.pinSet[given.who];
  if (!who) return { ok: false };
  if (set && !(time !== null && set.since && time - set.since >= NEW_PIN)) return { ok: false };
  return { ok: true, who };
}

/** Whether what the register makes of this child was done with the PIN of a grown-up who has one here. */
function isGranted(book: RosterBook, id: string, local: readonly LocalProfileLike[]): boolean {
  const mark = markFor(book.items, id, madeOf(book.items[PREFIX + id]?.v));
  if (!mark?.ok || !mark.who || book.dealt[id] === mark.id) return false;
  return local.some(
    (one) => book.ids[one.id] === mark.who && (one.isPrimary || !one.kid) && hasPin(one),
  );
}

/** First PINs: this device's own go out, and each of the others' is said once. */
function tellNewPins(
  book: RosterBook,
  local: readonly LocalProfileLike[],
  isFirst: boolean,
  { now, newId, device }: Told,
): void {
  for (const [localId, set] of Object.entries(book.pinSet)) {
    const id = book.ids[localId];
    if (!id || set.told) continue;
    const key = PINNED + id;
    const own = { id: newId().toLowerCase(), from: device.trim().slice(0, NAME_MAX) };
    book.items[key] = { at: Math.max(now, (book.items[key]?.at ?? 0) + 1), v: own };
    book.pinsSeen[id] = own.id;
    book.pinSet[localId] = { ...set, told: true };
  }
  for (const [key, item] of Object.entries(book.items)) {
    if (!key.startsWith(PINNED)) continue;
    const id = key.slice(PINNED.length);
    const pinned = readPinned(item.v);
    if (!pinned || book.pinsSeen[id] === pinned.id) continue;
    book.pinsSeen[id] = pinned.id;
    const whose = local.find((one) => book.ids[one.id] === id);
    if (isFirst || !whose || !local.some((one) => !one.isPrimary && one.kid)) continue;
    book.pinNews = [
      ...book.pinNews.filter((one) => one.profile !== whose.id),
      { id: pinned.id, profile: whose.id, from: pinned.from },
    ];
  }
}

/** Whoever can check a PIN says that there is one. Who has none says nothing: it may be elsewhere. */
function tellLocks(book: RosterBook, local: readonly LocalProfileLike[], now: number): void {
  if (!writesLocks()) return;
  const kept = keptPins().length > 0;
  for (const profile of local) {
    const id = book.ids[profile.id];
    if (!book.items[PREFIX + id]?.v || !holdsPin(profile, local, kept)) continue;
    if (lockOf(book.items, id)?.pin !== true)
      book.items[LOCK + id] = nextItem(lockValue(), book.items[LOCK + id], now);
  }
}

/**
 * Locks what has just come while its PIN is on another device, and opens what waits here for a PIN
 * that was taken off since. What is already in use here stays open. `arrived`: by profile, whether it
 * was here before it met the account.
 */
function lockArrivals(
  book: RosterBook,
  people: readonly LocalProfileLike[],
  arrived: Readonly<Record<string, boolean>>,
): LocalProfileLike[] {
  const kept = keptPins().length > 0;
  const next = people.map((one): LocalProfileLike => {
    const lock = lockOf(book.items, book.ids[one.id]);
    if (lock?.pin === false && (pinIsElsewhere(one) || one.id in book.locked)) {
      delete book.locked[one.id];
      return pinIsElsewhere(one) ? { ...one, passwordHash: null } : one;
    }
    if (!(one.id in arrived) || !lock?.pin || holdsPin(one, people, kept)) return one;
    book.locked[one.id] ??= arrived[one.id];
    if (!isChild(one)) return { ...one, passwordHash: PIN_ELSEWHERE };
    // The ways in are what is asked for now, and no new parent PIN.
    return one.kid!.pinNeeded || one.kid!.pinWanted
      ? { ...one, kid: { ...one.kid!, pinNeeded: false, pinWanted: false } }
      : one;
  });
  for (const id of Object.keys(book.locked)) {
    const one = next.find((other) => other.id === id);
    if (!one || holdsPin(one, next, kept) || (!isChild(one) && !pinIsElsewhere(one)))
      delete book.locked[id];
  }
  return next;
}

const placeOf = (value: Json): number => {
  const n = value && typeof value === "object" && !Array.isArray(value) ? value.n : null;
  return typeof n === "number" && Number.isFinite(n) ? n : 1000;
};

/** One round for the list of profiles. Changes `book`; the caller keeps it once all is done. */
export function syncRoster(
  book: RosterBook,
  local: readonly LocalProfileLike[],
  remote: SyncItems,
  opts: {
    now: number;
    activeId: string | null;
    newId: () => string;
    device?: string;
    /** GitHub's time, null while nobody knows it. Left out it is `now`. */
    time?: number | null;
  },
): RosterRound {
  // Profiles that can't be read say nothing about what anyone did to them.
  if (local.length === 0) return { apply: null, news: {}, changed: false };
  const { now, activeId, newId } = opts;
  const told: Told = { now, newId, device: opts.device ?? "" };
  const isFirst = Object.keys(book.ids).length === 0;
  const before = JSON.stringify(book);
  const time = opts.time === undefined ? now : opts.time;
  for (const set of Object.values(book.pinSet)) set.since ||= time;
  const theirs = new Map(
    Object.entries(remote)
      .filter(([key]) => key.startsWith(PREFIX) && key.length > PREFIX.length)
      .map(([key, item]) => [key.slice(PREFIX.length), item]),
  );
  const primary = local.find((profile) => profile.isPrimary) ?? local[0];
  const register = (id: string) => book.items[PREFIX + id];
  const was = { ...book.items };
  const heard = (id: string) =>
    joinNotes(pinNotes(was[PREFIX + id]?.v), pinNotes(theirs.get(id)?.v));
  const after = (id: string): number => Math.max(now, (register(id)?.at ?? 0) + 1);

  // Who is who. Someone with the same name on two devices is one person, but a child is never a
  // grown-up: whoever made that one may only be after the limits of the other.
  const fresh = new Set<string>();
  const arrived: Record<string, boolean> = {};
  const here = new Set(local.map((profile) => profile.id));
  for (const [localId, id] of Object.entries(book.ids)) {
    if (here.has(localId)) continue;
    const wasChild = !!book.marks[id]?.kid || book.asking[id];
    // Also when it was only still asked about: it is done here now.
    if (id !== MAIN && book.gone.includes(localId) && wasChild) {
      const leave = leaveOf(book, localId, time);
      if (register(id)?.v !== null || leave.ok) writeMark(book, id, "gone", leave, told);
    }
    delete book.asking[id];
    delete book.granted[localId];
    delete book.pinSet[localId];
    delete book.ids[localId];
    delete book.marks[id];
    delete book.pins[id];
    if (id !== MAIN && book.gone.includes(localId) && register(id)?.v !== null)
      book.items[PREFIX + id] = { at: after(id), v: null };
  }
  book.gone = [];
  // It stays with whoever had it first, also when another profile is made the main one here.
  if (!book.ids[primary.id] && !Object.values(book.ids).includes(MAIN)) {
    book.ids[primary.id] = MAIN;
    fresh.add(primary.id);
  }
  const taken = new Set(Object.values(book.ids));
  for (const profile of local) {
    if (book.ids[profile.id]) continue;
    const wanted = profile.name.trim().toLowerCase();
    const match = [...theirs].find(([id, item]) => {
      const look = id === MAIN || taken.has(id) ? null : shown(item.v);
      return look?.name.toLowerCase() === wanted && !!look.kid === !!profile.kid;
    });
    const id = match?.[0] ?? newId().toLowerCase();
    book.ids[profile.id] = id;
    taken.add(id);
    fresh.add(profile.id);
  }

  // What was changed here since the last round.
  const places = [...theirs.values(), ...Object.values(book.items)]
    .filter((item) => item.v !== null)
    .map((item) => placeOf(item.v))
    .filter((n) => n < 1000);
  let place = places.length > 0 ? Math.max(...places) + 1 : 0;
  for (const profile of local) {
    const id = book.ids[profile.id];
    let own = portable(profile, id);
    const known = register(id);
    if (fresh.has(profile.id)) {
      const there = theirs.get(id);
      const look = there ? shown(there.v) : null;
      if (there && look) {
        arrived[profile.id] = true;
        const better = id === MAIN && isPlaceholder(look.name) && !isPlaceholder(own.name);
        book.items[PREFIX + id] = better
          ? { at: Math.max(now, there.at + 1), v: { ...(there.v as object), name: own.name } }
          : { at: there.at, v: there.v };
      } else {
        // What waits here for a grown-up came from another account, so this one gets what counts here.
        const kid = profile.kid && { ...profile.kid, changed: undefined };
        own = portable({ ...profile, kid }, id);
        const value: Json = {
          ...own,
          kid: firstKid(profile, own),
          main: id === MAIN,
          n: id === MAIN ? 0 : Math.max(1, place++),
        };
        book.items[PREFIX + id] = { at: Math.max(now, (there?.at ?? 0) + 1), v: value };
      }
      book.marks[id] = own;
      if (own.kid && !look) writeMark(book, id, own.kid, leaveOf(book, profile.id, time), told);
      delete book.granted[profile.id];
      continue;
    }
    const given = book.granted[profile.id];
    delete book.granted[profile.id];
    if (book.asking[id]) {
      // Until it is answered nothing about it is sent: any change would write the whole card, and so
      // bring it back everywhere. The account forgets a deletion in the end, and then it stays.
      if (theirs.has(id) && !(given && "keep" in given)) continue;
      const kid = profile.kid && { ...profile.kid, changed: undefined };
      own = portable({ ...profile, kid }, id);
      const value: Json = {
        ...own,
        kid: firstKid(profile, own),
        main: false,
        n: Math.max(1, place++),
      };
      // One more than what it answers: a later change made elsewhere is still the newer one.
      book.items[PREFIX + id] = { at: (known?.at ?? now) + 1, v: value };
      book.marks[id] = own;
      delete book.asking[id];
      writeMark(book, id, own.kid ?? "grown", { ok: true }, told);
      continue;
    }
    const mark = book.marks[id];
    const leave = (): { ok: boolean; who?: string } => {
      if (given) book.granted[profile.id] = given;
      const answer = given && "keep" in given ? { ok: true } : leaveOf(book, profile.id, time);
      delete book.granted[profile.id];
      return answer;
    };
    // Harbor gives an unnamed profile a new guest number at every start. Nobody chose that.
    if (mark && isPlaceholder(own.name)) own.name = mark.name;
    if (mark && same(mark, own)) {
      // What another device did was let in here, so the rest need not ask as well.
      const made = madeOf(known?.v);
      if (given && "who" in given && made) writeMark(book, id, made, leave(), told);
      continue;
    }
    const value: Record<string, Json> = {
      ...(known?.v && typeof known.v === "object" && !Array.isArray(known.v)
        ? known.v
        : { ...own, main: id === MAIN, n: Math.max(1, place++) }),
    };
    for (const field of ["name", "color", "avatar", "kid"] as const)
      if (!mark || !same(mark[field], own[field]))
        value[field] =
          field !== "kid"
            ? own[field]
            : own.kid && mark?.kid
              ? { ...kidOf(value), ...own.kid }
              : firstKid(profile, own);
    if (id !== MAIN && !!(mark?.kid || own.kid) && !same(mark?.kid ?? null, own.kid))
      writeMark(book, id, own.kid ?? "grown", leave(), told);
    book.items[PREFIX + id] = { at: after(id), v: value };
    book.marks[id] = own;
  }

  // What was changed elsewhere.
  for (const [id, item] of theirs) {
    const own = register(id);
    if (own && own.at >= item.at) continue;
    if (id === MAIN && item.v === null) continue;
    book.items[PREFIX + id] = item;
  }
  for (const [key, item] of Object.entries(remote))
    if (BESIDE.some((one) => key.startsWith(one)) && item.at > (book.items[key]?.at ?? 0))
      book.items[key] = item;
  tellNewPins(book, local, isFirst, told);
  // The file forgets a deletion after a while, and so what was said about it.
  for (const [key, item] of Object.entries(book.items)) {
    if (!key.startsWith(BY) || item.v === null || now - item.at < FORGOTTEN) continue;
    if (!register(key.slice(BY.length))?.v) book.items[key] = { at: now, v: null };
  }
  tellPins(book, local, heard, { now, newId, after });
  tellLocks(book, local, now);

  const apply = settleHere(book, local, activeId, newId, arrived);
  const news = Object.fromEntries(
    Object.entries(book.items).filter(([key, item]) => item.at > (remote[key]?.at ?? 0)),
  );
  return { apply, news, changed: JSON.stringify(book) !== before };
}

/** What the register says of this child is done here, so its mark has counted. */
function dealWith(book: RosterBook, id: string): void {
  const mark = markFor(book.items, id, madeOf(book.items[PREFIX + id]?.v));
  if (mark) book.dealt[id] = mark.id;
}

/** Makes the profiles here look like the registers. */
function settleHere(
  book: RosterBook,
  local: readonly LocalProfileLike[],
  activeId: string | null,
  newId: () => string,
  arrived: Record<string, boolean>,
): RosterApply | null {
  const drop: string[] = [];
  let next: LocalProfileLike[] = [];
  let touched = false;
  const isHeldIn = (one: LocalProfileLike): boolean =>
    one.id in book.locked || limitsHeld(one.kid!, local);
  for (const profile of local) {
    const id = book.ids[profile.id];
    const value = book.items[PREFIX + id]?.v;
    // The one that is open goes at the next switch instead of from under somebody's hands.
    const removed = value === null && id !== MAIN && !profile.isPrimary;
    if (!removed) delete book.asking[id];
    else if (profile.kid && isHeldIn(profile) && !isGranted(book, id, local)) {
      book.asking[id] = true;
      next.push(profile);
      continue;
    } else delete book.asking[id];
    if (removed && profile.id !== activeId) {
      const mark = markFor(book.items, id, "gone");
      if (mark) book.dealt[id] = mark.id;
      drop.push(profile.id);
      delete book.ids[profile.id];
      delete book.marks[id];
      delete book.pins[id];
      touched = true;
      continue;
    }
    const own = portable(profile, id);
    const there = value ? shown(value) : null;
    // Limits for a child are never taken off, or put on, through the main profile.
    const fixed = id === MAIN || profile.isPrimary;
    const look = there && fixed ? { ...there, kid: own.kid } : there;
    const pin = kidOf(value)?.pin;
    // Another device has a parent PIN and this one never had. While somebody is watching here it
    // waits for the next thing that needs a grown-up.
    const open = profile.id === activeId;
    const askPin =
      !fixed &&
      !!profile.kid &&
      !profile.kid.parentPinHash &&
      !profile.kid.pinNeeded &&
      !book.pins[id] &&
      !(profile.id in book.locked) &&
      pin === true &&
      !(open && profile.kid.pinWanted);
    // It was taken off again where it was, so there is nothing left to wait for.
    const waits = !!(profile.kid?.pinNeeded || profile.kid?.pinWanted);
    const endWait = !fixed && waits && pin === false;
    const granted = !fixed && !!profile.kid && isGranted(book, id, local);
    const letIn = granted && !!profile.kid?.changed;
    if (!look || (same(look, own) && !askPin && !endWait && !letIn)) {
      if (look && !profile.kid?.changed) dealWith(book, id);
      next.push(profile);
      continue;
    }
    touched = true;
    const held =
      !fixed && profile.kid && isHeldIn(profile) && !granted
        ? holdLimits(profile.kid, look.kid)
        : null;
    const changed: LocalProfileLike = {
      ...profile,
      name: look.name,
      color: same(look.color, own.color) ? profile.color : look.color,
      // A picture kept only on this device stays until another one is chosen elsewhere.
      avatar: same(look.avatar, own.avatar) ? profile.avatar : look.avatar,
      kid: fixed
        ? profile.kid
        : look.kid
          ? {
              curfewMinutes: profile.kid?.curfewMinutes ?? null,
              parentPinHash: profile.kid?.parentPinHash ?? null,
              age: held?.age ?? look.kid.age,
              ...(held?.changed ? { changed: held.changed } : null),
              ...(!profile.kid
                ? { pinNeeded: pin !== false }
                : askPin
                  ? open
                    ? { pinWanted: true }
                    : { pinNeeded: true }
                  : endWait
                    ? { pinNeeded: false, pinWanted: false }
                    : // A new age or name from elsewhere doesn't end a wait.
                      waits
                      ? { pinNeeded: !!profile.kid.pinNeeded, pinWanted: !!profile.kid.pinWanted }
                      : null),
            }
          : held,
    };
    book.marks[id] = portable(changed, id);
    if (!changed.kid?.changed) dealWith(book, id);
    next.push(changed);
  }
  const held = new Set(Object.values(book.ids));
  for (const [key, item] of Object.entries(book.items)) {
    if (!key.startsWith(PREFIX)) continue;
    const id = key.slice(PREFIX.length);
    const look = item.v === null || held.has(id) || id === MAIN ? null : shown(item.v);
    if (!look) continue;
    const created: LocalProfileLike = {
      id: newId(),
      ...look,
      kid: look.kid
        ? {
            ...look.kid,
            curfewMinutes: null,
            parentPinHash: null,
            pinNeeded: kidOf(item.v)?.pin !== false,
          }
        : null,
      isPrimary: false,
      hideContent: null,
      lockedTabs: null,
      // Its choices are its own, as they were where it came from.
      settingsLinked: false,
      createdAt: item.at,
    };
    book.ids[created.id] = id;
    book.marks[id] = portable(created, id);
    dealWith(book, id);
    next.push(created);
    arrived[created.id] = false;
    touched = true;
  }
  const settled = lockArrivals(book, next, arrived);
  touched ||= settled.some((one, i) => one !== next[i]);
  next = settled;
  if (!touched) return null;
  const order = (profile: LocalProfileLike): number =>
    profile.isPrimary ? -1 : placeOf(book.items[PREFIX + book.ids[profile.id]]?.v ?? null);
  next.sort((a, b) => order(a) - order(b));
  return { replaceWith: next, dropLocalIds: drop, syncIdByLocalId: { ...book.ids } };
}
