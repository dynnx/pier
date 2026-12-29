import { mangaTitleKey } from "./title";

export type FavoriteEntry = {
  id: string;
  title: string;
  altTitle?: string;
  cover?: string;
  sourceId?: string;
  addedAt: number;
};

function ownerOf(entry: FavoriteEntry): string {
  if (entry.sourceId && entry.sourceId !== "all") return entry.sourceId;
  const separator = entry.id.indexOf("::");
  return separator < 0 ? "" : entry.id.slice(0, separator);
}

function liveRank(entry: FavoriteEntry, liveSources: ReadonlySet<string>): number {
  return liveSources.has(ownerOf(entry)) ? 1 : 0;
}

function better(a: FavoriteEntry, b: FavoriteEntry, liveSources: ReadonlySet<string>): boolean {
  const liveA = liveRank(a, liveSources);
  const liveB = liveRank(b, liveSources);
  if (liveA !== liveB) return liveB > liveA;
  return b.addedAt > a.addedAt;
}

function sameCover(a: FavoriteEntry, b: FavoriteEntry): boolean {
  return !!a.cover && !!b.cover && a.cover.trim() === b.cover.trim();
}

function sameAltTitle(a: FavoriteEntry, b: FavoriteEntry): boolean {
  const altA = a.altTitle ? mangaTitleKey(a.altTitle) : "";
  const altB = b.altTitle ? mangaTitleKey(b.altTitle) : "";
  return !!altA && altA === altB;
}

function sameSource(a: FavoriteEntry, b: FavoriteEntry): boolean {
  const ownerA = ownerOf(a);
  return !!ownerA && ownerA === ownerOf(b);
}

/** The source's own id, without the source in front of it. */
function ownId(entry: FavoriteEntry): string {
  const owner = ownerOf(entry);
  return owner && entry.id.startsWith(`${owner}::`) ? entry.id.slice(owner.length + 2) : entry.id;
}

function sameWork(a: FavoriteEntry, b: FavoriteEntry): boolean {
  return sameSource(a, b) && ownId(a) === ownId(b);
}

// Two entries that share a title are only collapsed when something else ties
// them to the same work. Distinct manga can share a name, so a bare title
// match must never delete one of them.
function corroborates(a: FavoriteEntry, b: FavoriteEntry): boolean {
  return sameWork(a, b) || sameCover(a, b) || sameAltTitle(a, b);
}

/** Everything tied together, also by way of a third entry. */
function tied<T extends FavoriteEntry>(group: readonly T[]): T[][] {
  let sets: T[][] = [];
  for (const entry of group) {
    const near = sets.filter((set) => set.some((item) => corroborates(item, entry)));
    if (near.length === 0) sets.push([entry]);
    else sets = [...sets.filter((set) => !near.includes(set)), [...near.flat(), entry]];
  }
  return sets;
}

/**
 * One set for each work. Within one source its own id decides: a colored edition there is
 * another entry, even with the same cover. A copy elsewhere that fits two of them may be
 * either, so it joins neither: the next start wouldn't know which one it stood for.
 */
function works<T extends FavoriteEntry>(set: readonly T[]): T[][] {
  if (!set.some((a) => set.some((b) => sameSource(a, b) && !sameWork(a, b)))) return [[...set]];
  const out: T[][] = [];
  for (const entry of set) {
    const found = out.find((items) => sameWork(items[0], entry));
    if (found) found.push(entry);
    else out.push([entry]);
  }
  return out;
}

function mergeCluster<T extends FavoriteEntry>(
  cluster: readonly T[],
  liveSources: ReadonlySet<string>,
): T {
  let winner = cluster[0];
  for (const entry of cluster.slice(1)) {
    if (better(winner, entry, liveSources)) winner = entry;
  }
  return cluster.reduce<T>(
    (merged, entry) => ({
      ...merged,
      title: merged.title || entry.title,
      altTitle: merged.altTitle || entry.altTitle,
      cover: merged.cover || entry.cover,
    }),
    winner,
  );
}

/**
 * Favorites are keyed by source-qualified id, so the same work can be saved
 * under several ids (one per source, plus legacy raw ids). Collapse only the
 * entries that share a title AND a second identity signal: the same cover,
 * the same alt title, or the same id in the same source. Untitled entries are kept as-is.
 */
export function dedupeMangaFavorites<T extends FavoriteEntry>(
  entries: readonly T[],
  liveSources: ReadonlySet<string>,
): T[] {
  const byTitle = new Map<string, T[]>();
  const untitled: T[] = [];
  for (const entry of entries) {
    const key = mangaTitleKey(entry.title);
    if (!key) {
      untitled.push(entry);
      continue;
    }
    const group = byTitle.get(key);
    if (group) group.push(entry);
    else byTitle.set(key, [entry]);
  }
  const out: T[] = [];
  for (const group of byTitle.values()) {
    // Again until nothing changes, so the next start finds nothing more to join.
    let left = group;
    for (let before = 0; left.length > 1 && left.length !== before;) {
      before = left.length;
      left = tied(left)
        .flatMap((set) => works(set))
        .map((set) => mergeCluster(set, liveSources));
    }
    out.push(...left);
  }
  return [...out, ...untitled];
}
