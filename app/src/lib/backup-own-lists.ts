import type { Gaps } from "./backup-without-keys";
import { listOwners, ownListKey, readOwnList, TEXT_LISTS } from "./own-lists";

// Books, followed and blocked artists and recent collections are one person's own. A backup holds
// everybody's under their own name, and all of them together under the old name for an older
// version. A file of an older version has only that one list, which was everybody's.

const BLOCKED = "harbor.music.artist-blocks.v1";
const BASES = [
  ...TEXT_LISTS,
  BLOCKED,
  "harbor.music.liked-artists.v1",
  "harbor.music.recent-destinations.v1",
  "harbor.music.recent-contexts.v1",
];

/** Which list this is and whose, or null for anything else. */
export function ownListOf(key: string): { base: string; owner: string } | null {
  const base = BASES.find((name) => key === name || key.startsWith(`${name}.`));
  return base ? { base, owner: key.slice(base.length + 1) || "default" } : null;
}

/** Somebody's list as it is seen here, which can still be the shared one. */
export function ownListText(key: string): string | null {
  const list = ownListOf(key);
  return list ? readOwnList(list.base, list.owner) : null;
}

const idOf = (item: unknown) =>
  typeof item === "string" ? item : String((item as { id?: unknown } | null)?.id);

/** Puts the books and hidden titles of everybody here into `data`, a backup in the making. */
export function addOwnLists(data: Record<string, string>): void {
  const owners = listOwners();
  for (const base of TEXT_LISTS) {
    const all = new Map<string, unknown>();
    for (const owner of owners) {
      const text = readOwnList(base, owner);
      if (text === null) continue;
      data[ownListKey(base, owner)] = text;
      try {
        for (const item of JSON.parse(text) as unknown[])
          if (!all.has(idOf(item))) all.set(idOf(item), item);
      } catch {
        // It goes along as it is.
      }
    }
    if (all.size > 0) data[base] = JSON.stringify([...all.values()]);
  }
}

/**
 * The lists of a file, each for its person. `placed` is the key an entry gets on this device, or
 * null. A list that was everybody's goes to the `people`, but to no child, or a parent's books would
 * be there. What only keeps artists out does. Where the file has lists of their own and names
 * somebody here, having none there means having had none.
 */
export function shareOut<
  T extends {
    data: Record<string, string>;
    gaps?: Gaps;
    people?: ReadonlyArray<{ id: string }>;
  },
>(
  file: T,
  placed: (key: string) => string | null,
  people: ReadonlyArray<{ id: string; kid?: unknown }>,
): T {
  const keys = Object.keys(file.data).filter((key) => ownListOf(key));
  const shared = keys.filter((key) => BASES.includes(key));
  const data = { ...file.data };
  const gaps = { ...file.gaps };
  // Nuvio's children have their own beside the one list as well.
  const own = keys.filter((key) => !BASES.includes(key) && !/\.nuvio-\d$/.test(key));
  const named =
    own.some((key) => placed(key) !== null) ||
    (own.length > 0 && !!file.people?.some(({ id }) => placed(ownListKey(BLOCKED, id)) !== null));
  for (const base of shared) {
    const [text, gap] = [data[base], gaps[base]];
    delete data[base];
    delete gaps[base];
    if (named) continue;
    for (const { id, kid } of people) {
      if (kid && base !== BLOCKED) continue;
      data[ownListKey(base, id)] = text;
      if (gap) gaps[ownListKey(base, id)] = gap;
    }
  }
  return { ...file, data, ...(file.gaps ? { gaps } : {}) };
}
