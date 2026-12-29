import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import { stremioSourceProfileId, useProfiles, type Profile } from "./profiles";
import { getUser, login as apiLogin, invalidateLibraryCache, type User } from "./stremio";
import { clearWatchedFlags } from "./watched-flag";
import { clearMovieWatched } from "./movie-watched";
import { clearManualWatched } from "./manual-watched";
import { holdRunningWrites } from "./stremio-running-writes";
import { clearStremioFreshWatched } from "./stremio-watched-sync";
import { resetReconciledStremioWatched } from "./stremio-watched-pull";
import { clearAllLocalCw } from "./local-cw";
import { clearAllResumeForProfile } from "./resume";
import { clearCwCache } from "./continue-watching";
import { t } from "./i18n";
import { confirmOtherStremio } from "./leave-stremio";
import { clearWatchlistCache, keepOnlyHere } from "./watchlist";
import {
  rosterProfileIds,
  stremioAccountId,
  STREMIO_SYNCED_EVENT,
  stremioSessionKey,
  writeStremioSession,
  type StremioSynced,
} from "./stremio-session";

type Session = { authKey: string; user: User };
type AuthValue = {
  user: User | null;
  authKey: string | null;
  signIn: (email: string, password: string, remember?: boolean) => Promise<void>;
  signInWithKey: (authKey: string) => Promise<void>;
  signOut: () => void;
};

function readProfileSession(id: string): Session | null {
  try {
    const raw = localStorage.getItem(stremioSessionKey(id));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Session;
    if (!parsed?.authKey || !parsed?.user) return null;
    return parsed;
  } catch {
    return null;
  }
}

function writeProfileSession(id: string, session: Session | null): void {
  // While this device still knows whose account it is.
  if (!session) holdRunningWrites();
  try {
    writeStremioSession(id, session ? JSON.stringify(session) : null);
  } catch {
    return;
  }
}

import { isNuvioProviderActive } from "./active-profile-id";
import { noteAccountCleared } from "./tv-link/cleared";

export function readActiveStremioAuthKey(): string | null {
  if (isNuvioProviderActive()) return null;
  try {
    const raw = localStorage.getItem("harbor.profiles.v1");
    if (!raw) return null;
    const state = JSON.parse(raw) as { profiles?: Profile[]; activeId?: string | null };
    const profiles = Array.isArray(state.profiles) ? state.profiles : [];
    const active = profiles.find((p) => p.id === state.activeId) ?? null;
    const sourceId = stremioSourceProfileId(active, profiles);
    if (!sourceId) return null;
    return readProfileSession(sourceId)?.authKey ?? null;
  } catch {
    return null;
  }
}

/** Whether a profile on this device is still signed in with this key. */
export function isStremioKeySignedIn(authKey: string): boolean {
  return rosterProfileIds().some((id) => readProfileSession(id)?.authKey === authKey);
}

export { stremioAccountId } from "./stremio-session";

export function readPrimaryStremioSession(): Session | null {
  try {
    const raw = localStorage.getItem("harbor.profiles.v1");
    if (raw) {
      const state = JSON.parse(raw) as { profiles?: Profile[]; activeId?: string | null };
      const profiles = Array.isArray(state.profiles) ? state.profiles : [];
      const active =
        profiles.find((p) => p.id === state.activeId) ??
        profiles.find((p) => p.isPrimary) ??
        profiles[0] ??
        null;
      const sourceId = stremioSourceProfileId(active, profiles);
      if (sourceId) {
        const sess = readProfileSession(sourceId);
        if (sess) return sess;
      }
      for (const p of profiles) {
        const sess = readProfileSession(p.id);
        if (sess) return sess;
      }
    }
    return readProfileSession("default");
  } catch {
    return null;
  }
}

export function resolveEffectiveStremioAuthKey(authKey?: string | null): string | null {
  if (authKey) return authKey;
  return readPrimaryStremioSession()?.authKey ?? null;
}

/** Everybody else on this device. */
function othersHere(profileId: string): Profile[] {
  try {
    const state = JSON.parse(localStorage.getItem("harbor.profiles.v1") ?? "{}");
    const profiles: Profile[] = Array.isArray(state?.profiles) ? state.profiles : [];
    return profiles.filter((one) => one?.id && one.id !== profileId);
  } catch {
    return [];
  }
}

/**
 * Empties what this profile has of the account that leaves it. What the others here have stays, also
 * of the one whose sign-in it used. `authKey`: the sign-in that leaves. Titles its account never had
 * stay.
 */
