import { gitHubNow } from "./github-time";
import { gitHubHosts } from "./config";
import { NAME_MAX } from "./child-change";
import { deviceName } from "./device-name";
import { parseFile } from "./document";
import { GitHub } from "./github";
import {
  ASK,
  askCounts,
  LOCK,
  lockOf,
  lockValue,
  mayStartWait,
  namedLike,
  nextItem,
  opensOf,
  opensStill,
  readAsk,
  readWait,
  sameOpens,
  turnValue,
  WAIT,
  waitEnds,
  waitOpens,
  writesLocks,
  isChild,
  type Opens,
} from "./locks";
import { isArrivedLocked, isHeld } from "./arrived";
import type { RecoveryCode } from "./recovery-code";
import type { Asked, RosterBook } from "./roster";
import { loadRosterBook, saveRosterBook } from "./roster-shelf";
import { readLocalRoster } from "@/lib/profile-sync/roster-store";
import { lookAtGitHub } from "./runner";
import { readEnvelope, sealedFileName } from "./seal";
import { currentSeal } from "./sealed";
import { sendToGitHub } from "./send";
import { cloudSession, cloudState } from "./session";
import type { Json } from "@/lib/tv-link/sync";
import type { LocalProfileLike } from "@/lib/profile-sync/types";

/** How far a way in is, after a fresh look at the account. */
export type UnlockStep =
  /** It couldn't be looked at. */
  | { is: "offline" }
  | { is: "waiting" }
  | { is: "refused" }
  /** Too late, or somebody else asked meanwhile. For the wait: none runs. */
  | { is: "over" }
  /** Another one can start only then. */
  | { is: "stopped"; until: number }
  /**
   * `from`: the device it runs for, empty where nobody knows; null when it is for what is asked here.
   * `name`: who opens there, where that is known.
   */
  | { is: "runs"; until: number; from: string | null; name: string | null }
  /** Go in now. It is used up. */
  | { is: "open" };

type Env = {
  load: () => RosterBook;
  save: (book: RosterBook) => void;
  /** A whole round that began after this was called. False when GitHub couldn't be reached. */
  look: () => Promise<boolean>;
  people: () => readonly LocalProfileLike[];
  /** GitHub's time. */
  now: () => number | null;
  device: () => Promise<string>;
};

const put = (book: RosterBook, family: string, id: string, v: Json): void => {
  book.items[family + id] = nextItem(v, book.items[family + id], Date.now());
};
const without = (all: Record<string, Asked>, id: string): Record<string, Asked> => {
  const { [id]: _, ...rest } = all;
  return rest;
};

