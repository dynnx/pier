import { changePlugin, installedPluginsSync, savePlugin } from "./store";
import type { InstalledPlugin } from "./types";

export const heldPlugin = (id: string): InstalledPlugin | undefined =>
  installedPluginsSync().find((p) => p.id === id);

/**
 * Keeps what was just downloaded, as the source stands by now. `prior` is how it stood when the
 * download began: one uninstalled since stays uninstalled, one switched or set up since stays so,
 * and one that another update has reached first keeps that copy.
 */
export async function keepPlugin(
  plugin: InstalledPlugin,
  prior: InstalledPlugin | undefined,
): Promise<InstalledPlugin> {
  if (!prior && !heldPlugin(plugin.id)) await savePlugin(plugin);
  else
    await changePlugin(plugin.id, (now) =>
      now.source === prior?.source
        ? {
            ...plugin,
            enabled: now.enabled,
            // Only an Aidoku source has settings of the person's own.
            config: plugin.format === "aidoku" ? now.config : plugin.config,
          }
        : null,
    );
  return heldPlugin(plugin.id) ?? plugin;
}
