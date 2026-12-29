import { adultContentHidden } from "@/lib/addons-store/adult-filter";
import { inWholeOrder, partPlace } from "@/lib/addons-store/whole-order";
import { getInstallFeatures } from "@/lib/features/install";
import { extensionsSupported } from "./extension/bridge";
import { installedStreamPluginsSync } from "./store";
import type { InstalledStreamPlugin } from "./types";

const RETRY_AFTER_MS = 10 * 60_000;

/** Whether a plugin is still resting after its failures. It gets another try once in a while,
 * because a bad connection looks just like a broken plugin, and an answer lifts the pause. */
function stoodDown(p: InstalledStreamPlugin): boolean {
  if (!p.autoPaused) return false;
  const rested = Date.now() - (p.pausedAt ?? 0);
  return rested >= 0 && rested < RETRY_AFTER_MS;
}

/** The plugins the stream pipeline would actually run: installed, switched on, and not stood down
 * by their repository, their own version, an outage, or the adult filter.
 *
 * This lives apart from the addon layer that consumes it because the navigation chrome needs the
 * same answer to decide whether a plugin tab is worth showing, and the addon layer reaches into
 * the worker runtime that chrome should not have to load. */
export function runnableStreamPlugins(): InstalledStreamPlugin[] {
  const hideAdult = adultContentHidden();
  const pluginsInstalled = getInstallFeatures().plugins;
  const installed = inWholeOrder(installedStreamPluginsSync(), (p) => partPlace("stream", p.id));
  return installed.filter(
    (p) =>
      (p.format !== "android-extension" || pluginsInstalled) &&
      p.enabled &&
      !p.repoDisabled &&
      !p.incompatible &&
      !stoodDown(p) &&
      p.listed &&
      !(p.nsfw && hideAdult),
  );
}

/** The plugins that stand up browsable rows of their own, and so the only ones the setting that
 * keeps plugins out of the surfaces outside their own page holds back. A plugin with no rows of its
 * own is asked either way: it has nothing to browse, so holding it back would only leave it dead. */
export function providesOwnRows(p: Pick<InstalledStreamPlugin, "format">): boolean {
  return p.format === "android-extension";
}

/** Of those, the ones that can stand up browsable rows of their own. Only a native extension
 * reaches the catalogue layer, and only where the bridge exists, which is the desktop app. */
export function pluginCatalogueSources(): InstalledStreamPlugin[] {
  if (!extensionsSupported()) return [];
  return runnableStreamPlugins().filter(providesOwnRows);
}
