import type { GrayjayConfig } from "@/lib/addon-formats/grayjay";
import {
  inWholeOrder,
  loadWholeOrder,
  partPlace,
  subscribeWholeOrder,
} from "@/lib/addons-store/whole-order";
import { createPluginStore } from "@/lib/manga/plugins/store-factory";
import { siteFromOffer, type SiteOffer } from "./install";
import type { SignatureResult } from "./signature";

export type InstalledSite = {
  id: string;
  configUrl: string;
  config: GrayjayConfig;
  script: string;
  signature: SignatureResult;
  settings: Record<string, string>;
  addedAt: number;
  checkedAt: number;
  /** A newer version seen at the last check, until it is installed. */
  newVersion: number | null;
  /** Turned off: still installed, but out of the menu and the Video sites page. */
  off?: boolean;
};

/** What a plugin asked to be reminded of. Kept apart so the script isn't rewritten every time. */
type SavedState = { url: string; state: string };

const MAX_STATE = 512 * 1024;

const store = createPluginStore<InstalledSite, SavedState>("harbor-video-sites");

export const subscribeSites = (tell: () => void): (() => void) => {
  const stops = [store.subscribe(tell), subscribeWholeOrder(tell)];
  return () => stops.forEach((stop) => stop());
};
export const sitesKnown = store.known;
export const loadSites = store.loadPlugins;
export const saveSite = store.savePlugin;

let sortedFrom: InstalledSite[] | null = null;
let sorted: InstalledSite[] = [];
let sortedBy: string[] = [];

/** In the order they were given, or else were added. The same array comes back until something changes. */
export function sitesSync(): InstalledSite[] {
  const list = store.pluginsSync();
  const order = loadWholeOrder();
  if ((list !== sortedFrom || order !== sortedBy) && (list.length || sorted.length)) {
    sortedFrom = list;
    sortedBy = order;
    sorted = inWholeOrder(
      [...list].sort((a, b) => a.addedAt - b.addedAt),
      (site) => partPlace("site", site.id),
    );
  }
  return sorted;
}

/** Keeps a site whose offer was accepted. An update goes onto the site as it is by now: one
 * removed meanwhile stays removed, one set up or turned off stays so, and one that another update
 * has reached first keeps that copy. */
export async function installSite(offer: SiteOffer, now: number): Promise<InstalledSite> {
  const site = siteFromOffer(offer, now);
  const { replaces } = offer;
  if (!replaces && !sitesSync().some((s) => s.id === site.id)) await store.savePlugin(site);
  else
    await store.changePlugin(site.id, ({ script, settings, addedAt, off }) =>
      script === replaces?.script ? { ...site, settings, addedAt, off } : null,
    );
  return site;
}

export function saveSiteSettings(id: string, settings: Record<string, string>): Promise<void> {
  return store.changePlugin(id, (now) => ({ ...now, settings }));
}

/** Notes a look for a newer version of `site`, unless another version came in meanwhile. */
export function noteSiteChecked(site: InstalledSite, newVersion: number | null): Promise<void> {
  return store.changePlugin(site.id, (now) =>
    now.script === site.script ? { ...now, checkedAt: Date.now(), newVersion } : null,
  );
}

export async function setSiteOn(id: string, on: boolean): Promise<void> {
  const site = sitesSync().find((s) => s.id === id);
  if (site && !site.off !== on) await store.changePlugin(id, (now) => ({ ...now, off: !on }));
}

export async function removeSite(id: string): Promise<void> {
  await store.deletePlugin(id);
  await store.deleteRepo(id);
}

export async function readSavedState(id: string): Promise<string | null> {
  return (await store.loadRepos()).find((row) => row.url === id)?.state ?? null;
}

export async function writeSavedState(id: string, state: string): Promise<void> {
  if (state.length > MAX_STATE || !sitesSync().some((site) => site.id === id)) return;
  await store.saveRepo({ url: id, state });
}
