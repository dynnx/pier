import { bookName } from "@/lib/tv-link/book-names";
import type { EBook } from "./api";
import { LNREADER_PREFIX } from "./lnreader-prefix";
import { freeLibraryId, CATALOGS } from "./sources";
import { GUTENDEX_NAME } from "./gutendex";

// A book's own id here, and the name every app knows it by in the sync files.

const LIBRARIES = {
  gutenberg: { kind: "gutendex", name: GUTENDEX_NAME },
  archive: { kind: "archive", name: CATALOGS.archive.name },
  unglue: { kind: "unglue", name: CATALOGS.unglue.name },
} as const;

function routeOf(id: string): { provider: string; item: string } | null {
  const [head, provider, item, ...more] = id.split(":");
  if (head !== "source" || !provider || !item || more.length > 0) return null;
  try {
    return { provider: decodeURIComponent(provider), item: decodeURIComponent(item) };
  } catch {
    return null;
  }
}

/** The shared name of a book, or null when it stays on this device. */
export function sharedBookName(ebook: Pick<EBook, "id" | "openLibraryWork">): string | null {
  const { id } = ebook;
  if (id.startsWith("anilist:")) return bookName("anilist", id.slice(8));
  if (id.startsWith("openlibrary:")) return bookName("openlibrary", id.slice(12));
  const route = routeOf(id);
  if (!route) return null;
  const { provider, item } = route;
  for (const [from, { kind }] of Object.entries(LIBRARIES))
    if (provider === freeLibraryId(kind)) return bookName(from, item);
  if (provider === freeLibraryId("openlibrary"))
    return ebook.openLibraryWork ? bookName("openlibrary", ebook.openLibraryWork) : null;
  if (provider.startsWith(LNREADER_PREFIX))
    return bookName("ln", item, provider.slice(LNREADER_PREFIX.length));
  return null;
}

const sourceBook = (
  provider: string,
  item: string,
): Pick<EBook, "id" | "source" | "providerId" | "sourceItemId"> => ({
  id: `source:${encodeURIComponent(provider)}:${encodeURIComponent(item)}`,
  source: "source",
  providerId: provider,
  sourceItemId: item,
});

/** A book another device saved, as this one keeps it, or null for a name it can't use. */
export function bookFromSharedName(name: string, title: string, author: string): EBook | null {
  const [from, first, ...rest] = name.split(":");
  const plugin = from === "ln" ? first : "";
  const item = from === "ln" ? rest.join(":") : [first, ...rest].join(":");
  if (!title || !first || bookName(from, item, plugin) !== name) return null;
  const about = { title, authors: author ? [author] : [], description: "", genres: [] };
  if (from === "anilist") return { id: name, source: "anilist", anilistId: Number(item), ...about };
  if (from === "openlibrary")
    return { id: name, source: "openlibrary", openLibraryId: item, ...about };
  if (from === "ln")
    return { ...sourceBook(LNREADER_PREFIX + plugin, item), providerName: plugin, ...about };
  const library = LIBRARIES[from as keyof typeof LIBRARIES];
  if (!library) return null;
  const cover = {
    gutenberg: `https://www.gutenberg.org/cache/epub/${item}/pg${item}.cover.medium.jpg`,
    archive: `${CATALOGS.archive.base}/services/img/${encodeURIComponent(item)}`,
    unglue: undefined,
  }[from as keyof typeof LIBRARIES];
  return {
    ...sourceBook(freeLibraryId(library.kind), item),
    providerName: library.name,
    ...about,
    ...(cover && { cover }),
  };
}
