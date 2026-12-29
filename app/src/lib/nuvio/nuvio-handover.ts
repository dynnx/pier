/**
 * What the two profiles of a handover had, kept until Nuvio has either all of the change or none of
 * it. When Nuvio can't be reached to take a failed one back, that is done later from here.
 */
import { getNuvioAccountId, isNuvioSignedIn, loadNuvioState } from "./nuvio-client";
import { clearNuvioPin, pushNuvioProfiles, readNuvioRoster, setNuvioPin } from "./nuvio-profiles";
import { howNuvioListsStand, putBackNuvioLists, type NuvioLists } from "./nuvio-sync";
import type { NuvioProfile } from "./nuvio-types";

/** The PIN of a place before (null: it had none) and the one a handover puts there. */
export type HandoverPin = { slot: number; own: string | null; other: string | null };

export type Handover = {
  accountId: string;
  slot: number;
  at: number;
  /** Until then another window is still at it. */
  busyUntil: number;
  profiles: NuvioProfile[];
  lists: NuvioLists;
  /** What may have been changed at Nuvio and has to go back. */
  listsTouched: boolean;
  /** Nuvio took the new names, and all of the lists, from this handover. */
  namesDone?: boolean;
  listsDone?: boolean;
  pinsTouched: boolean;
};

const BUSY_MS = 5 * 60_000;
const TOO_OLD_MS = 24 * 60 * 60_000;
const AGAIN_MS = 20_000;
/** The first try, and how long to wait before each of the others. */
const TRIES = [0, 0, 1000, 2500];

const keyOf = (accountId: string) => `harbor.nuvio.handover.${accountId}`;

/** PINs are never stored, so after a restart they can't go back. */
let left: { it: Handover; pins: HandoverPin[] } | null = null;
let busy = false;
let timer: ReturnType<typeof setTimeout> | null = null;

/** Tries `step` until it works. */
export async function again(step: () => Promise<boolean>, waits: number[]): Promise<boolean> {
  for (const wait of waits) {
    if (wait > 0) await new Promise((done) => setTimeout(done, wait));
    if (await step().catch(() => false)) return true;
  }
  return false;
}

export function beginHandover(
  it: Pick<Handover, "accountId" | "slot" | "profiles" | "lists">,
): Handover {
  const now = Date.now();
  return { ...it, at: now, busyUntil: now + BUSY_MS, listsTouched: false, pinsTouched: false };
}

/** Kept here too, for when the app is closed in the middle. Without room for it, it goes on without. */
export function noteHandover(it: Handover): void {
  try {
    localStorage.setItem(keyOf(it.accountId), JSON.stringify(it));
  } catch {
    localStorage.removeItem(keyOf(it.accountId));
  }
}

export function endHandover(it: Handover): void {
  localStorage.removeItem(keyOf(it.accountId));
  if (left?.it.accountId === it.accountId) left = null;
}

function readHandover(accountId: string): Handover | null {
  try {
    const it = JSON.parse(localStorage.getItem(keyOf(accountId)) ?? "null") as Handover | null;
    return it?.accountId === accountId && it.profiles?.length === 2 && it.lists ? it : null;
  } catch {
    return null;
  }
}

async function putBackPin({ slot, own, other }: HandoverPin): Promise<boolean> {
  // Which of the two is there now depends on how far it came.
  for (const current of new Set([other ?? undefined, own ?? undefined])) {
    const done = own ? await setNuvioPin(slot, own, current) : await clearNuvioPin(slot, current);
    if (done.unlocked) return true;
  }
  if (own) return false;
  const now = (await readNuvioRoster())?.find((one) => one.profile_index === slot);
  return now?.pin_enabled === false;
}

/** Whether the two are in their old places, going by the names. Null: neither can be made out. */
function changedPlaces(it: Handover, now: NuvioProfile[]): boolean | null {
  const [one, two] = it.profiles;
  const face = (p?: NuvioProfile) =>
    one.name === two.name
      ? JSON.stringify([
          p?.name,
          p?.avatar_id ?? "",
          p?.avatar_url ?? "",
          p?.avatar_color_hex ?? "",
        ])
      : p?.name;
  if (face(one) === face(two)) return false;
  const at = (was: NuvioProfile) => face(now.find((p) => p.profile_index === was.profile_index));
  // One of them may have been given a new name since. The other one tells.
  const old = at(one) === face(one) || at(two) === face(two);
  const changed = at(one) === face(two) || at(two) === face(one);
  return old === changed ? null : changed;
}

/**
 * What a handover that is taken back later still has to do. In between it can have been done on
 * another device, or a profile can have got a new name, and that stays.
 */
async function whatIsLeft(
  it: Handover,
  roster: NuvioProfile[],
): Promise<"nothing" | "wait" | { names: boolean }> {
  const names = changedPlaces(it, roster);
  if (names === null) return "nothing";
  const lists = await howNuvioListsStand(it.lists, it.accountId);
  if (!lists) return "wait";
  const swapped = lists.away > 0 && lists.home + lists.both === 0;
  if (!names) {
    // Each has the other's lists under the old names: a handover on top of what this one left.
    if (swapped) it.listsTouched = true;
    return it.listsTouched || it.pinsTouched ? { names } : "nothing";
  }
  // All of it is done, and not by this one.
  if (swapped && !it.listsDone) return "nothing";
  if (it.namesDone) return { names };
  // This one didn't get that far, as it seemed. Where the lists are says who changed the names.
  if (lists.home > lists.away) return { names };
  return lists.both > 0 && lists.away === lists.home ? "wait" : "nothing";
}

