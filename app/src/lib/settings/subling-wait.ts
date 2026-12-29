import { NO_SUBLING_YET } from "@/lib/subling/shown";
import type { Settings } from "./types";

/**
 * People added to a Pier that has Subling already share its settings, but nobody asked them yet.
 * Until they choose, it is off for them alone.
 */
const KEY = "harbor.subling.not-chosen.v1";

function waiting(): string[] {
  try {
    const held: unknown = JSON.parse(localStorage.getItem(KEY) ?? "[]");
    return Array.isArray(held) ? held.filter((id) => typeof id === "string") : [];
  } catch {
    return [];
  }
}

function keep(ids: string[]): void {
  try {
    if (ids.length > 0) localStorage.setItem(KEY, JSON.stringify(ids));
    else localStorage.removeItem(KEY);
  } catch {
    // Full: then this person gets what everyone here has.
  }
}

export const waitsForSubling = (profileId: string): boolean => waiting().includes(profileId);

export function sublingNotChosen(profileId: string): void {
  if (!waitsForSubling(profileId)) keep([...waiting(), profileId]);
}

export function sublingChosen(profileId: string): void {
  if (waitsForSubling(profileId)) keep(waiting().filter((id) => id !== profileId));
}

/** Nobody in this Pier chose Subling, so taking a yes back turns it off for nobody else. */
export function pierWithoutSubling(settings: Pick<Settings, "sublingAway">): boolean {
  if (settings.sublingAway !== "new") return false;
  try {
    const { activeId } = JSON.parse(localStorage.getItem("harbor.profiles.v1") ?? "{}");
    return !waitsForSubling(activeId || "default");
  } catch {
    return true;
  }
}

/** Settings shared by everybody (or first copied from them) as this person has them. */
export function forPerson(settings: Settings, profileId: string, shared: boolean): Settings {
  return shared && waitsForSubling(profileId) ? { ...settings, ...NO_SUBLING_YET } : settings;
}

/** The same settings as they are saved for everybody, where theirs being off says nothing. */
export function forEverybody(
  settings: Settings,
  profileId: string,
  linked: boolean,
  saved: Record<string, unknown> | null,
): Settings {
  if (!linked || !waitsForSubling(profileId)) return settings;
  if (settings.sublingAway !== "new") {
    sublingChosen(profileId);
    return settings;
  }
  if (!saved) return settings;
  return {
    ...settings,
    sublingInPlayer: saved.sublingInPlayer !== false,
    sublingAway: saved.sublingAway === "new" || saved.sublingAway === "off" ? saved.sublingAway : "",
  };
}
