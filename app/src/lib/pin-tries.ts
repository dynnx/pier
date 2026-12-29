import { verifyProfilePassword } from "./profile-password";

/** Stays out of backups, by this name (backup.ts). */
const KEY = "harbor.pin.tries.v1";
const FREE_TRIES = 5;
/** Seconds to wait after the fifth wrong PIN, and after each one that follows. The last one stays. */
const WAITS = [30, 60, 120, 300, 900];
const FORGET_MS = 24 * 3_600_000;

/** `least`: seconds a server asked for, where that is longer than the wait here. */
type Tries = { wrong: number; at: number; least?: number };

/** Used when the storage takes nothing more, so that a full disk is no way round the wait. */
let kept: Record<string, Tries> = {};

function read(): Record<string, Tries> {
  try {
    const stored = JSON.parse(localStorage.getItem(KEY) ?? "{}") as Record<string, Tries | null>;
    // A damaged entry must neither stop Pier nor shut a place for good.
    const sound = Object.entries(stored ?? {}).filter(
      (entry): entry is [string, Tries] =>
        Number.isFinite(entry[1]?.wrong) && Number.isFinite(entry[1]?.at),
    );
    return { ...Object.fromEntries(sound), ...kept };
  } catch {
    return { ...kept };
  }
}

/**
 * How long ago each try was when Pier first saw it, and the running time then. From there on only the
 * running time counts, which nobody can set forward.
 *
 * The clock still decides over a restart, as nothing else on every device goes on while Pier is
 * closed: setting it forward and then starting Pier again does end a wait. While a device sleeps the
 * running time may stand still, so a wait can last longer there, never shorter.
 */
const seen = new Map<string, { ago: number; run: number }>();

/** Milliseconds since that try. Below 0 when the clock was set back before Pier started. */
function since(id: string, at: number): number {
  const name = `${at} ${id}`;
  const run = performance.now();
  const first = seen.get(name) ?? { ago: Date.now() - at, run };
  seen.set(name, first);
  return first.ago + run - first.run;
}

// Before anybody can go and change the clock.
for (const [id, { at }] of Object.entries(read())) since(id, at);

function write(id: string, tries: Tries | null): void {
  const all = read();
  for (const [one, { at }] of Object.entries(all)) if (since(one, at) > FORGET_MS) delete all[one];
  if (tries) {
    all[id] = tries;
    since(id, tries.at);
  } else delete all[id];
  try {
    localStorage.setItem(KEY, JSON.stringify(all));
    kept = {};
  } catch {
    kept = all;
  }
}

/** Tries belong to the PIN itself: every place that asks for it shares them, and a new PIN starts clean. */
const idOf = (hash: string) => hash.slice(-12);

function waitAfter({ wrong, least = 0 }: Tries): number {
  const step = wrong < FREE_TRIES ? 0 : WAITS[Math.min(wrong - FREE_TRIES, WAITS.length - 1)];
  return Math.max(step, least) * 1000;
}

/**
 * Milliseconds until there may be another try; 0 when there may be one now. `id` is the PIN's own, or
 * a name for one that Pier does not keep itself.
 */
export function triesWait(id: string): number {
  const tries = read()[id];
  const wait = tries ? waitAfter(tries) : 0;
  if (!(wait > 0)) return 0;
  const ago = since(id, tries.at);
  if (ago < 0) {
    // Counting from the old time could keep a parent out for years.
    write(id, { ...tries, at: Date.now() });
    return wait;
  }
  return Math.max(0, wait - ago);
}

/** Counts a try as wrong. Do it before the answer is known, so that closing Pier in between saves none. */
export function noteTry(id: string): void {
  const before = read()[id];
  const fresh = !before || since(id, before.at) > FORGET_MS;
  write(id, { wrong: (fresh ? 0 : before.wrong) + 1, at: Date.now() });
}

/** Puts the count back to what it is now, for a try that was no wrong one after all. */
export function keepTries(id: string): () => void {
  const before = read()[id] ?? null;
  return () => write(id, before);
}

/** The PIN was right: the count starts again. */
export const forgetTries = (id: string): void => write(id, null);

/** A server wants a longer wait after the last try. */
export function holdTries(id: string, seconds: number): void {
  const tries = read()[id];
  if (tries && seconds > 0) write(id, { ...tries, least: seconds });
}

/** Milliseconds until this PIN may be tried again; 0 when it may be now. */
export const pinWait = (hash: string): number => triesWait(idOf(hash));

/** Whether the PIN is right. Nothing is right while there is a wait. */
export async function tryPin(
  pin: string,
  hash: string,
  verify = verifyProfilePassword,
): Promise<boolean> {
  if (pinWait(hash) > 0) return false;
  const id = idOf(hash);
  noteTry(id);
  if (!(await verify(pin, hash))) return false;
  forgetTries(id);
  return true;
}

/** Checks a PIN, and tells how long to wait before it may be tried again. */
export type PinCheck = ((pin: string) => Promise<boolean>) & {
  wait?: () => number;
  /** Of several people, the place of the one whose PIN was right last; -1 before that. */
  fits?: () => number;
};

/**
 * The PIN of any one of several people. A wrong one counts for each of them, a right one for none.
 * `verify`: for those that are not kept in Pier's own way.
 */
export function anyPinCheck(hashes: string[], verify?: typeof verifyProfilePassword): PinCheck {
  let last = -1;
  const check = async (pin: string) => {
    const open = hashes.filter((hash) => pinWait(hash) === 0);
    const undo = open.map((hash) => keepTries(idOf(hash)));
    const right = await Promise.all(open.map((hash) => tryPin(pin, hash, verify)));
    if (!right.includes(true)) return false;
    last = hashes.indexOf(open[right.indexOf(true)]);
    undo.forEach((one, i) => right[i] || one());
    return true;
  };
  return Object.assign(check, {
    wait: () => Math.min(...hashes.map(pinWait)),
    fits: () => last,
  });
}

type Answer = { ok: boolean; message?: string };

/** This PIN, or one that `other` takes. A right one is no wrong try for the rest. */
export function pinOr(
  hash: string,
  other: ((pin: string) => Promise<boolean | Answer>) & { wait?: () => number },
): ((pin: string) => Promise<Answer>) & { wait: () => number } {
  const otherWait = () => other.wait?.() ?? 0;
  const check = async (pin: string): Promise<Answer> => {
    const undo = pinWait(hash) === 0 ? keepTries(idOf(hash)) : null;
    if (undo && (await tryPin(pin, hash))) return { ok: true };
    if (otherWait() > 0) return { ok: false };
    const answer = await other(pin);
    const told = typeof answer === "boolean" ? { ok: answer } : answer;
    if (told.ok) undo?.();
    return told;
  };
  return Object.assign(check, { wait: () => Math.min(pinWait(hash), otherWait()) });
}

export function pinCheck(hash: string): PinCheck {
  return Object.assign((pin: string) => tryPin(pin, hash), { wait: () => pinWait(hash) });
}
