import { useSyncExternalStore } from "react";
import { gitHubHosts } from "@/lib/cloud/config";
import { GitHub } from "@/lib/cloud/github";
import { sendToGitHub } from "@/lib/cloud/send";
import {
  cloudSession,
  cloudState,
  onGitHubSignIn,
  signedIn,
  signOutOfGitHub,
  subscribeCloud,
} from "@/lib/cloud/session";
import { subscribeSecretsSettled } from "@/lib/secret-store";
import { harborServer } from "@/lib/server/info";
import { sublingProfileOpen, sublingTurn } from "@/lib/server/subling-storage";
import type { Json } from "@/lib/tv-link/sync";
import {
  bookOfAnotherSignIn,
  cameWithAccount,
  forgetOutdated,
  keepWaiting,
  noteOwner,
  ofAnother,
  outdated,
  ownerOf,
  pierLogin,
  someoneLeft,
  stopWaiting,
  waitingOffer,
  type Offer,
} from "./account-of";
import {
  copySublingWords,
  engineClosed,
  installSublingHost,
  linkSubling,
  newSublingStore,
  openChosenStore,
  setSublingValues,
  sublingStoreOpen,
  sublingValues,
  watchSublingValues,
} from "./host";
import {
  keepApart,
  keptApart,
  nuvioOwner,
  onOtherProfile,
  otherProfiles,
  ownsSubling,
  ownSubling,
  SIGN_IN_KEYS,
  sublingOwned,
  wordsProfileId,
} from "./owner";
import { startSublingEngine } from "./state";
import {
  accountOfOpenStore,
  giveNewStore,
  giveOpenStore,
  openLooseStore,
  openStoreOf,
  storeName,
} from "./stores";

/**
 * Joins Subling's word sync with the Pier account. Both keep their own file on GitHub and their own
 * sync; what is shared is the sign-in. Subling's part, and the first sync that only adds words, is
 * in public/subling/host/link.js.
 */

export type SublingAccount = {
  /** Subling runs in this Pier and may be joined with the account. */
  here: boolean;
  /** Signing in to Pier turns the words on too. */
  follows: boolean;
  /** The profile in use is the one the words belong to. */
  mine: boolean;
  login: string | null;
  refused: boolean;
  syncedAt: number | null;
  working: boolean;
  failed: boolean;
  /** Signed in with another account than Pier, and nobody has said what to do about it. */
  ask: boolean;
};

type Config = { token?: string; login?: string; off?: boolean };
type Progress = { lastSync?: number; signinAgain?: boolean };

const KEYS = ["syncConfig", "syncState"];

let token: string | null = null;
/** Turned off here on purpose. Without a sign-in or this, nobody can say that there is none. */
let off = false;
/** The profile `token` and `off` were read for. Null until Subling's store has been read. */
let readFor: string | null = null;
let state: SublingAccount = {
  here: false,
  follows: false,
  mine: true,
  login: null,
  refused: false,
  syncedAt: null,
  working: false,
  failed: false,
  ask: false,
};
/** The profile and sign-in last tried by itself: one GitHub turns down is not tried on and on. */
let tried = "";
const attempt = (signIn: string) => `${wordsProfileId()} ${signIn}`;
/** Without an answer from GitHub it is tried again after these pauses, the last one from then on. */
const PAUSES_MS = [1, 5, 15, 60].map((minutes) => minutes * 60_000);
/** What waits for its next try, by profile and sign-in. */
const pauses = new Map<string, { tries: number; until: number }>();
/** Turned off while the sign-in was still on its way. */
let unwanted = false;
/**
 * Sign-ins other devices of this account sent sealed, by the profile they came for, until that
 * profile's Subling can take them. Also written down (account-of.ts), for after a restart.
 */
const offered = new Map<string, Offer>();
/** The last one each profile was sent, for when an older one still came in after it. */
const lastOffered = new Map<string, Offer>();
/** The sign-in on its way now, and how to let go of it. */
let joining: { offer: Offer; drop: () => void } | null = null;
const watchers = new Set<() => void>();
/** Subling's words are only read once the account is looked at, or a while after the start. */
const WAKE_MS = 12_000;
let awake = false;
let wake = () => {};
/** Joined out of sight: Pier's pages say nothing of Subling's account. */
let quiet = false;
/** Google TV and Pier Server, which more people use: what came with a Pier account leaves with it. */
let leaves = false;
const QUIET: SublingAccount = { ...state };
/** Loads Subling's background for a sign-in; what it gives back lets go of it again. */
type HoldEngine = () => () => void;
const startForGood: HoldEngine = () => {
  startSublingEngine();
  return () => {};
};
let holdEngine = startForGood;

