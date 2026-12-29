import { useSyncExternalStore, useEffect, useState } from "react";
import { loadInstalledPlugins } from "@/lib/manga/plugins";
import { heldPlugin } from "@/lib/manga/plugins/keep";
import { SEANIME_PREFIX, type SeanimeManifest } from "@/lib/manga/seanime/manifest";

// Loaded on demand: it carries the extension runtime.
export const seanimeInstaller = () => import("@/lib/manga/seanime/install");

export function seanimeReason(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

const CHECK_EVERY_MS = 10 * 60_000;
let updates: ReadonlyMap<string, SeanimeManifest> = new Map();
let checkedAt = 0;
const listeners = new Set<() => void>();

function publish(next: ReadonlyMap<string, SeanimeManifest>): void {
  updates = next;
  for (const fn of listeners) fn();
}

function check(): void {
  if (Date.now() - checkedAt < CHECK_EVERY_MS) return;
  checkedAt = Date.now();
  void loadInstalledPlugins()
    .then(async () => (await seanimeInstaller()).findSeanimeUpdates())
    .then(publish)
    .catch(() => {
      checkedAt = 0;
    });
}

/** Installs the extension, or puts its current version in place of the older copy. */
export async function installExtension(manifest: SeanimeManifest): Promise<void> {
  // Looked up before the installer loads: one uninstalled meanwhile is not a first install.
  const prior = heldPlugin(SEANIME_PREFIX + manifest.id.toLowerCase());
  const plugin = await (await seanimeInstaller()).installSeanime(manifest, prior);
  const next = new Map(updates);
  next.delete(plugin.id);
  publish(next);
}

/** The newer version waiting for one installed extension, if any. */
export function useSeanimeUpdate(id: string): {
  update: SeanimeManifest | undefined;
  busy: boolean;
  error: string | null;
  install: () => Promise<void>;
} {
  const waiting = useSyncExternalStore(
    (fn) => {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
    () => updates,
  );
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(check, []);
  const update = waiting.get(id);
  return {
    update,
    busy,
    error,
    install: async () => {
      if (!update || busy) return;
      setBusy(true);
      setError(null);
      try {
        await installExtension(update);
      } catch (failure) {
        setError(seanimeReason(failure));
      } finally {
        setBusy(false);
      }
    },
  };
}
