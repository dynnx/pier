import { installFromUrl, loadInstalled, uninstallAddon } from "@/lib/addon-store";
import {
  addFreeLibrary,
  removeFreeLibrary,
  type FreeLibraryKind,
} from "@/lib/ebook/free-libraries";
import { listEBookSources } from "@/lib/ebook/sources";
import { kindFor, loadPluginKinds, type PluginKind } from "@/lib/plugins";
import { sameListAddress } from "@/lib/plugins/same-list";

/**
 * What Browse recommends. Only what is clearly legal and looked after: Stremio's own add-ons,
 * Pier's own repository and free libraries. Never a source of streams or torrents. Cinemeta and
 * OpenSubtitles are not here because Pier uses both by itself.
 */
export type Recommended = {
  id: string;
  name: string;
  by: string;
  about: string;
  /** Whose drawn mark stands beside it, when not its own. */
  mark?: string;
} & (
  | { what: "repo"; kind: PluginKind; url: string }
  | { what: "addon"; url: string; addonId: string }
  | { what: "library"; kind: FreeLibraryKind }
);

export const RECOMMENDED: Recommended[] = [
  {
    id: "pier-books",
    what: "repo",
    kind: "ebook",
    url: "https://raw.githubusercontent.com/dynnx/pier-extensions/HEAD/examples/gutenberg/index.json",
    name: "Pier example books",
    by: "DYNNX",
    about: "Project Gutenberg, with over 70,000 free books.",
    mark: "Project Gutenberg",
  },
  {
    id: "watchhub",
    what: "addon",
    url: "https://watchhub.strem.io/manifest.json",
    addonId: "org.stremio.watchhub",
    name: "WatchHub",
    by: "Stremio",
    about: "Shows which streaming services have a film or show.",
  },
  {
    id: "archive",
    what: "library",
    kind: "archive",
    name: "Internet Archive",
    by: "Internet Archive",
    about: "Old books, scanned from the library shelf.",
  },
  {
    id: "openlibrary",
    what: "library",
    kind: "openlibrary",
    name: "Open Library",
    by: "Internet Archive",
    about: "Old editions, read as Internet Archive scanned them.",
  },
  {
    id: "unglue",
    what: "library",
    kind: "unglue",
    name: "Unglue.it",
    by: "Free Ebook Foundation",
    about: "Newer books, free under an open license.",
  },
];

/** Whether the person has it already, in whichever way it came. */
export function hasRecommended(one: Recommended, installedIds?: ReadonlySet<string>): boolean {
  if (one.what === "library") return listEBookSources().some((source) => source.kind === one.kind);
  if (one.what === "repo")
    return kindFor(one.kind)
      .repos()
      .some((repo) => sameListAddress(repo.url, one.url));
  const held = loadInstalled().find((addon) => addon.transportUrl === one.url);
  return !!held || !!installedIds?.has(one.addonId);
}

/** Adds one and says how to take exactly that back, or null when it was there already. */
export async function addRecommended(one: Recommended): Promise<(() => Promise<void>) | null> {
  if (one.what === "library") {
    if (hasRecommended(one)) return null;
    if (!addFreeLibrary(one.kind)) throw new Error("full");
    return async () => removeFreeLibrary(one.kind);
  }
  if (one.what === "addon") {
    // One with the same name from another address is theirs, set up their way.
    if (hasRecommended(one, new Set(loadInstalled().map((addon) => addon.id)))) return null;
    const { addon } = await installFromUrl(one.url);
    addonsChanged(addon.manifest.id, true);
    return async () => {
      await uninstallAddon(addon.manifest.id, one.url);
      addonsChanged(addon.manifest.id, false);
    };
  }
  const kind = kindFor(one.kind);
  await loadPluginKinds();
  if (hasRecommended(one)) return null;
  const repo = await kind.addRepo(one.url);
  const mine: string[] = [];
  const undo = async () => {
    for (const id of mine)
      if (kind.plugins().some((plugin) => plugin.id === id)) await kind.uninstall(id);
    await kind.removeRepo(one.url);
  };
  try {
    if (!repo.entries.length) throw new Error(repo.error ?? "no-answer");
    // A list with one add-on in it was asked for because of that add-on.
    const only = repo.entries.length === 1 ? repo.entries[0]! : null;
    if (only && !only.installed) {
      await kind.install(repo.url, only.id);
      mine.push(only.id);
    }
  } catch (error) {
    await undo().catch(() => undefined);
    throw error;
  }
  return undo;
}

function addonsChanged(id: string, installed: boolean): void {
  window.dispatchEvent(new CustomEvent("harbor:addons-changed", { detail: { id, installed } }));
}
