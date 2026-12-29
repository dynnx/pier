import type { FreeLibraryKind } from "@/lib/ebook/free-libraries";
import type { EntryView, PluginKind, RepoView } from "@/lib/plugins/types";
import { MARKS, type Mark } from "./browse-marks";
import { coversOfPlugin, familyOfFormat, type AddonCover, type AddonFamily } from "./link-kind";

/** The sections of Browse, from the top. */
export const BROWSE_ORDER: AddonCover[] = [
  "books",
  "manga",
  "comics",
  "anime",
  "video",
  "live",
  "sports",
  "subtitles",
  "sites",
];

/** One add-on somebody could add: from a list they added, or a free library Pier comes with. */
export type BrowseItem = {
  key: string;
  name: string;
  icon?: string;
  about?: string;
  by?: string;
  version?: string;
  langs: string[];
  covers: AddonCover[];
  family: AddonFamily;
  nsfw: boolean;
  installed: boolean;
  /** The key its row has on the Installed page, once it is there. */
  rowKey: string | null;
  update: boolean;
  /** Its list turned it off. */
  off: boolean;
} & (
  | { from: "list"; kind: PluginKind; entryId: string; list: { url: string; name: string } }
  | { from: "free"; library: FreeLibraryKind }
);

export type BrowseList = { kind: PluginKind; repo: RepoView };
export type BrowseLibrary = {
  kind: FreeLibraryKind;
  name: string;
  about: string;
  added: boolean;
};

const ANY_LANGUAGE = new Set(["all", "multi", "*", "any", "mul", "other"]);
export const isAnyLanguage = (code: string): boolean => ANY_LANGUAGE.has(code.toLowerCase());
/** "pt-BR" and "pt" are one choice. */
export const baseLanguage = (code: string): string => code.toLowerCase().split(/[-_]/)[0]!;

