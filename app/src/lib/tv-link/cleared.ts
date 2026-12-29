import { activeScopedProfileId } from "@/lib/active-profile-id";
import { setItemWithRecovery } from "@/lib/storage-recovery";

// Signing out of an account empties some lists on this device, and a restored backup leaves out
// what it does not hold. Nobody took those things off, so the other devices must not hear that.

export const CLEARED_KEY = "harbor.tvlink.cleared.v1";
/** Continue Watching and the watchlist: what goes when an account leaves this device. */
const ACCOUNT_LISTS = ["watch|", "watchlist|"];
const NUVIO = "nuvio-";
const RESTORED = "restored";

function read(): Record<string, number> {
  try {
    const value: unknown = JSON.parse(localStorage.getItem(CLEARED_KEY) ?? "{}");
    return value && typeof value === "object" && !Array.isArray(value)
      ? Object.fromEntries(
          Object.entries(value).filter((entry): entry is [string, number] =>
            Number.isFinite(entry[1]),
          ),
        )
      : {};
  } catch {
    return {};
  }
}

function note(names: string[]): void {
  const all = read();
  // Later than anything noted before, also within one moment or after the clock was set back.
  const at = Math.max(Date.now(), ...Object.values(all).map((held) => held + 1));
  for (const name of names) all[name] = at;
  setItemWithRecovery(CLEARED_KEY, JSON.stringify(all));
}

/** An account left these profiles, or another one takes its place. */
export function noteAccountCleared(...profiles: string[]): void {
  note(profiles.flatMap((id) => ACCOUNT_LISTS.map((line) => `${id} ${line}`)));
}

export const noteNuvioCleared = (): void => noteAccountCleared(NUVIO);

/** Stores were written over by a backup. Goes around the write, so that no look falls in between. */
export const noteRestored = (): void => note([RESTORED]);
export const restoredAt = (): number => read()[RESTORED] ?? 0;

/** When what this line is kept in was last emptied for this device only; 0 when it never was. */
export function clearedAt(line: string): number {
  const all = read();
  const profile = activeScopedProfileId();
  const names = [`${profile} ${line}`];
  if (profile.startsWith(NUVIO)) names.push(`${NUVIO} ${line}`);
  return Math.max(...names.map((name) => all[name] ?? 0));
}
