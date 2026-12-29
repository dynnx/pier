import { loadInstalled } from "@/lib/addon-store";
import type { Addon } from "@/lib/addons";
import { isAdultManifest, isAdultText } from "@/lib/addons-store/adult-filter";
import type { PlayerSrc } from "@/lib/view";
import { streamPluginById } from "./plugins/store";

/** 18+ add-ons asked since Pier started. An account's own list isn't kept on this device. */
const asked = new Set<string>();

export function noteAsked(manifest: Addon["manifest"]): void {
  if (isAdultManifest(manifest)) asked.add(manifest.id);
  // A repository without its 18+ extensions has the same id.
  else asked.delete(manifest.id);
}

export function isAdultSource(from: { addonId?: string | null; addonName?: string | null }) {
  const id = from.addonId;
  if (isAdultText(id, from.addonName)) return true;
  if (!id) return false;
  return (
    asked.has(id) ||
    streamPluginById(id)?.nsfw === true ||
    loadInstalled().some((one) => one.manifest?.id === id && isAdultManifest(one.manifest))
  );
}

/** Whether a file to play comes from an 18+ add-on or extension. */
export function isAdultPlayback(src: {
  streamRef?: PlayerSrc["streamRef"];
  meta: Pick<PlayerSrc["meta"], "addonOrigin">;
}): boolean {
  const origin = src.meta.addonOrigin;
  return (
    (!!src.streamRef && isAdultSource(src.streamRef)) ||
    (!!origin && isAdultSource({ addonId: origin.id, addonName: origin.name }))
  );
}