/** Some lists give only the site's address, or HTML. The row wants one plain line. */
export function aboutLine(text: string | undefined): string | undefined {
  const plain = (text ?? "")
    .replace(/<[^>]*>/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (!plain) return undefined;
  const address = /^https?:\/\/(?:www\.)?([^\s/]+)\/?\S*$/i.exec(plain);
  return address ? address[1] : plain;
}

export const entryKey = (kind: PluginKind, list: string, id: string): string =>
  `${kind}|${list}|${id}`;

function fromEntry(kind: PluginKind, repo: RepoView, entry: EntryView): BrowseItem {
  return {
    from: "list",
    key: entryKey(kind, repo.url, entry.id),
    kind,
    entryId: entry.id,
    list: { url: repo.url, name: repo.name },
    name: entry.name.replace(/\s+/g, " ").trim() || entry.id,
    icon: entry.icon,
    about: aboutLine(entry.description),
    by: entry.author || undefined,
    version: entry.version || undefined,
    langs: entry.lang,
    covers: coversOfPlugin(
      kind,
      entry.format,
      entry.types,
      `${entry.name} ${entry.description ?? ""}`,
    ),
    family: familyOfFormat(entry.format),
    nsfw: entry.nsfw,
    installed: entry.installed,
    rowKey: entry.installedId
      ? `${entry.format === "seanime-manga" ? "manga" : kind}|${entry.installedId}`
      : null,
    update: entry.updateAvailable,
    off: entry.repoDisabled,
  };
}

export const freeKey = (library: FreeLibraryKind): string => `free|${library}`;

const fromLibrary = (library: BrowseLibrary): BrowseItem => ({
  from: "free",
  key: freeKey(library.kind),
  library: library.kind,
  name: library.name,
  about: library.about,
  langs: ["all"],
  covers: ["books"],
  family: "harbor",
  nsfw: false,
  installed: library.added,
  rowKey: library.added ? freeKey(library.kind) : null,
  update: false,
  off: false,
});

/** Everything in one list, as the list has it. */
export function itemsOfList({ kind, repo }: BrowseList, adult: boolean): BrowseItem[] {
  return repo.entries
    .filter((entry) => entry.installed || (!entry.repoDisabled && (adult || !entry.nsfw)))
    .map((entry) => fromEntry(kind, repo, entry));
}

/**
 * All there is to add. The same add-on in two lists is one row, the installed one if there is one.
 * What speaks the reader's language comes first, then what is for every language, then the rest;
 * inside those the lists keep their own order.
 */
export function browseItems(
  libraries: BrowseLibrary[],
  lists: BrowseList[],
  { adult, language }: { adult: boolean; language: string },
): BrowseItem[] {
  const found = new Map<string, BrowseItem>();
  for (const list of lists)
    for (const item of itemsOfList(list, adult)) {
      const same = `${item.family}|${list.kind}|${item.from === "list" ? item.entryId : ""}`;
      const known = found.get(same);
      if (!known || (!known.installed && item.installed)) found.set(same, item);
    }
  const mine = baseLanguage(language);
  const near = (item: BrowseItem): number =>
    item.langs.some((code) => baseLanguage(code) === mine)
      ? 0
      : !item.langs.length || item.langs.some(isAnyLanguage)
        ? 1
        : 2;
  return [
    ...libraries.map(fromLibrary),
    ...[...found.values()]
      .map((item, at) => ({ item, at, near: near(item) }))
      .sort((a, b) => a.near - b.near || a.at - b.at)
      .map(({ item }) => item),
  ];
}

export type BrowseSection = { cover: AddonCover; items: BrowseItem[] };

/** An add-on that gives two things stands in both sections. */
export const sectionsOf = (items: BrowseItem[]): BrowseSection[] =>
  BROWSE_ORDER.map((cover) => ({
    cover,
    items: items.filter((item) => item.covers.includes(cover)),
  })).filter((section) => section.items.length);

export type BrowseFilter = { covers: string[]; langs: string[]; families: string[] };
export type FilterGroup = keyof BrowseFilter;
export const NO_FILTER: BrowseFilter = { covers: [], langs: [], families: [] };
export const ALL_LANGUAGES = "all";

const VALUES: Record<FilterGroup, (item: BrowseItem) => string[]> = {
  covers: (item) => item.covers,
  langs: (item) =>
    !item.langs.length || item.langs.some(isAnyLanguage)
      ? [ALL_LANGUAGES]
      : [...new Set(item.langs.map(baseLanguage))],
  families: (item) => [item.family],
};
const GROUPS = Object.keys(VALUES) as FilterGroup[];

const passes = (item: BrowseItem, filter: BrowseFilter, skip?: FilterGroup): boolean =>
  GROUPS.every((group) => {
    if (group === skip || !filter[group].length) return true;
    const values = VALUES[group](item);
    // What is for every language is also for the one that was picked.
    if (group === "langs" && values.includes(ALL_LANGUAGES)) return true;
    return values.some((value) => filter[group].includes(value));
  });

const plain = (text: string): string => text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();

/** A search is words; every one has to be found, in any order. A name that starts with it leads. */
export function findItems(
  items: BrowseItem[],
  search: string,
  filter: BrowseFilter,
  textOf: (item: BrowseItem) => string,
): BrowseItem[] {
  const words = plain(search).split(/\s+/).filter(Boolean);
  const kept = items.filter((item) => {
    if (!passes(item, filter)) return false;
    if (!words.length) return true;
    const text = plain(textOf(item));
    return words.every((word) => text.includes(word));
  });
  if (!words.length) return kept;
  const leads = (item: BrowseItem): number => (plain(item.name).startsWith(words[0]!) ? 0 : 1);
  return kept
    .map((item, at) => ({ item, at }))
    .sort((a, b) => leads(a.item) - leads(b.item) || a.at - b.at)
    .map(({ item }) => item);
}

/** What a filter can be set to, and which of those would leave nothing behind. */
export function filterChoices(
  items: BrowseItem[],
  filter: BrowseFilter,
  group: FilterGroup,
): { value: string; empty: boolean }[] {
  const all = new Set<string>();
  const left = new Set<string>();
  for (const item of items)
    for (const value of VALUES[group](item)) {
      all.add(value);
      if (passes(item, filter, group)) left.add(value);
    }
  for (const value of filter[group]) all.add(value);
  return [...all].map((value) => ({
    value,
    empty: !left.has(value) && !filter[group].includes(value),
  }));
}

export const toggleFilter = (
  filter: BrowseFilter,
  group: FilterGroup,
  value: string,
): BrowseFilter => ({
  ...filter,
  [group]: filter[group].includes(value)
    ? filter[group].filter((one) => one !== value)
    : [...filter[group], value],
});

/** The drawn mark of an add-on without a picture. The same name gets the same one everywhere. */
export function markOf(name: string): Mark {
  let hash = 0;
  for (const char of plain(name).replace(/\s+/g, " ").trim())
    hash = (hash * 31 + char.codePointAt(0)!) >>> 0;
  return MARKS[hash % MARKS.length]!;
}
