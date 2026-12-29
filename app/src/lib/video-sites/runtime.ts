import type { SiteAbilities } from "@/lib/addon-formats/grayjay";
import { nativeSiteFetch } from "./native-fetch";
import { SiteError, SiteRunner } from "./site-runner";
import { readSavedState, sitesSync, subscribeSites, writeSavedState, type InstalledSite } from "./store";

const MAX_RUNNING = 3;
const IDLE_MS = 5 * 60_000;
/** A test runs a copy of its own, so that one that hangs takes nothing with it that somebody opened. */
const TRIAL = "trial ";

type Slot = { site: string; key: string; runner: Promise<SiteRunner>; abilities?: Promise<SiteAbilities>; usedAt: number };

const slots = new Map<string, Slot>();
let sweep: number | null = null;

/** A change here means the running copy is out of date. */
const keyOf = (site: InstalledSite): string =>
  JSON.stringify([site.config.version, site.config.scriptUrl, site.script.length, site.settings]);

function stop(id: string): void {
  const slot = slots.get(id);
  if (!slot) return;
  slots.delete(id);
  void slot.runner.then((runner) => runner.dispose()).catch(() => {});
}

async function tidy(): Promise<void> {
  for (const [id, slot] of [...slots].sort((a, b) => a[1].usedAt - b[1].usedAt)) {
    const runner = await slot.runner.catch(() => null);
    if (runner?.busy() || slots.get(id) !== slot) continue;
    const real = [...slots.keys()].filter((one) => !one.startsWith(TRIAL)).length;
    if ((real > MAX_RUNNING && !id.startsWith(TRIAL)) || Date.now() - slot.usedAt > IDLE_MS) stop(id);
  }
  if (!slots.size && sweep !== null) {
    window.clearInterval(sweep);
    sweep = null;
  }
}

subscribeSites(() => {
  for (const [id, slot] of [...slots]) {
    const site = sitesSync().find((s) => s.id === slot.site);
    if (!site || keyOf(site) !== slot.key) stop(id);
  }
});

function slotOf(siteId: string, trial: boolean): Slot {
  const site = sitesSync().find((s) => s.id === siteId);
  if (!site) throw new SiteError({ type: "Removed", message: "" });
  const name = trial ? TRIAL + siteId : siteId;
  let slot = slots.get(name);
  if (!slot) {
    slot = {
      site: siteId,
      key: keyOf(site),
      usedAt: Date.now(),
      runner: readSavedState(site.id).then(
        (savedState) =>
          new SiteRunner(
            {
              id: site.id,
              name: site.config.name,
              config: site.config.raw,
              allowUrls: site.config.allowUrls,
              script: site.script,
              settings: site.settings,
              savedState,
            },
            nativeSiteFetch,
            trial
              ? {}
              : { onState: (state) => void writeSavedState(site.id, state).catch(() => {}) },
          ),
      ),
    };
    slots.set(name, slot);
    sweep ??= window.setInterval(() => void tidy(), 60_000);
    void tidy();
  }
  slot.usedAt = Date.now();
  return slot;
}

/** Asks an installed site something, starting it first when it isn't running. */
export async function askSite<T>(
  siteId: string,
  method: string,
  request: Record<string, unknown> = {},
  signal?: AbortSignal,
  trial = false,
): Promise<T> {
  const slot = slotOf(siteId, trial);
  const runner = await slot.runner;
  signal?.throwIfAborted();
  try {
    return await runner.call<T>(method, request, { signal });
  } catch (error) {
    // A plugin stuck in a loop stays stuck, so the next call gets a fresh one.
    if (
      error instanceof SiteError &&
      ["TooSlow", "Crashed"].includes(error.type) &&
      slots.get(trial ? TRIAL + siteId : siteId) === slot
    )
      stop(trial ? TRIAL + siteId : siteId);
    throw error;
  }
}

/** What the site can do. Asked once for as long as it runs. */
export function siteAbilities(siteId: string, trial = false): Promise<SiteAbilities> {
  const slot = slotOf(siteId, trial);
  slot.abilities ??= askSite<SiteAbilities>(siteId, "info", {}, undefined, trial).catch((error) => {
    slot.abilities = undefined;
    throw error;
  });
  return slot.abilities;
}