/** What a locked device does to be let in, and what the others answer. */
export function unlocking({ load, save, look, people: here, now, device }: Env) {
  /** `id`: whose lock it is. `opens`: who is to be opened, as the account knows them now. */
  const looked = async (localId: string, target: string) => {
    const time = (await look()) ? now() : null;
    const { ids, items } = load();
    const id = ids[localId];
    const opens = opensOf(items, ids[target]);
    const one = here().find((other) => other.id === target);
    if (!one || !opens || !namedLike(one.name, opens.name)) return null;
    return time !== null && id ? { time, id, opens } : null;
  };

  return {
    /** Asks the devices that have the PIN. It counts for ten minutes. */
    async askToOpen(localId: string, target: string): Promise<UnlockStep> {
      const from = await device();
      const at = await looked(localId, target);
      if (!at) return { is: "offline" };
      const id = crypto.randomUUID();
      const book = load();
      put(book, ASK, at.id, turnValue({ id, from, t: at.time, state: "asked", opens: at.opens }));
      book.asks[at.id] = { id, opens: at.opens };
      save(book);
      return { is: (await look()) ? "waiting" : "offline" };
    },

    async answerToAsking(localId: string, target: string): Promise<UnlockStep> {
      const at = await looked(localId, target);
      // Deleted meanwhile is no matter of the internet.
      if (!at) return (await look()) && now() !== null ? { is: "over" } : { is: "offline" };
      const book = load();
      const mine = book.asks[at.id];
      const ask = readAsk(book.items[ASK + at.id]?.v);
      if (!mine || !ask || ask.id !== mine.id || !askCounts(ask, at.time)) return { is: "over" };
      // A yes is only for who was asked about, under the name that was read there.
      if (!sameOpens(mine.opens, at.opens) || !sameOpens(ask.opens, at.opens))
        return { is: "over" };
      if (ask.state === "asked") return { is: "waiting" };
      if (ask.state === "no") return { is: "refused" };
      if (ask.state === "yes") {
        put(book, ASK, at.id, turnValue({ ...ask, state: "used" }));
        save(book);
        // Used up in the account first, then it opens.
        if (!(await look())) return { is: "offline" };
        const held = readAsk(load().items[ASK + at.id]?.v);
        if (held?.id !== mine.id || held.state !== "used") return { is: "over" };
        if (!opensStill(load().items, mine.opens)) return { is: "over" };
      }
      const after = load();
      save({ ...after, asks: without(after.asks, at.id) });
      return { is: "open" };
    },

    /** The last way in, or how far it is. `starts`: begin it when none runs. */
    async waitToOpen(localId: string, target: string, starts: boolean): Promise<UnlockStep> {
      const from = await device();
      const at = await looked(localId, target);
      if (!at) return { is: "offline" };
      const book = load();
      const mine = book.waits[at.id];
      let held = readWait(book.items[WAIT + at.id]?.v);
      const fits = sameOpens(mine?.opens, at.opens) && sameOpens(held?.opens, at.opens);
      if (held && mine && held.id === mine.id && fits) {
        if (waitOpens(held, mine.id, at.time)) {
          put(book, WAIT, at.id, turnValue({ ...held, state: "done" }));
          save(book);
          if (!(await look())) return { is: "offline" };
          held = readWait(load().items[WAIT + at.id]?.v);
          if (held?.id !== mine.id) return { is: "over" };
          if (!opensStill(load().items, mine.opens)) return { is: "over" };
        }
        // A stop that came in at the same moment counts.
        if (held.state === "done") {
          const after = load();
          save({ ...after, waits: without(after.waits, at.id) });
          return { is: "open" };
        }
      }
      if (held && !mayStartWait(held, at.time)) {
        const until = waitEnds(held);
        if (held.state === "stopped") return { is: "stopped", until };
        const here = held.id === mine?.id && fits;
        const name = opensStill(book.items, held.opens) ? shownName(held.opens!.name) : null;
        return { is: "runs", until, from: here ? null : held.from, name };
      }
      if (!starts) return { is: "over" };
      const id = crypto.randomUUID();
      const next = load();
      const wait = { id, from, t: at.time, state: "running" as const, opens: at.opens };
      put(next, WAIT, at.id, turnValue(wait));
      next.waits[at.id] = { id, opens: at.opens };
      save(next);
      if (!(await look())) return { is: "offline" };
      return { is: "runs", until: waitEnds(wait), from: null, name: shownName(at.opens.name) };
    },

    /** On a device that has the PIN. `allows`: after it was typed there. */
    answer(question: UnlockQuestion, allows: boolean, people: readonly LocalProfileLike[]): void {
      const book = load();
      const id = book.ids[question.profile];
      const whose = people.find((one) => one.id === question.profile);
      const ask = readAsk(book.items[ASK + id]?.v);
      const time = now();
      if (!whose || !isHeld(whose, people) || time === null || ask?.id !== question.id) return;
      if (ask.state !== "asked" || !askCounts(ask, time)) return;
      // Not for anything but what the question said.
      if (question.opens ? !sameOpens(ask.opens, question.opens) : ask.opens) return;
      if (ask.opens && !whoOpens(book, ask.opens, people)) return;
      put(book, ASK, id, turnValue({ ...ask, state: allows ? "yes" : "no" }));
      save(book);
      void look();
    },

    stop(notice: UnlockNotice): void {
      const book = load();
      const wait = readWait(book.items[WAIT + notice.shared]?.v);
      if (wait?.id !== notice.id || wait.state !== "running") return;
      put(book, WAIT, notice.shared, turnValue({ ...wait, state: "stopped" }));
      save(book);
      void look();
    },
  };
}

/** The profile here that `opens` is about. Null when it isn't here, or has another name. */
function whoOpens(book: RosterBook, opens: Opens, people: readonly LocalProfileLike[]) {
  if (!opensStill(book.items, opens)) return null;
  const one = people.find((other) => book.ids[other.id] === opens.id);
  return one && namedLike(one.name, opens.name) ? one : null;
}

export const unlock = unlocking({
  load: loadRosterBook,
  save: saveRosterBook,
  look: lookAtGitHub,
  people: readLocalRoster,
  now: gitHubNow,
  device: deviceName,
});

/** A name from the account, as short as those that are typed here. */
const shownName = (name: string): string => [...name.trim()].slice(0, NAME_MAX).join("");

/**
 * A locked device asks to open a profile. `id` is that of the asking, `profile` the one here whose PIN
 * it is about, `name` that of who opens as this device knows it; null where an older app didn't say.
 * `unknown`: that one isn't here, or has another name, so nothing can be allowed.
 */
export type UnlockQuestion = {
  id: string;
  profile: string;
  opens: Opens | null;
  name: string | null;
  unknown: boolean;
  /** The profile that is locked there is itself the one that opens. */
  itself: boolean;
  from: string;
};
/** What can be done somewhere when the 24 hours are over. `opens`: whether `name` is who opens. */
export type UnlockNotice = {
  id: string;
  shared: string;
  name: string;
  opens: boolean;
  from: string;
  ends: number;
};

const saidUnknown = new Set<string>();
/** It was read that the profile isn't here yet. Once it is, the question comes after all. */
export const noteUnknown = (question: UnlockQuestion): void => void saidUnknown.add(question.id);