/** On Pier Server every profile has words of its own. Elsewhere one has the main store (owner.ts). */
const mine = () => !!harborServer() || ownsSubling();

const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

function tell(next: Partial<SublingAccount>): void {
  state = { ...state, ...next };
  const pier = cloudState().user?.login;
  const { mine, login } = state;
  state.ask = !!(mine && pier && login && !same(pier, login) && !keptApart(pier, login));
  watchers.forEach((notify) => notify());
  const shared = JSON.stringify(sharedSublingSignIn() ?? null);
  if (shared !== lastShared) {
    lastShared = shared;
    signInWatchers.forEach((notify) => notify());
  }
}

const signInWatchers = new Set<() => void>();
/** The app has settled, so the words may be read as soon as sync wants the sign-in. */
let wakeForSync = false;
let lastShared = "null";
/** Told when the sign-in this device would share changes, without waking Subling up. */
export function subscribeSublingSignIn(notify: () => void): () => void {
  signInWatchers.add(notify);
  if (wakeForSync) wake();
  return () => void signInWatchers.delete(notify);
}

/** Words of someone else are here. `of` null: nobody knows whose. */
export type WordsQuestion = { of: string | null; pier: string };
let question: WordsQuestion | null = null;
/** Not asked again before the next start: the answer could not be saved. */
let unsaved = false;
let answering = false;
/** Signing in turns the words on, once it is known which. */
let joinNext = false;
let wantedNow = false;
const askWatchers = new Set<() => void>();

function ask(next: WordsQuestion | null): void {
  if (next?.of === question?.of && next?.pier === question?.pier) return;
  question = next;
  askWatchers.forEach((notify) => notify());
}

/** Nothing here may be joined with the account yet. */
const held = (): boolean => question !== null || !sublingStoreOpen();

function hasWords(values: Record<string, unknown>): boolean {
  const some = (value: unknown, counts: (one: unknown) => boolean) =>
    !!value && typeof value === "object" && Object.values(value).some(counts);
  const kept = (one: unknown) => !!one && !(one as { deleted?: unknown }).deleted;
  return (
    Object.entries(values).some(([key, words]) => key.startsWith("w:") && some(words, Boolean)) ||
    some(values.deck, kept) ||
    some(values.bookmarks, kept)
  );
}

/** Opens the words of the account that is signed in, or finds that someone has to say whose they are. */
async function wordsOfAccount(): Promise<void> {
  const pier = pierLogin();
  if (harborServer() || !pier || !mine()) return ask(null);
  if (openStoreOf(pier)) {
    await openChosenStore();
    return ask(null);
  }
  openLooseStore();
  await openChosenStore();
  const values = await sublingValues(null);
  if (pier !== pierLogin() || !mine() || !sublingStoreOpen()) return;
  const { token: signIn, login = "" } = (values.syncConfig ?? {}) as Config;
  let of = accountOfOpenStore();
  if (of == null && signIn && ofAnother(signIn, login)) of = ownerOf(signIn);
  // Subling syncs with this very account already.
  const theirs = !!signIn && same(login, pier);
  if (of === undefined || theirs || (!hasWords(values) && !signIn)) {
    giveOpenStore(pier);
    return ask(null);
  }
  if (!hasWords(values)) {
    // Only the last account's sign-in is here, and it stays with that account.
    const store = await newSublingStore(storeName(pier), false, SIGN_IN_KEYS);
    if (pier !== pierLogin() || !mine()) return;
    giveOpenStore(of);
    giveNewStore(store, pier);
    await openChosenStore();
    return ask(null);
  }
  ask({ of, pier });
}

/**
 * The answer. `add` false keeps the words out: they stay for the person they are from, and this
 * account starts with words of its own.
 */
