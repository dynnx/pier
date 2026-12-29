import { useEffect, useMemo, useState } from "react";
import { adultContentHidden } from "@/lib/addons-store/adult-filter";
import {
  browseItems,
  freeKey,
  isAnyLanguage,
  itemsOfList,
  type BrowseItem,
  type BrowseLibrary,
} from "@/lib/addons-store/browse";
import type { AddonCover, AddonFamily } from "@/lib/addons-store/link-kind";
import {
  FREE_LIBRARIES,
  removeFreeLibrary,
  type FreeLibraryKind,
} from "@/lib/ebook/free-libraries";
import { listEBookSources, subscribeEBookSources } from "@/lib/ebook/sources";
import { useT, useUiLanguage } from "@/lib/i18n";
import { listMangaSources, setActiveMangaSource, sourceIconUrl } from "@/lib/manga/sources";
import { useInstalledSites } from "@/lib/video-sites/sites";
import type { View } from "@/lib/view";
import type { PluginItem, RepoItem } from "@/views/plugins/studio/shared";
import { languageNames } from "@/views/settings/plugins-panel/bits";
import type { AddonRow } from "../studio/installed";
import type { T } from "../studio/words";
import { useAdding } from "./actions";

/** Something the person has, as the shelf and the panel show it. */
export type Mine = {
  key: string;
  name: string;
  icon?: string | null;
  about?: string;
  by?: string;
  version?: string;
  langs: string[];
  covers: AddonCover[];
  family: AddonFamily;
  on: boolean;
  locked?: boolean;
  /** Why it doesn't work right now. */
  note?: string | null;
  at: number;
  hosts?: string[];
  list?: { url: string; name: string };
  newVersion?: string;
  setOn?: (on: boolean) => unknown;
  settings?: () => void;
  update?: () => Promise<unknown>;
  remove: () => Promise<unknown>;
  /** The page it is used on, for the kinds that have one. */
  open?: { view: View; first?: () => void };
};

function aboutLibrary(t: T, kind: FreeLibraryKind): string {
  switch (kind) {
    case "gutendex":
      return t("Free books, most of them older than 95 years.");
    case "archive":
      return t("Old books, scanned from the library shelf.");
    case "openlibrary":
      return t("Old editions, read as Internet Archive scanned them.");
    case "unglue":
      return t("Newer books, free under an open license.");
  }
}

/** The free libraries Pier comes with, and which of them are in use. */
function useLibraries(): BrowseLibrary[] {
  const t = useT();
  const [, redraw] = useState(0);
  useEffect(() => {
    const stop = subscribeEBookSources(() => redraw((n) => n + 1));
    return () => void stop();
  }, []);
  const added = new Set(listEBookSources().map((source) => source.kind as string));
  return FREE_LIBRARIES.map(({ kind, name }) => ({
    kind,
    name,
    about: aboutLibrary(t, kind),
    added: added.has(kind),
  }));
}

/** Everything the person has that isn't a Stremio add-on, newest first. */
function useMine(
  rows: AddonRow[],
  plugins: PluginItem[],
  libraries: BrowseLibrary[],
  added: ReadonlyMap<string, number>,
): Mine[] {
  const sites = useInstalledSites();
  const byKey = new Map(plugins.map((item) => [`${item.adapter.kind}|${item.plugin.id}`, item]));
  const mine = rows
    .filter((row) => row.family !== "stremio")
    .map((row): Mine => {
      const cut = row.key.indexOf("|");
      const type = row.key.slice(0, cut);
      const id = row.key.slice(cut + 1);
      const base = {
        key: row.key,
        name: row.name,
        about: row.about,
        by: row.by,
        langs: row.langs ?? [],
        covers: row.covers,
        family: row.family,
        on: row.on,
        locked: row.locked,
        note: row.note,
        setOn: row.setOn,
        settings: row.settings,
        update: row.update,
        remove: row.remove,
      };
      if (type === "site") {
        const site = sites.find((one) => one.id === id);
        return {
          ...base,
          icon: site?.config.icon,
          about: site?.config.description || undefined,
          by: site?.config.author || undefined,
          at: site?.addedAt ?? 0,
          open: { view: "video-sites" },
        };
      }
      const manga = {
        view: "manga" as const,
        first: () => setActiveMangaSource(id),
      };
      if (type === "source") {
        const source = listMangaSources().find((one) => one.id === id);
        return {
          ...base,
          icon: source && sourceIconUrl(source),
          at: added.get(row.key) ?? 0,
          open: manga,
        };
      }
      const plugin = byKey.get(row.key)?.plugin;
      return {
        ...base,
        icon: plugin?.icon,
        version: plugin?.version,
        newVersion: plugin?.updateVersion ?? undefined,
        at: plugin?.installedAt ?? 0,
        hosts: plugin?.hosts,
        list: plugin?.repoUrl ? { url: plugin.repoUrl, name: plugin.repoName } : undefined,
        open: type === "manga" ? manga : type === "ebook" ? { view: "ebook" } : undefined,
      };
    });
  const free = libraries
    .filter((library) => library.added)
    .map((library): Mine => {
      const key = freeKey(library.kind);
      return {
        key,
        name: library.name,
        about: library.about,
        langs: ["all"],
        covers: ["books"],
        family: "harbor",
        on: true,
        at: added.get(key) ?? 0,
        remove: async () => removeFreeLibrary(library.kind),
        open: { view: "ebook" },
      };
    });
  return [...mine, ...free]
    .map((one, order) => ({ one, order }))
    .sort((a, b) => b.one.at - a.one.at || a.order - b.order)
    .map(({ one }) => one);
}

