import type { Addon } from "@/lib/addons";
import {
  inWholeOrder,
  loadWholeOrder,
  partPlace,
  stremioPlace,
  type Place,
} from "@/lib/addons-store/whole-order";
import type { InstalledAddon } from "@/lib/addon-store";
import { groupOf, type InstalledGroup } from "@/lib/addons-store/installed-groups";
import { applyOrderToItems, loadDisplayOrder } from "@/lib/addons-store/reorder";
import { FREE_LIBRARIES } from "@/lib/ebook/free-libraries";
import { listEBookSources } from "@/lib/ebook/sources";
import { useT } from "@/lib/i18n";
import { usePluginData } from "@/views/plugins/studio/shared";
import { useInstalledRows, type AddonRow } from "../studio/installed";
import { familyLabel, hostOf } from "../studio/words";
import type { OrganizeEntry } from "./section-card";

/** One installed add-on on the page. `item`: the Stremio add-on behind it. */
export type Entry = OrganizeEntry & {
  place: Place;
  group: InstalledGroup;
  item?: Addon | InstalledAddon;
  /** What is asked together, in one order, whatever group it stands in. */
  lane: Lane;
};
type Lane = "streams" | "manga" | "books" | "sites";
/** Add-ons that play here and belong to an account that is managed elsewhere. */
export type Elsewhere = { addons: Addon[]; nuvio: boolean };

const NOTHING = {
  onOpenAddon: () => {},
  onManageAddon: () => {},
  onRemoveAddon: async () => false,
  onOpenPlugin: () => {},
  onPluginSettings: () => {},
  onSiteSettings: () => {},
  onUpdateSite: async () => {},
};
/** The kinds as they are asked while nobody gave them an order. */
const KINDS = ["stream", "source", "manga", "free", "ebook", "site"];
const LANES: Record<string, Lane> = {
  stream: "streams",
  source: "manga",
  manga: "manga",
  free: "books",
  ebook: "books",
  site: "sites",
};
const kindOf = (row: AddonRow): string => row.key.slice(0, row.key.indexOf("|"));

/** Everything installed, in the order it is asked in now. */
export function useEverything(
  cloud: Addon[],
  device: InstalledAddon[],
  elsewhere: Elsewhere[],
): Entry[] {
  const t = useT();
  const { plugins } = usePluginData();
  const cloudToo = new Set<unknown>(cloud);
  const theirs = new Map<unknown, string>(
    elsewhere.flatMap(({ addons, nuvio }) => {
      const where = nuvio ? t("Managed in Nuvio") : t("From the main profile's Stremio account");
      return addons.map((addon) => [addon, where] as const);
    }),
  );
  const items = applyOrderToItems(
    [...cloud, ...elsewhere.flatMap((one) => one.addons), ...device],
    loadDisplayOrder(),
  );
  const rows = useInstalledRows(
    items.map((one) => ({
      manifest: one.manifest ?? null,
      transportUrl: one.transportUrl,
      source: cloudToo.has(one) ? "stremio-user" : "harbor-local",
      installed: true,
    })),
    plugins,
    NOTHING,
  );

  const copies = new Map<string, number>();
  const entries = rows.slice(0, items.length).map((row, i): Entry => {
    const item = items[i]!;
    const copy = copies.get(item.transportUrl) ?? 0;
    copies.set(item.transportUrl, copy + 1);
    const place = stremioPlace(item.transportUrl, copy);
    return {
      key: place.key,
      name: row.name,
      host: theirs.get(item) ?? hostOf(item.transportUrl),
      fixed: theirs.has(item),
      addonId: item.manifest?.id ?? item.transportUrl,
      logo: row.icon ?? null,
      place,
      group: groupOf(row.covers),
      item,
      lane: "streams",
    };
  });
  const parts = rows.slice(items.length);
  const free = listEBookSources()
    .flatMap(({ kind }) => FREE_LIBRARIES.filter((library) => library.kind === kind))
    .sort((a, b) => Number(b.kind === "gutendex") - Number(a.kind === "gutendex"));
  for (const kind of KINDS) {
    if (kind === "free")
      for (const library of free) {
        const place = partPlace("free", library.kind);
        entries.push({
          key: place.key,
          name: library.name,
          host: familyLabel("harbor"),
          addonId: `free|${library.kind}`,
          logo: null,
          place,
          lane: "books",
          group: "books",
        });
      }
    for (const row of parts)
      if (kindOf(row) === kind && row.place)
        entries.push({
          key: row.place.key,
          name: row.name,
          host: row.at ?? familyLabel(row.family),
          addonId: row.key,
          logo: row.icon ?? null,
          place: row.place,
          lane: LANES[kind]!,
          group: groupOf(row.covers),
        });
  }
  return inWholeOrder(entries, (one) => one.place, loadWholeOrder());
}
