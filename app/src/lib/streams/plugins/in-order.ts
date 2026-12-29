import { inWholeOrder, partPlace, stremioPlace, type Place } from "@/lib/addons-store/whole-order";
import type { Addon } from "@/lib/addons";
import { isPluginAddon, pluginsForAddon } from "./addon";

/** Stremio add-ons and scripts in the order they are asked in. Scripts that answer together, per
 * list, stand where the first of them does. `urls`: the saved addresses, before keys are added. */
export function streamsInOrder(addons: Addon[], urls: readonly string[]): Addon[] {
  const places = new Map<Addon, Place | null>();
  addons.forEach((addon, i) => {
    if (!isPluginAddon(addon))
      return places.set(addon, stremioPlace(urls[i] ?? addon.transportUrl));
    const first = pluginsForAddon(addon)[0];
    return places.set(addon, first ? partPlace("stream", first.id) : null);
  });
  return inWholeOrder(addons, (addon) => places.get(addon) ?? null);
}
