import {
  getSecret,
  secretsInNativeStore,
  secretsSettled,
  setSecret,
  STREMIO_SESSION_SECRET_PREFIX,
  subscribeSecretsSettled,
} from "./secret-store";

// localStorage stays the working copy, since many modules read harbor.auth.<profile> synchronously.
const SESSION_KEY_PREFIX = "harbor.auth.";
// Set by the legacy single-session migration in profiles.tsx; a marker, never a session.
const MIGRATED_MARKER_KEY = "harbor.auth.migrated.v1";

/** Asks AuthProvider, which keeps the Stremio sign-in in React state, to take one from another device. */
export const STREMIO_SYNCED_EVENT = "harbor:stremio-session-synced";
export type StremioSynced = { profile: string; authKey: string; email: string | null };

export function stremioSessionKey(profileId: string): string {
  return SESSION_KEY_PREFIX + profileId;
}

function mirrorKey(profileId: string): string {
  return `${STREMIO_SESSION_SECRET_PREFIX}.${profileId}`;
}

export function rosterProfileIds(): string[] {
  try {
    const raw = localStorage.getItem("harbor.profiles.v1");
    const state = raw ? (JSON.parse(raw) as { profiles?: Array<{ id?: unknown }> }) : null;
    const profiles = Array.isArray(state?.profiles) ? state.profiles : [];
    return profiles
      .map((p) => p?.id)
      .filter((id): id is string => typeof id === "string" && id.length > 0);
  } catch {
    return [];
  }
}

/** The account a profile is signed in to: its key and its user id. */
export function stremioAccountOf(profileId: string): { authKey: string; id?: string } | null {
  try {
    const session = JSON.parse(localStorage.getItem(stremioSessionKey(profileId)) ?? "null");
    if (!session?.authKey || !session.user) return null;
    return { authKey: session.authKey, id: session.user._id };
  } catch {
    return null;
  }
}

function signedInWith(authKey: string) {
  return rosterProfileIds()
    .map(stremioAccountOf)
    .find((account) => account?.authKey === authKey);
}

/** Keys that were signed out a moment ago, for the writes still on their way. Never stored. */
const signedOut = new Map<string, string>();
const SIGNED_OUT_MS = 5 * 60_000;
const onSignedOut = new Set<(authKey: string) => void>();

/** Called when no profile here is signed in with a key any more. */
export function subscribeStremioSignedOut(listener: (authKey: string) => void): void {
  onSignedOut.add(listener);
}

/** Signed out just now, and not signed in again since: nothing may store this key. */
export function stremioKeySignedOut(authKey: string): boolean {
  return signedOut.has(authKey) && !signedInWith(authKey);
}

function noteSignedOut(authKey: string, id: string): void {
  signedOut.set(authKey, id);
  const timer: unknown = setTimeout(() => signedOut.delete(authKey), SIGNED_OUT_MS);
  // Only Node has this: a test doesn't have to wait for it.
  (timer as { unref?: () => void }).unref?.();
  for (const tell of onSignedOut) tell(authKey);
}

/** Names the account behind a key without the key: its user id, or a fingerprint of the key. */
export function stremioAccountId(authKey: string): string {
  return signedInWith(authKey)?.id ?? signedOut.get(authKey) ?? keyFingerprint(authKey);
}

export function keyFingerprint(authKey: string): string {
  let hash = 0xcbf29ce484222325n;
  for (const c of authKey) {
    hash = BigInt.asUintN(64, (hash ^ BigInt(c.codePointAt(0)!)) * 0x100000001b3n);
  }
  return `key-${hash.toString(16)}`;
}

/** Writes or removes a profile's Stremio session and its secrets.json mirror; throws like localStorage.setItem. */
export function writeStremioSession(profileId: string, raw: string | null): void {
  const key = stremioSessionKey(profileId);
  const before = stremioAccountOf(profileId);
  const account = before && (before.id ?? stremioAccountId(before.authKey));
  if (raw == null) localStorage.removeItem(key);
  else localStorage.setItem(key, raw);
  if (before && account && !signedInWith(before.authKey)) noteSignedOut(before.authKey, account);
  if (key === MIGRATED_MARKER_KEY) return;
  // Waits for loadSecrets; off Tauri the secret store is localStorage itself, so no mirror is kept there.
  subscribeSecretsSettled(() => {
    if (secretsInNativeStore()) setSecret(mirrorKey(profileId), raw);
  });
}

/** Boot step after loadSecrets and loadDurableStore: restores wiped sessions of roster profiles and mirrors unmirrored ones. */
export function restoreStremioSessions(): void {
  if (!secretsSettled() || !secretsInNativeStore()) return;
  for (const id of rosterProfileIds()) {
    const key = stremioSessionKey(id);
    if (key === MIGRATED_MARKER_KEY) continue;
    try {
      const local = localStorage.getItem(key);
      const mirrored = getSecret(mirrorKey(id));
      if (local == null) {
        if (mirrored != null) localStorage.setItem(key, mirrored);
      } else if (local !== mirrored) {
        setSecret(mirrorKey(id), local);
      }
    } catch (error) {
      console.warn("[stremio-session] could not restore a profile session", error);
    }
  }
}