export function purgeStremioAccountData(profileId?: string, authKey?: string | null): void {
  const pid = profileId || "default";
  // What was chosen just before still goes to the account it was chosen for.
  holdRunningWrites();
  const others = othersHere(pid);
  // Also who uses this one's sign-in: they see its lists, so those get shorter for them too.
  const borrowers = others.filter((one) => one.shareStremioWith === pid).map((one) => one.id);
  noteAccountCleared(pid, ...borrowers);
  clearWatchedFlags(pid);
  clearMovieWatched(pid);
  clearManualWatched(pid);
  clearStremioFreshWatched(pid);
  resetReconciledStremioWatched();
  clearAllLocalCw(pid);
  if (others.length === 0) {
    clearWatchedFlags();
    clearMovieWatched();
    clearManualWatched();
    clearStremioFreshWatched();
    clearAllLocalCw();
  }
  clearAllResumeForProfile(pid, others.length > 0);
  clearCwCache();
  invalidateLibraryCache();
  clearWatchlistCache(pid);
  keepOnlyHere(pid, authKey ? stremioAccountId(authKey) : null);

  try {
    const keys = [
      `harbor.watchedFlag.v1.${pid}`,
      `harbor.moviewatched.v1.${pid}`,
      `harbor.manualwatched.v1.${pid}`,
      `harbor.manualunwatched.v1.${pid}`,
      `harbor.manualwatched.meta.v1.${pid}`,
      `harbor.manualwatched.dismissed.v1.${pid}`,
      `harbor.manualunwatched.at.v1.${pid}`,
      `harbor.manualwatched.fromremote.v1.${pid}`,
      `harbor.stremio.freshwatched.v1.${pid}`,
      `harbor.localcw.v1.${pid}`,
      `harbor.localcw.private.v1.${pid}`,
      `harbor.resume.private.v1.${pid}`,
      `harbor.cw.dismissed.${pid}`,
      `harbor.cw.dismissed.private.v1.${pid}`,
      `harbor.watchevents.v1.${pid}`,
      `harbor.playback-history.v1.${pid}`,
      `harbor.watchlist.aggregate.v1.${pid}`,
      `harbor.watchlistSeriesFinished.v1.${pid}`,
      `harbor.newEpisodes.dismissed.${pid}`,
    ];
    // From before there were profiles: the main one's.
    if (!others.some((one) => one.isPrimary))
      keys.push(
        "harbor.watchedFlag.v1",
        "harbor.moviewatched.v1",
        "harbor.manualwatched.v1",
        "harbor.manualunwatched.v1",
        "harbor.manualwatched.meta.v1",
        "harbor.manualwatched.dismissed.v1",
        "harbor.manualunwatched.at.v1",
        "harbor.manualwatched.fromremote.v1",
        "harbor.stremio.freshwatched.v1",
        "harbor.localcw.v1",
        "harbor.watchlist.aggregate.v1",
        "harbor.watchlistSeriesFinished.v1",
      );
    for (const k of keys) localStorage.removeItem(k);
  } catch {}

  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent("harbor:watched-changed"));
    window.dispatchEvent(new CustomEvent("harbor:continue-watching-updated"));
    window.dispatchEvent(new CustomEvent("harbor:library-changed"));
    window.dispatchEvent(new CustomEvent("harbor:watchlist-changed"));
  }
}

export function clearPrimaryStremioSession(): void {
  try {
    const raw = localStorage.getItem("harbor.profiles.v1");
    if (raw) {
      const state = JSON.parse(raw) as { profiles?: Profile[]; activeId?: string | null };
      const profiles = Array.isArray(state.profiles) ? state.profiles : [];
      for (const p of profiles) {
        const authKey = readProfileSession(p.id)?.authKey;
        writeProfileSession(p.id, null);
        purgeStremioAccountData(p.id, authKey);
      }
    }
    const authKey = readProfileSession("default")?.authKey;
    writeProfileSession("default", null);
    purgeStremioAccountData("default", authKey);
  } catch {}
}

/** A made-up id says nothing about whose account it was. */
function isOtherAccount(before: Session | null, fresh: Session): boolean {
  const id = before?.user?._id;
  return !!id && !id.startsWith("stremio:") && id !== fresh.user._id;
}