export function unlockQuestion(
  book: RosterBook,
  people: readonly LocalProfileLike[],
  now: number | null,
): UnlockQuestion | null {
  if (now === null) return null;
  for (const one of people) {
    const id = book.ids[one.id];
    const ask = id ? readAsk(book.items[ASK + id]?.v) : null;
    if (ask?.state !== "asked" || !askCounts(ask, now) || book.asks[id]?.id === ask.id) continue;
    if (!isHeld(one, people)) continue;
    const who = ask.opens && whoOpens(book, ask.opens, people);
    const unknown = !!ask.opens && !who;
    if (unknown && saidUnknown.has(ask.id)) continue;
    return {
      id: ask.id,
      profile: one.id,
      opens: ask.opens,
      name: who?.name ?? null,
      unknown,
      itself: ask.opens?.id === id,
      from: ask.from,
    };
  }
  return null;
}

/** Read. It is said again at the next start. */
const seenNotices = new Set<string>();
export const noted = (notice: UnlockNotice): void => void seenNotices.add(notice.id);

export function unlockNotice(book: RosterBook, now: number | null): UnlockNotice | null {
  if (now === null) return null;
  for (const [key, item] of Object.entries(book.items)) {
    if (!key.startsWith(WAIT)) continue;
    const shared = key.slice(WAIT.length);
    const wait = readWait(item.v);
    if (wait?.state !== "running" || now >= waitEnds(wait) || seenNotices.has(wait.id)) continue;
    const card = book.items[`profile|${shared}`]?.v;
    const name = card && typeof card === "object" && !Array.isArray(card) ? card.name : null;
    if (book.waits[shared]?.id === wait.id || typeof name !== "string") continue;
    // A name that isn't true is not passed on.
    const opens = opensStill(book.items, wait.opens);
    return {
      id: wait.id,
      shared,
      name: opens ? shownName(wait.opens!.name) : name,
      opens,
      from: wait.from,
      ends: waitEnds(wait),
    };
  }
  return null;
}

/** This grown-up's PIN is on another device and none is here, though the profile is in use. */
export function hasPinElsewhere(book: RosterBook, one: LocalProfileLike): boolean {
  const id = book.ids[one.id];
  return (
    !!id &&
    !isChild(one) &&
    lockOf(book.items, id)?.pin === true &&
    !isHeld(one, [one]) &&
    !isArrivedLocked(one)
  );
}

export const recoveryCodeOf = (book: RosterBook, localId: string): RecoveryCode | null =>
  lockOf(book.items, book.ids[localId])?.code ?? null;

/** There is no recovery code for this grown-up's profile yet. */
export function needsCode(book: RosterBook, one: LocalProfileLike): boolean {
  if (!writesLocks() || isChild(one) || !isHeld(one, [one])) return false;
  const lock = lockOf(book.items, book.ids[one.id]);
  return !!lock?.pin && !lock.code;
}

/** A code was written down. It is good for the children's profiles too. */
export function keepCode(
  code: RecoveryCode,
  localId: string,
  people: readonly LocalProfileLike[],
): void {
  if (!writesLocks()) return;
  const book = loadRosterBook();
  for (const one of people) {
    const id = book.ids[one.id];
    if (!id || !(one.id === localId || isChild(one)) || !isHeld(one, people)) continue;
    put(book, LOCK, id, lockValue(code));
  }
  saveRosterBook(book);
}

const OFFERS = "harbor.github.pin-offers.v1";
type Offer = "pin" | "code";
function offered(): string[] {
  try {
    const said = JSON.parse(localStorage.getItem(OFFERS) ?? "[]");
    return Array.isArray(said) ? said : [];
  } catch {
    return [];
  }
}
/** Each is offered once per profile, and only this device remembers the answer. */
export const wasOffered = (what: Offer, localId: string): boolean =>
  offered().includes(`${what}:${localId}`);
export function noteOffered(what: Offer, localId: string): void {
  if (wasOffered(what, localId)) return;
  try {
    localStorage.setItem(OFFERS, JSON.stringify([...offered(), `${what}:${localId}`]));
  } catch {
    // Offered again next time.
  }
}

/** The PIN of a locked profile, from what the sync passphrase opens. */
export async function heldPin(
  localId: string,
): Promise<{ is: "pin"; pin: string } | { is: "none" } | { is: "unknown" }> {
  try {
    const session = cloudSession();
    const seal = await currentSeal();
    const id = loadRosterBook().ids[localId];
    if (!session?.gist || !seal || !id || cloudState().paused) return { is: "unknown" };
    const github = new GitHub(sendToGitHub, gitHubHosts());
    const gist = await github.read(session.token, session.gist);
    if (!gist) return { is: "unknown" };
    const name = sealedFileName(id);
    const text = gist.files.get(name)?.text;
    if (text === undefined) return { is: "none" };
    const envelope = readEnvelope(text);
    const plain = envelope && seal.madeLike(envelope) ? await seal.open(text, name) : null;
    if (!plain) return { is: "unknown" };
    const item = parseFile(new TextDecoder().decode(plain)).items["key|pin"];
    const pin = (item as { v?: unknown } | null | undefined)?.v;
    return typeof pin === "string" && /^\d{4}$/.test(pin) ? { is: "pin", pin } : { is: "none" };
  } catch {
    return { is: "unknown" };
  }
}
