import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import { keepProgress, readProgress, type SetupProgress } from "@/lib/first-run/progress";
import { setItemWithRecovery } from "@/lib/storage-recovery";

type Flags = {
  onboarded: boolean;
  nudges: Record<string, boolean>;
  /** The newest welcome this install has finished or skipped. */
  welcome?: number;
  /** The language in the settings was chosen, so setup no longer starts from the computer's. */
  languagePicked?: boolean;
  /** Setup was asked for again in Settings, so the menu is one somebody uses. */
  again?: boolean;
  /** Where somebody is in setup. There only while it was not finished or skipped. */
  setup?: SetupProgress;
};

type OnboardingValue = {
  onboarded: boolean;
  /** The current welcome has been seen here (finished or skipped). */
  welcomed: boolean;
  finishOnboarding: () => void;
  /** Close the current welcome for good; it also counts as onboarded. */
  finishWelcome: () => void;
  languagePicked: boolean;
  markLanguagePicked: () => void;
  again: boolean;
  setup: SetupProgress | null;
  saveSetup: (now: SetupProgress) => void;
  resetOnboarding: () => void;
  resetNudges: () => void;
  isDismissed: (key: string) => boolean;
  dismiss: (key: string) => void;
};

// Harbor's name, kept so existing installs keep their flags. It is a durable key (durable-store.ts).
const STORAGE_KEY = "harbor.onboarding";
/** Which welcome was seen. A higher number does not bring setup back for anyone who had one. */
export const WELCOME_VERSION = 2;
export const CONTENT_ADVISORY_NUDGE = "content-advisory";
const DEFAULT: Flags = { onboarded: false, nudges: { [CONTENT_ADVISORY_NUDGE]: false } };

export function parseOnboardingFlags(raw: string | null): Flags {
  if (!raw) return DEFAULT;
  try {
    const parsed = JSON.parse(raw) as Partial<Flags>;
    // Only fresh installs are invited; upgrades keep their existing advisory preference.
    return {
      ...DEFAULT,
      ...parsed,
      nudges: { [CONTENT_ADVISORY_NUDGE]: true, ...parsed.nudges },
      setup: readProgress(parsed.setup) ?? undefined,
    };
  } catch {
    return DEFAULT;
  }
}

/** Whether the welcome should open: only where no setup, old or new, was finished or skipped. */
export function needsWelcome(flags: Pick<Flags, "welcome" | "onboarded">): boolean {
  return !flags.onboarded && !flags.welcome;
}

/** Setup run again from Settings. Pier is already in the language someone wants. */
export const resetFlags = (): Flags => ({ ...DEFAULT, languagePicked: true, again: true });

/**
 * Which setup opens on a desktop window. Setup has the sign-ins, keys and add-ons in it, so on a
 * child's profile it waits for a grown-up. Pier classic keeps the original setup on the old flag;
 * everyone else gets the welcome, unless they went through any setup before: an update never brings
 * it back. Big Picture has its own setup.
 */
export function welcomeGate(state: {
  onboarded: boolean;
  welcomed: boolean;
  kid: boolean;
  classic: boolean;
  bigPicture: boolean;
  /** The setup somebody is in. It stays that one, whatever theme is chosen meanwhile. */
  running?: "classic" | "welcome" | null;
}): "none" | "classic" | "welcome" {
  if (state.bigPicture || state.kid) return "none";
  if (state.running ? state.running === "classic" : state.classic) return state.onboarded ? "none" : "classic";
  return state.welcomed ? "none" : "welcome";
}

const Ctx = createContext<OnboardingValue | null>(null);

export function OnboardingProvider({ children }: { children: ReactNode }) {
  const [flags, setFlags] = useState<Flags>(() =>
    parseOnboardingFlags(localStorage.getItem(STORAGE_KEY)),
  );

  useEffect(() => {
    // This provider wraps the whole app, so a bare setItem throwing here (a full store
    // throws on every write) takes the tree down during commit, before anything can
    // signal the boot splash to clear. Prune and keep going instead.
    setItemWithRecovery(STORAGE_KEY, JSON.stringify(flags));
  }, [flags]);

  const finishOnboarding = useCallback(() => setFlags((f) => ({ ...f, onboarded: true })), []);
  const finishWelcome = useCallback(
    () => setFlags((f) => ({ ...f, onboarded: true, welcome: WELCOME_VERSION, setup: undefined })),
    [],
  );
  const welcomed = !needsWelcome(flags);
  const resetOnboarding = useCallback(() => setFlags(resetFlags()), []);
  const languagePicked = !!flags.languagePicked;
  const markLanguagePicked = useCallback(
    () => setFlags((f) => (f.languagePicked ? f : { ...f, languagePicked: true })),
    [],
  );
  const again = !!flags.again;
  const setup = flags.setup ?? null;
  const saveSetup = useCallback(
    // Not for somebody who just finished: their setup would come back halfway the next time.
    (now: SetupProgress) =>
      setFlags((f) => (needsWelcome(f) ? { ...f, setup: keepProgress(now) } : f)),
    [],
  );
  const resetNudges = useCallback(
    () => setFlags((f) => ({ ...f, nudges: { ...DEFAULT.nudges } })),
    [],
  );
  const isDismissed = useCallback((key: string) => !!flags.nudges[key], [flags.nudges]);
  const dismiss = useCallback(
    (key: string) => setFlags((f) => ({ ...f, nudges: { ...f.nudges, [key]: true } })),
    [],
  );

  const value = useMemo(
    () => ({
      onboarded: flags.onboarded,
      welcomed,
      finishOnboarding,
      finishWelcome,
      languagePicked,
      markLanguagePicked,
      again,
      setup,
      saveSetup,
      resetOnboarding,
      resetNudges,
      isDismissed,
      dismiss,
    }),
    [
      flags.onboarded,
      welcomed,
      finishOnboarding,
      finishWelcome,
      languagePicked,
      markLanguagePicked,
      again,
      setup,
      saveSetup,
      resetOnboarding,
      resetNudges,
      isDismissed,
      dismiss,
    ],
  );

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useOnboarding() {
  const v = useContext(Ctx);
  if (!v) throw new Error("useOnboarding outside OnboardingProvider");
  return v;
}