export async function answerWords(add: boolean): Promise<void> {
  const asked = question;
  if (!asked || answering) return;
  answering = true;
  try {
    await claim();
    if (question !== asked || !mine()) return;
    if (add && asked.of === null) giveOpenStore(asked.pier);
    else {
      const store = await newSublingStore(storeName(asked.pier), add, SIGN_IN_KEYS);
      if (question !== asked || pierLogin() !== asked.pier) return;
      giveOpenStore(asked.of);
      giveNewStore(store, asked.pier);
    }
    joinNext = wantedNow && !quiet;
  } catch (error) {
    console.warn("[subling] the answer could not be saved:", error);
    unsaved = true;
    askWatchers.forEach((notify) => notify());
    return;
  } finally {
    answering = false;
  }
  await settle();
}

const askedNow = (): WordsQuestion | null => (unsaved ? null : question);
const subscribeAsk = (notify: () => void) => {
  askWatchers.add(notify);
  return () => void askWatchers.delete(notify);
};
export const useWordsQuestion = (): WordsQuestion | null =>
  useSyncExternalStore(subscribeAsk, askedNow, askedNow);
export const wordsQuestion = askedNow;

/** Takes the sign-in out that came with an account which is signed out here now. */
async function dropLeftBehind(): Promise<void> {
  const profile = wordsProfileId();
  const { token: signIn, login = "" } = ((await sublingValues(KEYS)).syncConfig ?? {}) as Config;
  if (profile !== wordsProfileId() || !signIn || !leftBehind(signIn, login)) return;
  // No `off`: nobody turned the words off, and the next person's sign-in may come.
  await setSublingValues({ syncConfig: {}, syncState: {} });
  if (!joining) restartEngine();
  const own = lastOffered.get(profile);
  if (own && !outdated(own)) {
    offered.set(profile, own);
    tried = "";
  }
}

async function refresh(): Promise<void> {
  await sublingProfileOpen();
  // Before the words of another account are opened, or it would stay with these.
  await dropLeftBehind();
  await wordsOfAccount();
  const profile = wordsProfileId();
  const { syncConfig, syncState } = (await sublingValues(KEYS)) as {
    syncConfig?: Config;
    syncState?: Progress;
  };
  if (profile !== wordsProfileId()) return refresh();
  token = syncConfig?.token || null;
  off = !!syncConfig?.off;
  readFor = profile;
  const name = syncConfig?.login ?? "";
  if (token && !ofAnother(token, name)) {
    const pier = pierLogin();
    if (pier) noteOwner(token, pier, false);
  }
  tell({
    mine: mine(),
    login: token ? (syncConfig?.login ?? "") : null,
    refused: !!(token && syncState?.signinAgain),
    syncedAt: (token && syncState?.lastSync) || null,
  });
}

/**
 * Came with a Pier account that is signed out here now. On the Mac and Windows the person says
 * whether it goes along.
 */
function leftBehind(signIn: string, login: string): boolean {
  if (!leaves || !cameWithAccount(signIn)) return false;
  return pierLogin() === null || ofAnother(signIn, login);
}

/** Ends what Subling's background is doing, such as a sync with the last person's account. */
function restartEngine(): void {
  const frames = document.querySelectorAll?.<HTMLIFrameElement>('iframe[src*="engine.html"]') ?? [];
  for (const frame of frames) {
    engineClosed();
    frame.contentWindow?.location.reload();
  }
}

/** Lets go of sign-ins that were still to come, or on their way, for someone who has signed out. */
function dropOutdated(): void {
  forgetOutdated();
  for (const [profile, offer] of offered) if (outdated(offer)) offered.delete(profile);
  if (!leaves || !joining || !outdated(joining.offer)) return;
  joining.drop();
  restartEngine();
}

/** From here on these words are this profile's, and every other profile goes on with a copy. */
async function claim(): Promise<void> {
  if (harborServer() || sublingOwned()) return;
  await copySublingWords(otherProfiles(), SIGN_IN_KEYS);
  ownSubling();
}

/** Signs Subling in with the Pier account. Nothing changes here or on GitHub when it fails. */
export async function joinSubling(): Promise<void> {
  const session = cloudSession();
  if (!session) return;
  await refresh();
  if (!held()) await join({ token: session.token, of: session.login });
}

/**
 * Signs Subling in with this token, the first sync only adding words. Gives back what went wrong,
 * for those who may try again by themselves.
 */
