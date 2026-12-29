import type { MusicCollectionEntry } from "./library-collections";
import type { MusicCatalogItem, MusicCatalogRow, MusicPlaylistRef } from "./types";

export type SideFilter = "all" | "playlists" | "albums" | "artists";
export type SideEntry = {
  key: string;
  kind: "liked" | "recent" | "playlist" | "album" | "artist";
  name: string;
  note: string;
  artwork: string[];
  service?: string;
  item?: MusicCatalogItem;
  entry?: MusicCollectionEntry;
  /** Opens the songs saved in this service. */
  saved?: boolean;
};

const coversOf = (artwork: string | string[] | null | undefined) =>
  (Array.isArray(artwork) ? artwork : [artwork]).filter((art): art is string => !!art);

/** One list from every source: pinned first, then playlists, then what is saved in the services. */
export function sideEntries({
  pinned,
  own,
  spotify,
  rows,
  words,
}: {
  pinned: SideEntry[];
  own: MusicCollectionEntry[];
  spotify: MusicPlaylistRef[];
  rows: MusicCatalogRow[];
  words: { playlist: string; album: string; artist: string };
}): SideEntry[] {
  const out = [...pinned];
  const seen = new Set<string>();
  const add = (entry: SideEntry) => {
    if (seen.has(entry.key)) return;
    seen.add(entry.key);
    out.push(entry);
  };
  for (const entry of own)
    add({
      key: entry.key,
      kind: "playlist",
      name: entry.name,
      note: [words.playlist, entry.count].filter(Boolean).join(" · "),
      artwork: entry.artwork,
      entry,
    });
  const catalog = (item: MusicCatalogItem) => {
    if (item.kind !== "playlist" && item.kind !== "album" && item.kind !== "artist") return;
    const name = item.kind === "album" ? item.title : item.name;
    const by =
      item.kind === "album" ? item.artist : item.kind === "playlist" ? item.subtitle : undefined;
    add({
      key: `${item.kind}:${item.connectorId}:${item.id}`,
      kind: item.kind,
      name,
      note: [words[item.kind], by].filter(Boolean).join(" · "),
      artwork: coversOf(item.artwork),
      service: item.connectorId,
      item,
    });
  };
  for (const playlist of spotify) catalog({ ...playlist, kind: "playlist" });
  for (const row of rows) row.items.forEach(catalog);
  return out;
}

export function filterSideEntries(entries: SideEntry[], filter: SideFilter, query: string) {
  const wanted = query.trim().toLocaleLowerCase();
  return entries.filter(
    (entry) =>
      (filter === "all" ||
        entry.kind === filter.slice(0, -1) ||
        (filter === "playlists" && entry.kind === "liked")) &&
      (!wanted || `${entry.name} ${entry.note}`.toLocaleLowerCase().includes(wanted)),
  );
}
