import { isRosterHeld } from "@/lib/restored-roster";
import { readActiveSource, SHARED_KEY } from "./profile-store";
import type { Settings } from "./types";

type Interval = Settings["profilePromptInterval"];

/** The question comes before anyone is chosen, so the settings everybody shares decide. */
function sharedBlob(): Record<string, unknown> | null {
  if (readActiveSource().linked) return null;
  try {
    const held: unknown = JSON.parse(localStorage.getItem(SHARED_KEY) ?? "null");
    return held && typeof held === "object" && !Array.isArray(held)
      ? (held as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

/** When this device asks who's watching, also while a profile with settings of its own is open. */
export function askWhoInterval(settings: Settings): Interval {
  const blob = sharedBlob();
  if (!blob) return settings.profilePromptInterval ?? "launch";
  const held = blob.profilePromptInterval;
  if (held === "launch" || held === "15m" || held === "30m" || held === "never") return held;
  return blob.skipProfileScreen === true ? "never" : "launch";
}

type Launch = Pick<
  Settings,
  "profilePromptInterval" | "defaultProfileId" | "nuvioDefaultProfileId"
>;

/** What decides at launch goes to the shared settings as well as to the ones that are open. */
function setForLaunch(update: (patch: Partial<Settings>) => void, patch: Partial<Launch>): void {
  const blob = isRosterHeld() ? null : sharedBlob();
  if (blob) {
    try {
      const stamp = typeof blob._savedAt === "number" ? blob._savedAt + 1 : 0;
      localStorage.setItem(
        SHARED_KEY,
        JSON.stringify({ ...blob, ...patch, _savedAt: Math.max(Date.now(), stamp) }),
      );
    } catch {
      // Storage is full; the settings that are open still get it.
    }
  }
  update(patch);
}

export function setAskWhoInterval(
  update: (patch: Partial<Settings>) => void,
  profilePromptInterval: Interval,
): void {
  setForLaunch(update, { profilePromptInterval });
}

/** The profile this device starts as, also while one with settings of its own is open. */
export function startAs(settings: Settings, nuvio: boolean): string {
  const from = (sharedBlob() ?? settings) as Partial<Settings>;
  const id = nuvio ? (from.nuvioDefaultProfileId ?? from.defaultProfileId) : from.defaultProfileId;
  return String(id ?? "");
}

export function setStartAs(
  update: (patch: Partial<Settings>) => void,
  id: string,
  nuvio: boolean,
): void {
  setForLaunch(update, nuvio ? { nuvioDefaultProfileId: id } : { defaultProfileId: id });
}

/** On or off from another device. A device that asks every so often keeps doing that. */
export function followAskWho(
  settings: Settings,
  update: (patch: Partial<Settings>) => void,
  on: boolean,
): void {
  if ((askWhoInterval(settings) !== "never") === on) return;
  setAskWhoInterval(update, on ? "launch" : "never");
}