async function join(offer: Offer): Promise<unknown> {
  if (state.working || !mine() || held()) return;
  unwanted = false;
  tell({ working: true, failed: false });
  let letGo = () => {};
  const other = otherProfileOpened();
  const dropped = new Promise<never>((_, refuse) => {
    const drop = () => refuse(Object.assign(new Error("Signed out of Pier."), { signedOut: true }));
    joining = { offer, drop };
  });
  dropped.catch(() => {});
  try {
    await claim();
    letGo = holdEngine();
    await Promise.race([linkSubling(offer.token), other.opened, dropped]);
    if (unwanted) await leaveSubling();
    return undefined;
  } catch (error) {
    if (!(error as { signedOut?: boolean } | null)?.signedOut) {
      console.warn("[subling] the sign-in could not be shared:", error);
      tell({ failed: true });
    }
    return error ?? new Error("Subling did not answer");
  } finally {
    joining = null;
    other.stop();
    letGo();
    tell({ working: false });
    await refresh();
  }
}

/** Signed out, or GitHub answered, and another try with this sign-in would get the same (SyncError in bg/sync.js). */
function clearNo(error: unknown): boolean {
  const said = error as { status?: number; rateLimited?: boolean; [key: string]: unknown };
  if (said.badToken || said.noPermission || said.signedOut) return true;
  return !said.rateLimited && !!said.status && said.status >= 400 && said.status < 500;
}

/** Whether this sign-in still has to wait for its next try. If so, the try comes by itself. */
function pausing(key: string): boolean {
  const left = (pauses.get(key)?.until ?? 0) - Date.now();
  if (left > 0) lookLater(left);
  return left > 0;
}

/** Tries a sign-in nobody asked for just now. False: GitHub never answered, so it comes again. */
async function tryByItself(offer: Offer): Promise<boolean> {
  const key = attempt(offer.token);
  tried = key;
  const error = await join(offer);
  const tries = pauses.get(key)?.tries ?? 0;
  pauses.delete(key);
  if (!error || unwanted || clearNo(error)) return true;
  const asked = Number((error as { retryAfter?: number }).retryAfter) || 0;
  const pause = Math.max(asked, PAUSES_MS[Math.min(tries, PAUSES_MS.length - 1)]);
  // Another profile opened halfway: that says nothing of the connection.
  if (key === attempt(offer.token))
    pauses.set(key, { tries: tries + 1, until: Date.now() + pause });
  if (tried === key) tried = "";
  return false;
}

/** Fails once another profile is chosen: Subling's page of the last one never answers. */
function otherProfileOpened(): { opened: Promise<never>; stop: () => void } {
  const profile = wordsProfileId();
  let stop = () => {};
  const opened = new Promise<never>((_, refuse) => {
    const look = () => {
      if (wordsProfileId() !== profile) refuse(new Error("Another profile is open."));
    };
    stop = onOtherProfile(look);
  });
  opened.catch(() => {});
  return { opened, stop };
}

/** Off for this device. The words stay here and on GitHub. */
export async function leaveSubling(): Promise<void> {
  unwanted = true;
  offered.delete(wordsProfileId());
  stopWaiting(wordsProfileId());
  await setSublingValues({ syncConfig: { off: true }, syncState: {} });
  tell({ failed: false });
}

export function sublingLine(
  account: SublingAccount,
  t: (text: string, values?: Record<string, string>) => string,
): string {
  if (account.working) return t("Syncing…");
  if (account.failed) return t(SUBLING_FAILED);
  if (account.login === null)
    return t("Use this account for Subling too. Your words only get added.");
  if (account.refused) return t("GitHub wants you to sign in again.");
  const pier = cloudState().user?.login;
  if (pier && account.login && !same(pier, account.login))
    return t("Syncs with another account, {name}.", { name: account.login });
  if (!account.syncedAt) return t("Not synced yet.");
  const when = new Date(account.syncedAt);
  return t("Last synced {when}", {
    when: when.toLocaleString(undefined, {
      dateStyle: "medium",
      timeStyle: "short",
    }),
  });
}
export const SUBLING_FAILED = "That didn't work. Check the connection and try again.";

/** The other way round: Pier goes on with the account Subling has. */
export async function usePierWithSubling(): Promise<void> {
  if (!token || state.working) return;
  const mine = token;
  tell({ working: true, failed: false });
  try {
    const user = await new GitHub(sendToGitHub, gitHubHosts()).user(mine);
    await claim();
    signedIn(user, mine);
  } catch {
    tell({ failed: true });
  } finally {
    tell({ working: false });
  }
}

export function leaveApart(): void {
  const pier = cloudState().user?.login;
  if (pier && state.login) keepApart(pier, state.login);
  tell({});
}

