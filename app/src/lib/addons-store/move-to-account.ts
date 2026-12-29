import { fetchManifestAt, type InstalledAddon } from "@/lib/addon-store";
import {
  COLLECTION_TIMEOUT_MS,
  getUserAddonsRaw,
  readUserAddonsToChange,
  setUserAddonsRaw,
  withUserAddonsLocked,
  type Addon,
} from "@/lib/addons";
import { hostOf, pushBackup } from "./reorder";

export type MoveStep = "preparing" | "saving" | "verifying";

export type MoveResult =
  | { ok: true; moved: number; skipped: string[] }
  | { ok: false; stage: "fetch" | "write" | "verify"; skipped: string[] };

function displayName(item: InstalledAddon): string {
  return item.manifest?.name ?? hostOf(item.transportUrl);
}

function asCollectionEntry(addon: Addon): Addon {
  return {
    transportUrl: addon.transportUrl,
    transportName: "",
    manifest: addon.manifest,
    flags: { official: false, protected: false },
  } as Addon;
}

/**
 * `emptyIsReal` is only for a person who was asked and said yes: the list goes in even when the
 * account answers that it has none. `wanted` is asked once more right before the write.
 */
export async function moveDeviceAddonsToAccount(
  authKey: string,
  device: InstalledAddon[],
  onStep?: (step: MoveStep) => void,
  {
    emptyIsReal = false,
    wanted = () => true,
  }: { emptyIsReal?: boolean; wanted?: () => boolean } = {},
): Promise<MoveResult> {
  onStep?.("preparing");
  const skipped: string[] = [];
  const manifests = await Promise.all(
    device.map((item) => fetchManifestAt(item.transportUrl).catch(() => item.manifest)),
  );
  const prepared: Addon[] = [];
  device.forEach((item, i) => {
    const manifest = manifests[i];
    if (manifest) prepared.push({ manifest, transportUrl: item.transportUrl });
    else skipped.push(displayName(item));
  });
  return withUserAddonsLocked(authKey, async () => {
    const cloud = emptyIsReal
      ? await getUserAddonsRaw(authKey, AbortSignal.timeout(COLLECTION_TIMEOUT_MS))
      : await readUserAddonsToChange(authKey);
    if (cloud == null || !wanted()) return { ok: false, stage: "fetch", skipped };
    return addToAccount(authKey, cloud, prepared, skipped, onStep);
  });
}

async function addToAccount(
  authKey: string,
  cloud: Addon[],
  prepared: Addon[],
  skipped: string[],
  onStep?: (step: MoveStep) => void,
): Promise<MoveResult> {
  const have = new Set(cloud.map((a) => a.transportUrl));
  const additions: Addon[] = [];
  for (const a of prepared) {
    if (have.has(a.transportUrl)) continue;
    have.add(a.transportUrl);
    additions.push(a);
  }
  if (additions.length === 0) return { ok: true, moved: 0, skipped };
  if (cloud.length > 0) pushBackup(cloud);
  onStep?.("saving");
  const wrote = await setUserAddonsRaw(authKey, [...cloud, ...additions.map(asCollectionEntry)]);
  if (!wrote) return { ok: false, stage: "write", skipped };
  onStep?.("verifying");
  const readBack = await getUserAddonsRaw(authKey, AbortSignal.timeout(COLLECTION_TIMEOUT_MS));
  const confirmed =
    readBack != null &&
    additions.every((a) => readBack.some((r) => r.transportUrl === a.transportUrl));
  if (!confirmed) return { ok: false, stage: "verify", skipped };
  return { ok: true, moved: additions.length, skipped };
}
