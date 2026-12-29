import { useSyncExternalStore } from "react";
import type { ArtTarget } from "@/lib/title-art-sources";

/** Which title's pictures are being chosen. One dialog for the whole app shows it. */
let open: ArtTarget | null = null;
const listeners = new Set<() => void>();

export function openTitleArt(target: ArtTarget | null): void {
  open = target;
  listeners.forEach((listener) => listener());
}

export const useOpenTitleArt = (): ArtTarget | null =>
  useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    () => open,
    () => null,
  );

type TitleLike = {
  id: string;
  type?: string;
  name?: string;
  poster?: string;
  background?: string;
  logo?: string;
};

const ANIME_ID = /^(kitsu|mal|anilist|anidb|simkl):/;

/** Films, shows and anime. Nothing for a channel, a game or anything else with a card. */
export function videoArtTarget(
  meta: TitleLike,
  more: Pick<ArtTarget, "imdbId" | "tmdbId" | "seasons"> = {},
): ArtTarget | null {
  if (!meta.id || !["movie", "series", "tv", "anime"].includes(meta.type ?? "")) return null;
  const others = ANIME_ID.test(meta.id) ? [] : [more.imdbId, more.tmdbId];
  return {
    ...more,
    id: meta.id,
    ids: [...new Set([meta.id, ...others].filter((id): id is string => !!id))],
    kind:
      meta.type === "movie"
        ? "movie"
        : ANIME_ID.test(meta.id) || meta.type === "anime"
          ? "anime"
          : "series",
    title: meta.name ?? "",
    original: { poster: meta.poster, backdrop: meta.background, logo: meta.logo },
  };
}

export const mangaArtTarget = (
  manga: { title: string; cover?: string },
  ...ids: (string | undefined)[]
): ArtTarget => {
  // A bare number says nothing about whose it is, so it is no name to keep a choice under.
  const names = [...new Set(ids.filter((id): id is string => !!id && !/^\d+$/.test(id)))];
  return {
    id: names[0] ?? "",
    ids: names,
    kind: "manga",
    title: manga.title,
    original: { poster: manga.cover },
  };
};

export const bookArtTarget = (book: {
  id: string;
  title: string;
  cover?: string;
  banner?: string;
  openLibraryId?: string;
  openLibraryWork?: string;
}): ArtTarget => ({
  id: `ebook:${book.id}`,
  ids: [`ebook:${book.id}`],
  kind: "book",
  title: book.title,
  original: { poster: book.cover, backdrop: book.banner },
  work: [book.openLibraryId, book.openLibraryWork]
    .map((id) => id?.split("/").pop())
    .find((id) => /^OL\d+W$/.test(id ?? "")),
});
