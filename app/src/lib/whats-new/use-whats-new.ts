import { useSidebarNavigation } from "@/chrome/context-page-navigation";
import { NAV_ITEMS } from "@/chrome/nav-items";
import { useActiveKid } from "@/lib/profiles";
import { useSettings } from "@/lib/settings";
import { settingOffInBrowser } from "@/lib/web/unavailable";
import { ENTRIES, type WhatsNewEntry } from "./entries";
import { entryState, whatsNewButton, type EntryState } from "./state";
import { useSeen, WHATS_NEW } from "./seen";

/** Every entry, also of features that aren't here yet: only to look at the page. */
const every = (): boolean => import.meta.env.DEV && !!localStorage.getItem("pier.whats-new.all");

/** The button in the menu. */
export function useWhatsNew(): { shown: boolean; dot: boolean } {
  const { off, seen } = useSeen();
  const kid = useActiveKid();
  const entries = every()
    ? ENTRIES.length
    : ENTRIES.filter((entry) => Object.keys(entry.file).length > 0).length;
  return whatsNewButton(WHATS_NEW, {
    off,
    seen,
    kid: !!kid,
    entries,
  });
}

/** What the page shows to this profile, in order. */
export function useWhatsNewEntries(): {
  entry: WhatsNewEntry;
  state: Exclude<EntryState, "gone">;
}[] {
  const { settings } = useSettings();
  const { items, policy } = useSidebarNavigation();
  return ENTRIES.flatMap((entry) => {
    const state = entryState(entry, {
      all: NAV_ITEMS,
      here: items,
      policy,
      hidden: settings.navCustomization.hidden,
      settingOff: settingOffInBrowser,
      every: every(),
    });
    return state === "gone" ? [] : [{ entry, state }];
  });
}