/** Signing out of Pier may take Subling along. No question where it goes anyway. */
export const sharedWithPier = (account: SublingAccount): boolean => {
  if (leaves && token && cameWithAccount(token)) return false;
  const pier = cloudState().user?.login;
  return !!(account.here && account.mine && pier && account.login && same(pier, account.login));
};

export async function signOutOfBoth(): Promise<void> {
  await leaveSubling();
  signOutOfGitHub();
}

/** Both were signed in already, with one and the same account: they are one from now on. */
async function settle(): Promise<void> {
  dropOutdated();
  const waiting = waitingOffer(wordsProfileId());
  if (waiting && !offered.has(wordsProfileId())) offered.set(wordsProfileId(), waiting);
  if (offered.has(wordsProfileId())) await takeOffered();
  if (!awake) return;
  await refresh();
  if (held()) return;
  if (!token && offered.has(wordsProfileId())) await takeOffered();
  if (quiet) return;
  const joins = joinNext;
  joinNext = false;
  if (joins && state.login === null && state.mine) return joinSubling();
  const session = cloudSession();
  if (!session || cloudState().trouble === "signin" || state.working || !state.mine) return;
  if (!state.login || !same(state.login, session.login)) return;
  await claim();
  const key = attempt(session.token);
  if (!state.refused || token === session.token || tried === key || pausing(key)) return;
  if (!(await tryByItself({ token: session.token, of: session.login }))) pausing(key);
}

const sealedToken = (value: Json | undefined): string | null =>
  typeof value === "string" && /^[\x21-\x7e]{1,8000}$/.test(value) ? value : null;

/**
 * Subling's sign-in as `key|subling` in the sealed sync file, `{ token, login }`, the same in every
 * Pier: signing in to Subling on one device signs it in on the others that have the passphrase.
 * Only the profile the words belong to sends it, and only one GitHub still takes. Null: there is
 * none, as it was turned off here. Undefined: can't tell now, so what was sent before keeps its time.
 */
export function sharedSublingSignIn(): Json | undefined {
  if (!state.here || !mine() || state.refused || held()) return undefined;
  // Right after a switch, what was read is still the last profile's.
  if (readFor === null || readFor !== wordsProfileId()) return undefined;
  if (!token) return off ? null : undefined;
  if (ofAnother(token, state.login ?? "")) return undefined;
  return { token, login: state.login ?? "" };
}

/**
 * Another device's Subling sign-in. Taken only where Subling has none, or one GitHub turned down,
 * and never where it was turned off on purpose. A sign-out never spreads.
 */
export function adoptSharedSubling(value: Json): void {
  const record = value && typeof value === "object" && !Array.isArray(value) ? value : null;
  const next = sealedToken(record?.token);
  if (!next) return;
  // On a Nuvio account all profiles read one file, and only one of them can take the sign-in.
  const profile = nuvioOwner() ?? wordsProfileId();
  const offer = { token: next, of: cloudSession()?.login ?? null };
  if (outdated(offer)) return;
  if (offer.of) noteOwner(next, offer.of, true);
  offered.set(profile, offer);
  lastOffered.set(profile, offer);
  keepWaiting(profile, offer);
  void takeOffered().catch((error) => console.warn("[subling] the shared sign-in:", String(error)));
}

/** Is this a sign-in, as devices send it, that must not go between here and who is signed in now? */
export function sublingOfAnother(value: Json | undefined): boolean {
  const record = value && typeof value === "object" && !Array.isArray(value) ? value : null;
  const signIn = sealedToken(record?.token);
  if (!signIn) return false;
  const login = typeof record?.login === "string" ? record.login : "";
  return ofAnother(signIn, login) || leftBehind(signIn, login);
}
export { bookOfAnotherSignIn };

/** Another page of Pier Server is at it. Should it close halfway, this one takes over. */
const TURN_AGAIN_MS = 125_000;
let later: ReturnType<typeof setTimeout> | undefined;

function lookLater(ms: number): void {
  clearTimeout(later);
  later = setTimeout(() => {
    if (state.here) void settle().catch(() => {});
  }, ms);
}

