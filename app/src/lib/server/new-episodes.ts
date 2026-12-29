// Pier Server can follow the rules under Downloads while no page is open. It can't read a Stremio
// account or put a debrid key into an address, so an open page hands it the add-ons it would ask.
import type { Addon } from "@/lib/addons";
import { addonResourceUrl } from "@/lib/addon-url";
import { gatherContext } from "@/lib/auto-download/context";
import { callServer, serverCan } from "./info";

type Kind = { types: string[]; prefixes: string[] };
type Part = { address: string; kinds: Kind[] };
export type AddonWay = { name: string; stream?: Part; meta?: Part };

const FIRST_MS = 20_000;
const SETTLE_MS = 3000;

function partOf({ manifest, transportUrl }: Addon, what: "stream" | "meta"): Part | undefined {
  const kinds: Kind[] = [];
  for (const r of manifest.resources ?? []) {
    if (typeof r === "string") {
      if (r === what) kinds.push({ types: manifest.types ?? [], prefixes: manifest.idPrefixes ?? [] });
    } else if (r.name === what) {
      // The app reads these two a little differently: see streams/addons.ts and addonAccepts.
      const whole = what === "meta" ? manifest : null;
      kinds.push({
        types: r.types ?? whole?.types ?? [],
        prefixes: r.idPrefixes ?? whole?.idPrefixes ?? [],
      });
    }
  }
  if (!kinds.length) return undefined;
  const address = addonResourceUrl(transportUrl, `${what}/TYPE/ID.json`).replace(
    `/${what}/TYPE/ID.json`,
    `/${what}/{type}/{id}.json`,
  );
  return { address, kinds };
}

/** The add-ons the server can ask by itself: those with a web address of their own. */
export function waysOf(addons: Addon[]): AddonWay[] {
  return addons.flatMap((addon) => {
    if (!/^https?:\/\//i.test(addon.transportUrl)) return [];
    const stream = partOf(addon, "stream");
    const meta = partOf(addon, "meta");
    return stream || meta ? [{ name: addon.manifest.name, stream, meta }] : [];
  });
}

/** A child's profile may have its own, smaller list. The rules belong to the grown-ups. */
function childIsHere(): boolean {
  try {
    const { profiles, activeId } = JSON.parse(localStorage.getItem("harbor.profiles.v1") ?? "{}");
    return Boolean(profiles?.find((p: { id: string }) => p.id === activeId)?.kid);
  } catch {
    return false;
  }
}

let sent = "";
export async function handOverAddons(): Promise<void> {
  if (!serverCan("episodes") || childIsHere()) return;
  const ways = waysOf((await gatherContext()).addons);
  const text = JSON.stringify(ways);
  // An empty list can also mean that the account did not answer: the server keeps what it has.
  if (!ways.length || text === sent) return;
  await callServer("/api/episodes/ways", { ways });
  sent = text;
}

export function keepServerAddons(): void {
  if (!serverCan("episodes")) return;
  let timer: ReturnType<typeof setTimeout>;
  const soon = (ms = SETTLE_MS) => {
    clearTimeout(timer);
    timer = setTimeout(() => void handOverAddons().catch(() => {}), ms);
  };
  soon(FIRST_MS);
  window.addEventListener("harbor:addons-changed", () => soon());
  window.addEventListener("harbor:nuvio-addons-changed", () => soon());
  // A key that was changed in Settings goes along when the page is left.
  document.addEventListener("visibilitychange", () => document.hidden && soon(0));
}