/** One add-on on the page: what a list says about it, what the person has of it, or both. */
export type Thing = { key: string; item?: BrowseItem; mine?: Mine };

export function languageLine(t: T, ui: string, langs: string[]): string {
  const codes = [...new Set(langs)];
  if (codes.some(isAnyLanguage)) return t("All languages");
  return codes.length > 3 ? t("Many languages") : languageNames(codes, ui, t("All languages"));
}

export type Things = {
  /** Everything there is to add, each once. */
  all: Thing[];
  /** What the person has, newest first. */
  mine: Mine[];
  /** All of one list, as the list has it. */
  inList: (url: string) => Thing[];
  /** One of them, by its own key or by the key of its row under Installed. */
  find: (key: string) => Thing | null;
};

/** All add-ons but Stremio's: those in the lists, Pier's own, and the ones the person has. */
export function useThings(rows: AddonRow[], plugins: PluginItem[], repos: RepoItem[]): Things {
  const ui = useUiLanguage();
  const { added } = useAdding();
  const libraries = useLibraries();
  const mine = useMine(rows, plugins, libraries, added);
  const adult = !adultContentHidden();
  const lists = useMemo(
    () => repos.map(({ repo, adapter }) => ({ kind: adapter.kind, repo })),
    [repos],
  );
  const byKey = new Map(mine.map((one) => [one.key, one]));
  const thingOf = (item: BrowseItem): Thing => ({
    key: item.key,
    item,
    mine: item.rowKey ? byKey.get(item.rowKey) : undefined,
  });
  const all = browseItems(libraries, lists, { adult, language: ui }).map(thingOf);
  const inList = (url: string): Thing[] =>
    lists
      .filter((one) => one.repo.url === url)
      .flatMap((one) => itemsOfList(one, adult).map(thingOf));
  return {
    all,
    mine,
    inList,
    find: (key) => {
      const known = all.find((one) => one.key === key || one.mine?.key === key);
      if (known) return known;
      for (const { repo } of lists) {
        const one = inList(repo.url).find((thing) => thing.key === key);
        if (one) return one;
      }
      const own = byKey.get(key);
      return own ? { key, mine: own } : null;
    },
  };
}

/** The error to show for it. Once it is here, a failed "Add" of before no longer counts. */
export function errorOf(thing: Thing, errors: ReadonlyMap<string, unknown>): unknown {
  if (thing.mine) return errors.get(thing.mine.key);
  return thing.item?.installed ? undefined : errors.get(thing.key);
}

/** Others for the same thing as this one, those in the same language first. */
export function alikeOf(thing: Thing, all: Thing[], count = 3): Thing[] {
  const of = thing.item ?? thing.mine;
  const cover = of?.covers[0];
  if (!of || !cover) return [];
  const langs = new Set(of.langs);
  const near = ({ item }: Thing) =>
    (item!.covers[0] === cover ? 2 : 0) + (item!.langs.some((one) => langs.has(one)) ? 1 : 0);
  return all
    .filter(
      (one) =>
        one.key !== thing.key && one.item!.name !== of.name && one.item!.covers.includes(cover),
    )
    .map((one, at) => ({ one, at, near: near(one) }))
    .sort((a, b) => b.near - a.near || a.at - b.at)
    .slice(0, count)
    .map(({ one }) => one);
}
