import {
  PROFILES_KEY,
  SHARED_KEY,
  profileKey,
  readActiveSource,
  settingsHere,
} from "@/lib/settings/profile-store";
import type { LetterboxdSettings } from "@/lib/settings/types";
import type { LetterboxdSession } from "./types";

/**
 * The sign-in goes with the settings it was made in: profiles on the shared settings have this
 * one together, a profile with its own settings has its own, under the same name plus its id.
 */
export const STORAGE_KEY = "harbor.letterboxd.session.v1";
/** The profiles with their own settings that were already offered the sign-in kept for everyone. */
const OFFERED_KEY = "harbor.letterboxd.offered.v1";
/** Which sign-in that is (never its token), once it turned out to belong to profiles with their own settings. */
const NOT_SHARED_KEY = "harbor.letterboxd.not-shared.v1";

type Chosen = Pick<LetterboxdSettings, "mode" | "username">;
type Source = { profileId: string; linked: boolean };

const subscribers = new Set<() => void>();
let cached: LetterboxdSession | null = null;
let loaded = false;
let source: Source | null = null;

const here = (): Source => (source ??= readActiveSource());
const keyFor = (at: Source): string => (at.linked ? STORAGE_KEY : `${STORAGE_KEY}.${at.profileId}`);

const signedInAs = (chosen: Chosen | null | undefined, session: LetterboxdSession): boolean =>
  chosen?.mode === "full" &&
  typeof chosen.username === "string" &&
  chosen.username.trim().toLowerCase() === session.username.trim().toLowerCase();

const chosenIn = (blobKey: string): Chosen | null =>
  (settingsHere(blobKey)?.letterboxd as Chosen | undefined) ?? null;

/** The profiles here with their own settings. */
function onTheirOwn(): string[] {
  const held = JSON.parse(localStorage.getItem(PROFILES_KEY) ?? "{}") as {
    profiles?: Array<{ id: string; settingsLinked?: boolean }>;
  } | null;
  const own = (held?.profiles ?? []).filter((p) => p.settingsLinked === false).map((p) => p.id);
  const at = here();
  if (!at.linked && !own.includes(at.profileId)) own.push(at.profileId);
  return own.filter((id) => settingsHere(profileKey(id)));
}

/**
 * There used to be one sign-in for every profile. A profile with its own settings gets a copy of it
 * once, and only when those settings name that account in Full mode. All of them at the same time,
 * so that nobody loses it when another one signs out first.
 */
function takeOver(): void {
  const listed: unknown = JSON.parse(localStorage.getItem(OFFERED_KEY) ?? "[]");
  const offered = Array.isArray(listed) ? listed : [];
  const waiting = onTheirOwn().filter((id) => !offered.includes(id));
  if (waiting.length === 0) return;
  const old = readAt(STORAGE_KEY);
  for (const id of waiting) {
    const own = keyFor({ profileId: id, linked: false });
    if (!old || localStorage.getItem(own) !== null || !signedInAs(chosenIn(profileKey(id)), old))
      continue;
    localStorage.setItem(own, JSON.stringify(old));
    // The shared settings can't switch to it later.
    if (!signedInAs(chosenIn(SHARED_KEY), old)) localStorage.setItem(NOT_SHARED_KEY, nameOf(old));
  }
  localStorage.setItem(OFFERED_KEY, JSON.stringify([...offered, ...waiting]));
}

function read(): LetterboxdSession | null {
  const at = here();
  try {
    takeOver();
  } catch {
    // Storage is full or damaged: the sign-in stays where it is.
  }
  return at.linked ? readShared() : readAt(keyFor(at));
}

const nameOf = (session: LetterboxdSession): string => `${session.userId}:${session.loginAt}`;

function readShared(): LetterboxdSession | null {
  const session = readAt(STORAGE_KEY);
  return session && nameOf(session) === localStorage.getItem(NOT_SHARED_KEY) ? null : session;
}

function readAt(key: string): LetterboxdSession | null {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as LetterboxdSession;
    if (
      typeof parsed?.userToken === "string" &&
      typeof parsed?.userId === "string" &&
      typeof parsed?.username === "string" &&
      typeof parsed?.loginAt === "number"
    ) {
      return parsed;
    }
    return null;
  } catch {
    return null;
  }
}

/** The old one for everyone goes along when it is the same and the shared settings don't use it. */
function signOut(key: string): void {
  let offered = false;
  try {
    takeOver();
    offered = true;
  } catch {
    // Storage is full: the old one stays for the profiles that still wait for it.
  }
  const own = readAt(key);
  const old = readAt(STORAGE_KEY);
  localStorage.removeItem(key);
  if (offered && own && old?.userToken === own.userToken && !signedInAs(chosenIn(SHARED_KEY), old))
    localStorage.removeItem(STORAGE_KEY);
  if (localStorage.getItem(STORAGE_KEY) === null) localStorage.removeItem(NOT_SHARED_KEY);
}

function write(session: LetterboxdSession | null): void {
  try {
    if (session) localStorage.setItem(keyFor(here()), JSON.stringify(session));
    else signOut(keyFor(here()));
  } catch {
    return;
  }
}

function ensureLoaded(): void {
  if (loaded) return;
  loaded = true;
  cached = read();
}

export function getLetterboxdSession(): LetterboxdSession | null {
  ensureLoaded();
  return cached;
}

export function setLetterboxdSession(session: LetterboxdSession | null): void {
  ensureLoaded();
  cached = session;
  write(session);
  for (const fn of subscribers) fn();
}

/** Which sign-in is open now, to see after a wait whether it is still the same one. */
export const letterboxdScope = (): string => keyFor(here());

/** Called by the settings themselves, so that a sign-in is never used with another one's settings. */
export function openLetterboxdSource(profileId: string, linked: boolean): void {
  const same = keyFor(here()) === keyFor({ profileId, linked });
  source = { profileId, linked };
  if (same) return;
  loaded = false;
  cached = null;
  for (const fn of subscribers) fn();
}

/** A profile that leaves the shared settings for the first time takes a copy of them, sign-in included. */
export function copySharedLetterboxdTo(profileId: string): void {
  try {
    const shared = readShared();
    const own = keyFor({ profileId, linked: false });
    if (!shared || localStorage.getItem(own) !== null) return;
    if (signedInAs(chosenIn(SHARED_KEY), shared)) localStorage.setItem(own, JSON.stringify(shared));
  } catch {
    return;
  }
}

/** The sign-in these settings may use: only in Full mode, and never somebody else's old one. */
export function sessionForSettings(
  chosen: Chosen,
  session: LetterboxdSession | null,
): LetterboxdSession | null {
  if (!session || chosen.mode !== "full") return null;
  return !here().linked || signedInAs(chosen, session) ? session : null;
}

export function subscribeLetterboxdSession(fn: () => void): () => void {
  subscribers.add(fn);
  return () => {
    subscribers.delete(fn);
  };
}
