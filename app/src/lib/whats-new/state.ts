import {
  visibleNavigation,
  type NavigationItem,
  type NavigationPolicy,
} from "@/chrome/navigation-policy";
import type { WhatsNewEntry } from "./entries";

/** Whether the button is in the menu, and whether it has its dot. */
export function whatsNewButton(
  update: string,
  { off, seen, kid, entries }: { off: boolean; seen: string; kid: boolean; entries: number },
): { shown: boolean; dot: boolean } {
  const shown = !off && !kid && entries > 0;
  return { shown, dot: shown && seen !== update };
}

/**
 * "open" can be tried here, "off" is switched off in Settings, and "gone" isn't shown: the feature
 * is not in this Pier, or this profile may not open it.
 */
export type EntryState = "open" | "off" | "gone";

/** Pages that are only there once they are switched on, and where that is. */
export const SWITCHES = {
  sports: { section: "basics", tab: undefined, anchor: "Sports" },
  subling: { section: "subtitles", tab: "subling", anchor: "Subling" },
} as const;

export function entryState(
  entry: Pick<WhatsNewEntry, "file" | "page" | "go">,
  {
    all,
    here,
    policy,
    hidden,
    settingOff,
    every = false,
  }: {
    /** Every page there is, and the ones this Pier has switched on. */
    all: readonly NavigationItem[];
    here: readonly NavigationItem[];
    policy: NavigationPolicy;
    /** Pages somebody took out of the menu. */
    hidden: readonly string[];
    /** A part of Settings this Pier doesn't have, as "section" or "section.tab". */
    settingOff: (id: string) => boolean;
    /** Also entries whose feature is missing, to look at the page. */
    every?: boolean;
  },
): EntryState {
  if (policy.kid || (!every && Object.keys(entry.file).length === 0)) return "gone";
  const go = entry.go;
  if (go?.to === "settings") {
    const place = go.tab ? `${go.section}.${go.tab}` : go.section;
    if (policy.locked || settingOff(place)) return "gone";
  }
  if (!entry.page) return "open";
  if (hidden.includes(entry.page)) return "gone";
  const page = all.filter((item) => item.id === entry.page);
  // The menu keeps Anime when anime is hidden everywhere, but opening it leads back Home.
  const noAnime = entry.page === "anime" && !!policy.hideContent.anime;
  if (noAnime || visibleNavigation(page, policy).length === 0) return "gone";
  if (here.some((item) => item.id === entry.page)) return "open";
  return entry.page in SWITCHES && !policy.locked ? "off" : "gone";
}
