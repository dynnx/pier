import { PluginError } from "@/lib/streams/plugins/types";
import type { InstalledPlugin } from "./types";
import { PluginWorker } from "./worker-host";

const READY_TIMEOUT = 10_000;

/**
 * Starts a source once before it is saved, and says whether it has tags. One that doesn't start is
 * an error, so that an update never puts a broken file over a copy that works.
 */
export async function probeTags(plugin: InstalledPlugin): Promise<boolean> {
  const probe = new PluginWorker(plugin, { readyTimeoutMs: READY_TIMEOUT });
  try {
    return (await probe.meta()).hasTags;
  } catch (e) {
    const text = e instanceof Error ? e.message : String(e);
    throw new PluginError("start-failed", text.replace(/^plugin worker crashed: /, ""));
  } finally {
    probe.dispose();
  }
}
