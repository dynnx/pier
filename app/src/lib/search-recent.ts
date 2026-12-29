import { activeProfileIsPrimary, activeScopedProfileId } from "@/lib/active-profile-id";
import { isPastedLink } from "@/lib/torrent/magnet";

/** The last searches, kept per profile: what one person looked for is not shown to another. */
const BASE = "harbor.search.recent";
const MAX_RECENT = 8;

/** Lists of this session, so they work when storage is full. */
const held = new Map<string, string[]>();

function stored(key: string): string[] | null {
  try {
    const list: unknown = JSON.parse(localStorage.getItem(key) ?? "null");
    if (!Array.isArray(list)) return null;
    const kept = list
      .filter((x): x is string => typeof x === "string" && !isPastedLink(x))
      .slice(0, MAX_RECENT);
    // One an older version still wrote down goes from the storage as well.
    if (kept.length < list.length) localStorage.setItem(key, JSON.stringify(kept));
    return kept;
  } catch {
    return null;
  }
}

export function recentSearches(): string[] {
  const id = activeScopedProfileId();
  const known = held.get(id);
  if (known) return known;
  const own = stored(`${BASE}.${id}`);
  if (own) return own;
  // The one list every profile shared before goes to the main profile, as does the list from
  // before there were profiles.
  return (activeProfileIsPrimary() && (stored(`${BASE}.default`) ?? stored(BASE))) || [];
}

function keep(items: string[]): string[] {
  const id = activeScopedProfileId();
  const list = items.slice(0, MAX_RECENT);
  held.set(id, list);
  try {
    localStorage.setItem(`${BASE}.${id}`, JSON.stringify(list));
  } catch {
    /* Kept for this session. */
  }
  return list;
}

const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

export function rememberSearch(query: string): string[] {
  const text = query.trim();
  const recent = recentSearches();
  if (!text || isPastedLink(text)) return recent;
  return keep([text, ...recent.filter((x) => !same(x, text))]);
}

export const forgetSearch = (query: string): string[] =>
  keep(recentSearches().filter((x) => x !== query));

export const forgetSearches = (): string[] => keep([]);