const Ctx = createContext<AuthValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const { profiles, activeProfile, updateProfile } = useProfiles();
  const sourceId = stremioSourceProfileId(activeProfile, profiles);

  const [session, setSession] = useState<Session | null>(() =>
    sourceId ? readProfileSession(sourceId) : null,
  );
  const [provider, setProvider] = useState<string>(() =>
    typeof localStorage !== "undefined"
      ? localStorage.getItem("harbor.account-provider") || "stremio"
      : "stremio",
  );

  useEffect(() => {
    const handler = () => {
      setProvider(
        typeof localStorage !== "undefined"
          ? localStorage.getItem("harbor.account-provider") || "stremio"
          : "stremio",
      );
    };
    window.addEventListener("harbor:account-provider-changed", handler);
    window.addEventListener("storage", handler);
    return () => {
      window.removeEventListener("harbor:account-provider-changed", handler);
      window.removeEventListener("storage", handler);
    };
  }, []);

  const isNuvio = isNuvioProviderActive() || provider === "nuvio";

  useEffect(() => {
    setSession(sourceId ? readProfileSession(sourceId) : null);
  }, [sourceId]);

  // commitSession/signOut can change the Stremio account without a profile
  // event. The owner key reads the session for this exact source profile, so the
  // stored write must land before subscribers recompute it.
  useEffect(() => {
    window.dispatchEvent(new CustomEvent("harbor:stremio-account-changed"));
  }, [session, sourceId]);

  const commitSession = useCallback(
    (fresh: Session) => {
      const prevSession = activeProfile ? readProfileSession(activeProfile.id) : null;
      if (isOtherAccount(prevSession, fresh)) {
        purgeStremioAccountData(activeProfile?.id ?? "default", prevSession?.authKey);
      }
      if (!activeProfile) {
        setSession(fresh);
        return;
      }
      if (activeProfile.shareStremioWith) {
        updateProfile(activeProfile.id, { shareStremioWith: null });
      }
      writeProfileSession(activeProfile.id, fresh);
      setSession(fresh);
    },
    [activeProfile, updateProfile],
  );

  /** For a sign-in somebody makes here: another account is asked about first. */
  const commitAsked = useCallback(
    async (fresh: Session) => {
      const held = activeProfile ? readProfileSession(activeProfile.id) : null;
      if (isOtherAccount(held, fresh) && !(await confirmOtherStremio()))
        throw new Error(t("You are still signed in with the account from before."));
      commitSession(fresh);
    },
    [activeProfile, commitSession],
  );

  const signIn = useCallback(
    async (email: string, password: string) => {
      await commitAsked(await apiLogin(email, password));
    },
    [commitAsked],
  );

  const signInWithKey = useCallback(
    async (authKey: string) => {
      const key = authKey.trim();
      if (!key) throw new Error("No sign-in key received. Try again.");
      const fetched = await getUser(key).catch(() => null);
      // It may be the same account again, and another one would clear this profile's lists.
      if (!fetched?._id && activeProfile && readProfileSession(activeProfile.id))
        throw new Error(t("Could not reach Stremio right now. Try again in a moment."));
      const user: User = fetched?._id ? fetched : { _id: `stremio:${key.slice(0, 10)}`, email: "" };
      await commitAsked({ authKey: key, user });
    },
    [activeProfile, commitAsked],
  );

  // A sign-in another device passed on through GitHub, for the profile it was meant for.
  useEffect(() => {
    const take = (event: Event) => {
      const synced = (event as CustomEvent<StremioSynced>).detail;
      if (isNuvio || !activeProfile || activeProfile.shareStremioWith) return;
      if (synced.profile !== activeProfile.id || session?.authKey === synced.authKey) return;
      // Without the account's own id a sign-in would look like another account's and clear this one's history.
      void getUser(synced.authKey)
        .then((user) => {
          if (user?._id) commitSession({ authKey: synced.authKey, user });
        })
        .catch(() => undefined);
    };
    window.addEventListener(STREMIO_SYNCED_EVENT, take);
    return () => window.removeEventListener(STREMIO_SYNCED_EVENT, take);
  }, [isNuvio, activeProfile, session, commitSession]);

  const signOut = useCallback(() => {
    if (isNuvioProviderActive()) {
      clearPrimaryStremioSession();
      setSession(null);
      return;
    }
    const pid = activeProfile?.id ?? "default";
    const own = readProfileSession(pid)?.authKey;
    if (!activeProfile) {
      purgeStremioAccountData("default", session?.authKey);
      setSession(null);
      return;
    }
    if (activeProfile.shareStremioWith) {
      updateProfile(activeProfile.id, { shareStremioWith: null });
    } else {
      writeProfileSession(activeProfile.id, null);
    }
    purgeStremioAccountData(pid, own);
    setSession(null);
  }, [activeProfile, session, updateProfile]);

  const value = useMemo<AuthValue>(
    () => ({
      user: isNuvio ? null : (session?.user ?? null),
      authKey: isNuvio ? null : (session?.authKey ?? null),
      signIn,
      signInWithKey,
      signOut,
    }),
    [isNuvio, session, signIn, signInWithKey, signOut],
  );

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useAuth() {
  const v = useContext(Ctx);
  if (!v) throw new Error("useAuth outside AuthProvider");
  return v;
}