async function takeOffered(): Promise<void> {
  const profile = wordsProfileId();
  if (!offered.has(profile) || !state.here || state.working) return;
  await refresh();
  const next = offered.get(profile);
  if (!next || profile !== wordsProfileId() || !state.mine || held()) return;
  const drop = () => {
    offered.delete(profile);
    stopWaiting(profile, next.token);
  };
  if (outdated(next)) return drop();
  if (off || (token && !state.refused) || token === next.token || tried === attempt(next.token))
    return drop();
  if (pausing(attempt(next.token))) return;
  if (harborServer()) {
    const turn = await sublingTurn();
    if (profile !== wordsProfileId() || offered.get(profile) !== next) return;
    if (turn === "wait") {
      lookLater(TURN_AGAIN_MS);
      return;
    }
    if (turn === "no") return drop();
  }
  if (state.working) return;
  offered.delete(profile);
  awake = true;
  const done = await tryByItself(next);
  if (done) stopWaiting(profile, next.token);
  // One that came in the meantime goes first.
  if (!done && !offered.has(profile)) offered.set(profile, next);
  if (offered.has(profile)) await takeOffered();
}

async function afterSignIn(again: boolean, wanted: boolean): Promise<void> {
  awake = true;
  await refresh();
  if (held()) {
    joinNext = wanted && !again;
    return;
  }
  // Someone who had turned the words off and only had to sign in again keeps them off.
  if (state.login === null && state.mine && wanted && !again) await joinSubling();
  else await settle();
}

/**
 * Mount once, beside Subling's engine. `wanted` is Subling being on in Settings. On Pier
 * Server signing in to Pier turns nothing on by itself: many people may use it. Out of sight
 * (`shown` false) it only shares Subling's sign-in with this account's other devices and takes theirs.
 */
export function followPierAccount(
  wanted: boolean,
  {
    shown = true,
    leaves: goes = !shown || harborServer() !== null,
    engine = startForGood,
  }: { shown?: boolean; leaves?: boolean; engine?: HoldEngine } = {},
): () => void {
  const auto = wanted && !harborServer();
  quiet = !shown;
  leaves = goes;
  wantedNow = auto;
  holdEngine = engine;
  installSublingHost();
  const quietly = (job: Promise<void>) =>
    void job.catch((error) => console.warn("[subling] account:", error));
  tell({ here: true, follows: auto });
  const look = () => quietly(settle());
  wake = () => {
    if (awake) return;
    awake = true;
    look();
  };
  const timer = setTimeout(() => {
    wakeForSync = true;
    if (shown || signInWatchers.size > 0 || waitingOffer(wordsProfileId())) wake();
  }, WAKE_MS);
  let pier = pierLogin();
  const accountChanged = () => {
    const now = pierLogin();
    // Subling's store has to be looked at, also right after the start.
    if (pier && now !== pier) awake = true;
    if (now !== pier) {
      // The same sign-in may come again with this account, and then counts as new.
      tried = "";
      pauses.clear();
      joinNext = false;
    }
    pier = now;
    look();
  };
  const stored = ({ key }: StorageEvent) => {
    if (key === null || key === "harbor.github.session.v1") accountChanged();
  };
  window.addEventListener("storage", stored);
  if (awake || (shown && watchers.size > 0)) {
    awake = true;
    look();
  }
  const stops = [
    () => clearTimeout(timer),
    () => clearTimeout(later),
    onOtherProfile(look),
    () => window.removeEventListener("storage", stored),
    // The app closed before a sign-out had reached Subling's store.
    subscribeSecretsSettled(() => {
      if (leaves && someoneLeft()) wake();
    }),
    onGitHubSignIn((again) => {
      // Someone's account was joined here once, and nobody wrote down whose.
      if (!again && sublingOwned() && accountOfOpenStore() === undefined) giveOpenStore(null);
      if (!again) awake = true;
      quietly(quiet ? settle() : afterSignIn(again, auto));
    }),
    subscribeCloud(accountChanged),
    watchSublingValues((keys) => {
      if (!keys || keys.some((key) => KEYS.includes(key))) look();
    }),
  ];
  return () => {
    stops.forEach((stop) => stop());
    tell({ here: false });
  };
}

const subscribe = (notify: () => void) => {
  watchers.add(notify);
  if (!quiet) wake();
  return () => void watchers.delete(notify);
};
export const sublingAccount = (): SublingAccount => (quiet ? QUIET : state);
export function useSublingAccount(): SublingAccount {
  return useSyncExternalStore(subscribe, sublingAccount, sublingAccount);
}