/** Gives both profiles back what they had. True when all of it is there. */
async function undo(
  it: Handover,
  pins: HandoverPin[],
  waits: number[],
  known?: NuvioProfile[],
): Promise<boolean> {
  const sameAccount = () => isNuvioSignedIn() && getNuvioAccountId() === it.accountId;
  if (!sameAccount()) return false;
  let roster: NuvioProfile[] | undefined;
  await again(async () => !!(roster = (await readNuvioRoster()) ?? undefined), waits);
  if (!roster?.length) roster = known;
  if (!roster || !sameAccount()) return false;
  // One of them was deleted since, so there is nobody to give it back to.
  if (!it.profiles.every((was) => roster!.some((one) => one.profile_index === was.profile_index)))
    return true;

  // `known` comes right after the failure, when nobody else can have been at it.
  const todo = known ? { names: true } : await whatIsLeft(it, roster);
  if (todo === "nothing") return true;
  if (todo === "wait") return false;

  if (it.listsTouched && (await putBackNuvioLists(it.lists, it.accountId, it.at, waits)))
    it.listsTouched = it.listsDone = false;
  let pinsBack = !it.pinsTouched;
  if (it.pinsTouched && pins.length > 0) {
    pinsBack = true;
    for (const pin of pins)
      if (!(await again(async () => sameAccount() && (await putBackPin(pin)), waits)))
        pinsBack = false;
  }
  if (!sameAccount()) return false;
  // A PIN nobody knows any more doesn't keep the rest from being finished.
  const rest = !it.listsTouched && (pinsBack || pins.length === 0);
  if (!todo.names) return rest;
  const now = roster;
  const payload = now.map((one) => {
    const was = it.profiles.find((had) => had.profile_index === one.profile_index);
    if (!was)
      return {
        ...one,
        avatar_color_hex: one.avatar_color_hex || "#1E88E5",
        pin_enabled: Boolean(one.pin_enabled),
      };
    // Later it is the one from the other place who goes back, with a new name or picture too.
    const other = it.profiles.find((had) => had !== was)!.profile_index;
    const who = (!known && now.find((p) => p.profile_index === other)) || was;
    return {
      profile_index: was.profile_index,
      name: who.name,
      avatar_id: who.avatar_id,
      avatar_url: who.avatar_url,
      avatar_color_hex: who.avatar_color_hex || "#1E88E5",
      uses_primary_addons: Boolean(was.uses_primary_addons),
      uses_primary_plugins: Boolean(was.uses_primary_plugins),
      profile_background_id: who.profile_background_id || null,
      profile_background_url: who.profile_background_url || null,
      pin_enabled: Boolean(pinsBack ? was.pin_enabled : one.pin_enabled),
    };
  });
  const named = await again(() => pushNuvioProfiles(payload, { known: roster }), waits);
  return named && rest;
}

/** Right after a failure. What doesn't work now is tried again later. */
export async function undoHandover(it: Handover, pins: HandoverPin[]): Promise<void> {
  noteHandover(it);
  if (await undo(it, pins, TRIES, loadNuvioState().profiles)) return endHandover(it);
  it.busyUntil = 0;
  left = { it, pins };
  noteHandover(it);
  later();
}

function later(): void {
  if (timer) return;
  timer = setTimeout(() => {
    timer = null;
    void finishNuvioHandover();
  }, AGAIN_MS);
  (timer as { unref?: () => void }).unref?.();
}

/** Takes back what is left of a failed handover. False: something still is, or one is running. */
export async function finishNuvioHandover(): Promise<boolean> {
  if (busy) return false;
  const accountId = getNuvioAccountId();
  if (!accountId || !isNuvioSignedIn()) return true;
  const mine = left?.it.accountId === accountId ? left : null;
  const it = mine?.it ?? readHandover(accountId);
  if (!it) return true;
  if (Date.now() - it.at > TOO_OLD_MS) {
    endHandover(it);
    return true;
  }
  if (it.busyUntil > Date.now()) {
    later();
    return false;
  }
  busy = true;
  try {
    if (await undo(it, mine?.pins ?? [], [0])) {
      endHandover(it);
      window.dispatchEvent(new CustomEvent("harbor:nuvio-playback-updated"));
      return true;
    }
    if (mine) noteHandover(it);
    later();
    return false;
  } finally {
    busy = false;
  }
}

/** Runs one handover at a time, and none on top of what a failed one left. */
export async function onlyHandover(run: () => Promise<boolean>): Promise<boolean> {
  if (!(await finishNuvioHandover()) || busy) return false;
  busy = true;
  try {
    return await run();
  } finally {
    busy = false;
  }
}
