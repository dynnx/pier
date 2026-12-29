import type { InstalledAddon } from "@/lib/addon-store";
import type { useT } from "@/lib/i18n";
import type { HomeRowCustomization } from "@/lib/home-customization";
import { BUILT_IN_HOME_ROW_TITLES } from "@/views/home/customizable-rows";

const OTHERS: Record<string, string> = {
  cw: "Continue Watching",
  "library-groups": "My Groups",
  collections: "Collections",
  streaming: "Streaming services",
  "letterboxd-letterboxd-watchlist": "Letterboxd Watchlist",
  "letterboxd-letterboxd-diary": "Recent Diary",
  "letterboxd-letterboxd-liked": "Liked Films",
  "letterboxd-letterboxd-liked-films": "Liked Films",
  "letterboxd-letterboxd-friends": "Friends' Activity",
  "letterboxd-letterboxd-recommended": "Recommended for You",
  "letterboxd-letterboxd-popular": "Popular This Week",
  "letterboxd-letterboxd-top250": "Top 250 Narrative Features",
};

/** The name of a row as Home shows it, or null for one of an add-on that is not here. */
export function rowTitle(
  key: string,
  rows: HomeRowCustomization,
  addons: readonly InstalledAddon[],
  t: ReturnType<typeof useT>,
): string | null {
  if (Object.hasOwn(rows.renamed ?? {}, key)) return rows.renamed[key];
  const own = BUILT_IN_HOME_ROW_TITLES[key] ?? OTHERS[key];
  if (own) return t(own);
  if (key.startsWith("arabic-")) return t(`arabic.row.${key.slice(7)}`);
  for (const addon of addons)
    for (const list of addon.manifest?.catalogs ?? [])
      if (`${addon.manifest!.id}-${list.type}-${list.id}` === key) return list.name || list.id;
  return null;
}
