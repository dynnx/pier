import { torrentsOn } from "@/lib/first-run/sources";
import type { Settings } from "@/lib/settings/types";
import { torrentsOff } from "@/lib/torrent/direct-gate";

/** "Where titles play from", for the settings page of every version. */
export type PlaysFrom = Settings["animeSourceOrder"][number];
export const PLAYS_FROM: readonly PlaysFrom[] = ["local", "torrents", "online"];

export const PLAYS_FROM_NAME: Record<PlaysFrom, string> = {
  local: "Local library",
  torrents: "Torrent streaming",
  online: "Online streaming",
};
export const PLAYS_FROM_NEEDS: Record<PlaysFrom, string> = {
  local: "Your own files and downloads. Plays without internet.",
  torrents: "Needs a provider with torrents. A debrid service makes them start at once.",
  online: "Needs a provider that streams straight from a server.",
};

/** The saved order with every kind in it once, whatever an older version kept. */
export function playsFromOrder(s: Settings): { order: PlaysFrom[]; off: PlaysFrom[] } {
  const saved = Array.isArray(s.animeSourceOrder) ? s.animeSourceOrder : [];
  const order = [...new Set([...saved, ...PLAYS_FROM])].filter((k) => PLAYS_FROM.includes(k));
  const off = Array.isArray(s.animeSourcesOff) ? s.animeSourcesOff : [];
  return { order, off: order.filter((k) => off.includes(k)) };
}

/** Null when it is the last one on: that one stays. */
export function switchPlaysFrom(
  s: Settings,
  kind: PlaysFrom,
  on: boolean,
): Partial<Settings> | null {
  const { order, off } = playsFromOrder(s);
  if (on === !off.includes(kind)) return {};
  if (!on && order.length - off.length === 1) return null;
  return {
    animeSourcesOff: on ? off.filter((k) => k !== kind) : [...off, kind],
    ...(!on && s.animeSourceStart === kind && { animeSourceStart: "all" as const }),
    // Setup's "no torrents" stops them in the whole app: on again here is on again there.
    ...(on && kind === "torrents" && torrentsOff(s) && torrentsOn),
  };
}

export function movePlaysFrom(s: Settings, kind: PlaysFrom, by: -1 | 1): Partial<Settings> {
  const { order } = playsFromOrder(s);
  const from = order.indexOf(kind);
  const to = from + by;
  if (from < 0 || to < 0 || to >= order.length) return {};
  [order[from], order[to]] = [order[to], order[from]];
  return { animeSourceOrder: order };
}
