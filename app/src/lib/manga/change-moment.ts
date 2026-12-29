import { heldAfter, titleKeys, type MangaList, type Removals } from "@/lib/tv-link/manga";
import { toSharedId } from "@/lib/tv-link/manga-ids";
import { linkedListing } from "./reading-links";

const REMOVALS_KEY = "harbor.tvlink.removals.v1.";

/** When titles were taken off the lists of a profile. */
export function readRemovals(pid: string): Removals {
  try {
    const raw: unknown = JSON.parse(localStorage.getItem(REMOVALS_KEY + pid) || "{}");
    return raw && typeof raw === "object" && !Array.isArray(raw) ? (raw as Removals) : {};
  } catch {
    return {};
  }
}

export function saveRemovals(pid: string, next: Removals): void {
  try {
    localStorage.setItem(REMOVALS_KEY + pid, JSON.stringify(next));
  } catch {
    /* the next sync tries again */
  }
}

function namesOf(list: MangaList, id: string): string[] {
  const linked = linkedListing(id)?.id;
  const al = linked && linked > 0 ? linked : Number(/^al::(\d+)$/.exec(id)?.[1] ?? 0);
  return titleKeys(list, toSharedId(id), al || null);
}

/**
 * The moment to note for a change made here at `at`. What happened last wins on every device, so
 * it is later than what is known of the title, also when that came from a clock that runs ahead.
 */
export function momentAfter(
  pid: string,
  list: MangaList,
  id: string,
  at: number,
  held: Array<{ id: string; at: number }> = [],
): number {
  const names = namesOf(list, id);
  const later = held
    .filter((one) => one.at > at)
    .filter((one) => one.id === id || namesOf(list, one.id).some((name) => names.includes(name)))
    .map((one) => one.at);
  const removals = readRemovals(pid);
  const gone = names.map((name) => removals[name] ?? 0).filter((time) => time >= at);
  return heldAfter(at, [...later, ...gone]);
}
