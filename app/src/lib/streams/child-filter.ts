import { useCallback, useMemo, useSyncExternalStore } from "react";
import { childIsOpen } from "@/lib/child-open";
import { clearPickerCache } from "@/lib/picker-cache";
import { readActiveProfileIdentity, useActiveKid, useProfiles, type Profile } from "@/lib/profiles";
import { useSettings } from "@/lib/settings";
import type { Settings } from "@/lib/settings/types";
import { isFilterEmpty, type CustomStreamFilter } from "./custom-filters";

/**
 * Which saved source filter counts for which child, by profile. It is kept apart from the settings,
 * which a child often shares with a grown-up: theirs never becomes the child's, and no copy, import
 * or sync brings one back that was turned off.
 */
const KEY = "harbor.kids.source-filter.v1";
const CHANGED = "harbor:child-filter-changed";
type Kept = Record<string, string>;

const stored = () => localStorage.getItem(KEY);

/** Null before an update that knows this ran for the first time. */
function parse(raw: string | null): Kept | null {
  try {
    const kept: unknown = JSON.parse(raw ?? "null");
    return kept && typeof kept === "object" && !Array.isArray(kept) ? (kept as Kept) : null;
  } catch {
    return {};
  }
}

function save(kept: Kept): void {
  localStorage.setItem(KEY, JSON.stringify(kept));
  // Lists found under another filter are shown and cast from without asking which one it was.
  clearPickerCache();
  window.dispatchEvent(new Event(CHANGED));
}

function listen(heard: () => void): () => void {
  window.addEventListener(CHANGED, heard);
  window.addEventListener("storage", heard);
  return () => {
    window.removeEventListener(CHANGED, heard);
    window.removeEventListener("storage", heard);
  };
}

type Filters = Pick<Settings, "customStreamFilters" | "activeStreamFilterId">;

function chosen(raw: string | null, profileId: string, settings: Filters) {
  const kept = parse(raw);
  const id = kept ? kept[profileId] : settings.activeStreamFilterId;
  const found = id ? settings.customStreamFilters.find((one) => one.id === id) : undefined;
  return found && !isFilterEmpty(found) ? found : null;
}

/** The same outside a page: what counts for a search that starts now. */
export function childFilterNow(settings: Filters): CustomStreamFilter | null {
  if (!childIsOpen()) return null;
  return chosen(stored(), readActiveProfileIdentity()?.id ?? "", settings);
}

/** `child`: a child's profile is open. `filter`: what counts there, `set` chooses it. */
export function useChildFilter(): {
  child: boolean;
  filter: CustomStreamFilter | null;
  set: (filterId: string | null) => void;
} {
  const child = useActiveKid() !== null;
  const profileId = useProfiles().activeProfile?.id ?? "";
  const { settings } = useSettings();
  const raw = useSyncExternalStore(listen, stored);
  const { customStreamFilters, activeStreamFilterId } = settings;
  const filter = useMemo(
    () => (child ? chosen(raw, profileId, { customStreamFilters, activeStreamFilterId }) : null),
    [child, raw, profileId, activeStreamFilterId, customStreamFilters],
  );
  const set = useCallback(
    (filterId: string | null) => {
      const { [profileId]: _was, ...others } = parse(stored()) ?? {};
      save(filterId ? { ...others, [profileId]: filterId } : others);
    },
    [profileId],
  );
  return { child, filter, set };
}

/**
 * Runs whenever the profiles change. The first time, the children there are keep the filter they
 * had (`filterOf`). From then on a child has one only if it is chosen in that profile, and a profile
 * that is no child's any more forgets it.
 */
export function tidyChildFilters(
  profiles: readonly Profile[],
  filterOf: (profile: Profile) => string | null,
): void {
  if (profiles.length === 0) return;
  const children = profiles.filter((one) => one.kid && !one.isPrimary);
  const kept = parse(stored());
  if (!kept) {
    const had = children.map((one) => [one.id, filterOf(one)] as const);
    return save(Object.fromEntries(had.filter((one): one is [string, string] => !!one[1])));
  }
  // The profiles of Pier and of Nuvio are never in one list.
  const nuvio = (id: string) => id.startsWith("nuvio-");
  const stays = Object.entries(kept).filter(
    ([id]) => nuvio(id) !== nuvio(profiles[0].id) || children.some((one) => one.id === id),
  );
  if (stays.length < Object.keys(kept).length) save(Object.fromEntries(stays));
}
