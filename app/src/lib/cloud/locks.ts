import { hasPin } from "@/lib/pin-needed";
import type { Json, SyncItem, SyncItems } from "@/lib/tv-link/sync";
import { NAME_MAX } from "./child-change";
import { readCode, type RecoveryCode } from "./recovery-code";

/**
 * A grown-up's profile that has a PIN arrives locked on a new device (BUG 547, part B). How it is
 * stored and which ways lead in: swarm/plans/profile-arrives-locked.md, parts 1 to 3. The same on
 * every app (`ProfileLocks.swift`). Times are GitHub's, in milliseconds, never this device's.
 */
export const LOCK = "lock|";
export const ASK = "ask|";
export const WAIT = "wait|";
export const ANSWER_COUNTS = 10 * 60_000;
export const WAIT_TAKES = 24 * 3_600_000;

/**
 * Off until every app has the page: an app without it would be a dead end. Asking and waiting only
 * ever follow a lock.
 */
const WRITES_LOCKS = false;
let writes = WRITES_LOCKS;
export const writesLocks = (): boolean => writes;
/** For tests only. */
export function setWritesLocks(on: boolean): void {
  writes = on;
}

/** The next item under this key: always newer than the one it replaces. */
export const nextItem = (v: Json, held: SyncItem | undefined, now: number): SyncItem => ({
  at: Math.max(now, (held?.at ?? 0) + 1),
  v,
});

type Fields = Record<string, Json>;
const fieldsOf = (value: Json | undefined): Fields | null =>
  value && typeof value === "object" && !Array.isArray(value) ? (value as Fields) : null;

/** Whether a profile has a PIN on some device. The PIN, or anything made from it, is never in here. */
export type ProfileLock = { pin: boolean; code: RecoveryCode | null };

/**
 * Null when it can't be read. That is no lock for a profile that arrives, and never opens one that
 * is locked already.
 */
export function readLock(value: Json | undefined): ProfileLock | null {
  const v = fieldsOf(value);
  if (typeof v?.pin !== "boolean") return null;
  return { pin: v.pin, code: v.pin ? readCode(v.code) : null };
}
export const lockOf = (items: SyncItems, id: string): ProfileLock | null =>
  readLock(items[LOCK + id]?.v);
export const lockValue = (code: RecoveryCode | null = null): Json =>
  code ? { pin: true, code } : { pin: true };

/**
 * Who opens after the yes or the 24 hours, not whose lock it is. `name` is that of the account's card,
 * letter by letter: with another name there, or no card, it opens nothing any more.
 */
export type Opens = { id: string; name: string };
type Turn<State extends string> = {
  id: string;
  from: string;
  t: number;
  state: State;
  /** Null where an app didn't say so; `UNCLEAR` where that can't be read. */
  opens: Opens | null;
};
/** A locked device asks to be let in, one that has the PIN answers. */
export type UnlockAsk = Turn<"asked" | "yes" | "no" | "used">;
/** The last way in. Every device tells about it for 24 hours, and any grown-up can stop it. */
export type UnlockWait = Turn<"running" | "stopped" | "done">;

function readOpens(value: Json | undefined): Opens | null {
  const v = fieldsOf(value);
  if (!v || typeof v.id !== "string" || !v.id || v.id.length > 64) return null;
  if (typeof v.name !== "string" || !v.name || v.name.length > OPENS_NAME_MAX) return null;
  return { id: v.id, name: v.name };
}
const OPENS_NAME_MAX = 200;
/** It is about nobody, so nothing can be allowed and nothing opens. */
const UNCLEAR: Opens = { id: "", name: "" };
export const sameOpens = (a: Opens | null | undefined, b: Opens | null | undefined): boolean =>
  !!a && !!b && a.id === b.id && a.name === b.name;
/** What the account's card says of that profile. Null when it is deleted, or never got there. */
export const opensOf = (items: SyncItems, id: string | undefined): Opens | null =>
  id ? readOpens({ id, name: fieldsOf(items[`profile|${id}`]?.v)?.name ?? null }) : null;
/**
 * That a profile here has the name of its card. A long one is cut here (`shown` in roster.ts), and one
 * that was changed here may still wait to be sent.
 */
export const namedLike = (here: string, card: string): boolean => {
  const cut = (name: string) => name.trim().slice(0, 32).trim();
  return cut(here) === cut(card);
};
/** It is still there under the name that was asked for. */
export const opensStill = (items: SyncItems, opens: Opens | null): boolean =>
  sameOpens(opens, opensOf(items, opens?.id));

function readTurn<State extends string>(
  value: Json | undefined,
  states: readonly State[],
): Turn<State> | null {
  const v = fieldsOf(value);
  if (!v || typeof v.id !== "string" || !v.id || v.id.length > 64) return null;
  if (typeof v.t !== "number" || !Number.isFinite(v.t)) return null;
  const state = states.find((one) => one === v.state);
  if (!state) return null;
  const from = typeof v.from === "string" ? v.from.trim().slice(0, NAME_MAX) : "";
  const opens = v.opens === undefined ? null : (readOpens(v.opens) ?? UNCLEAR);
  return { id: v.id, from, t: v.t, state, opens };
}
export const readAsk = (value: Json | undefined): UnlockAsk | null =>
  readTurn(value, ["asked", "yes", "no", "used"]);
export const readWait = (value: Json | undefined): UnlockWait | null =>
  readTurn(value, ["running", "stopped", "done"]);

export function turnValue({ id, from, t, state, opens }: Turn<string>): Json {
  const name = from.trim().slice(0, NAME_MAX);
  return {
    id,
    t,
    state,
    ...(name ? { from: name } : null),
    ...(opens ? { opens: { ...opens } } : null),
  };
}

/** Still to be answered, or answered in time. */
export const askCounts = (ask: UnlockAsk, now: number): boolean =>
  now >= ask.t - 60_000 && now - ask.t <= ANSWER_COUNTS;

export const waitEnds = (wait: UnlockWait): number => wait.t + WAIT_TAKES;
export const waitOpens = (wait: UnlockWait, mine: string, now: number): boolean =>
  wait.state === "running" && wait.id === mine && now >= waitEnds(wait);
/**
 * Whether another one may start: only a day after the last one began, unless that was used. One
 * that ran out unused may belong to a device that is gone. The new one is told everywhere again.
 */
export const mayStartWait = (held: UnlockWait | null, now: number): boolean =>
  !held || held.state === "done" || now >= waitEnds(held);

type Person = {
  id: string;
  isPrimary: boolean;
  passwordHash?: string | null;
  kid?: { parentPinHash?: string | null } | null;
};
export const isChild = (one: Person): boolean => !one.isPrimary && !!one.kid;

/**
 * Whether this device can check a PIN for that profile. For a child's: a parent PIN or a grown-up's.
 * `kept`: a removed grown-up's PIN that still keeps the children in.
 */
export const holdsPin = (one: Person, people: readonly Person[], kept = false): boolean =>
  isChild(one)
    ? !!one.kid?.parentPinHash || kept || people.some((other) => !isChild(other) && hasPin(other))
    : hasPin(one);
