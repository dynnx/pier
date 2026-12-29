import { activeProfileId } from "@/lib/active-profile-id";
import { ebookLibrary } from "@/lib/ebook/library";
import { listMangaProgress } from "@/lib/manga-progress";
import { readLocalEntries } from "@/lib/watchlist";
import { wallOf } from "./wall";

/** What the open profile keeps: films and shows, manga it reads, and books. */
export function libraryWall(): string[] {
  return wallOf([
    ...readLocalEntries(),
    ...listMangaProgress(activeProfileId()).map(({ id, cover }) => ({
      id,
      poster: cover,
    })),
    ...ebookLibrary().map(({ id, cover }) => ({ id: `ebook:${id}`, poster: cover })),
  ]);
}
