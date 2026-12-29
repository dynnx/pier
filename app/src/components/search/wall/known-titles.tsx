import {
  createContext,
  useContext,
  useEffect,
  useMemo,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from "react";
import { adultContentHidden, isAdultAnime, isAdultText } from "@/lib/addons-store/adult-filter";
import { metaLooksAnime } from "@/lib/anime-detect";
import type { Meta } from "@/lib/cinemeta";
import { useContinueWatching } from "@/lib/continue-watching";
import { useSavedBooks } from "@/lib/ebook/saved-books";
import { useInstallFeatures } from "@/lib/features/install";
import { loadedTitles } from "@/lib/loaded-titles";
import { localEntryToMeta, useLocalLibrary } from "@/lib/local-library";
import { useMangaProgressList } from "@/lib/manga-progress";
import { useOffline } from "@/lib/offline-mode";
import { useParental } from "@/lib/parental";
import { useProfiles } from "@/lib/profiles";
import { wallPool, type WallTitle } from "@/lib/search-wall";
import { useSettings } from "@/lib/settings";
import { titleArt } from "@/lib/title-art";
import { readLocalEntries, subscribeWatchlist } from "@/lib/watchlist";
import { trendingNow } from "../empty-state";

export type KnownTitles = {
  /** Everything for the wall and for "Did you mean", the person's own titles first. */
  pool: WallTitle[];
  /** Only what is theirs: watching, on the list, on this computer, reading. */
  own: WallTitle[];
  /** Every source has answered, or was given up on. */
  settled: boolean;
  offline: boolean;
};

const Known = createContext<KnownTitles>({ pool: [], own: [], settled: true, offline: false });
export const useKnownTitles = () => useContext(Known);

const fromMeta = (meta: Meta, from?: WallTitle["from"]): WallTitle => ({
  id: meta.id,
  kind: "title",
  name: meta.name,
  poster: titleArt(meta.id, "poster") ?? meta.poster,
  // A poster given as the background would be cut to a strip.
  wide:
    titleArt(meta.id, "backdrop") ??
    (meta.background !== meta.poster ? (meta.background ?? undefined) : undefined),
  meta,
  from,
});

let listCopy: ReturnType<typeof readLocalEntries> = [];
/** The same array until the list changes, as useSyncExternalStore needs. */
function listNow() {
  const next = readLocalEntries();
  if (next.length !== listCopy.length || next.some((one, i) => one.id !== listCopy[i].id))
    listCopy = next;
  return listCopy;
}

/** Collects the titles Pier already has. The only request is the one for what is popular today. */
export function KnownTitlesProvider({ children }: { children: ReactNode }) {
  const { settings } = useSettings();
  const { activeProfile } = useProfiles();
  const { hiddenTabs, locked } = useParental();
  const features = useInstallFeatures();
  const offline = useOffline();
  const watching = useContinueWatching(undefined, 24);
  const list = useSyncExternalStore(subscribeWatchlist, listNow);
  const local = useLocalLibrary();
  const reading = useMangaProgressList();
  const books = useSavedBooks();
  const [trending, setTrending] = useState<Meta[]>([]);
  const [settled, setSettled] = useState(false);
  const home = useMemo(() => loadedTitles(activeProfile?.id ?? ""), [activeProfile?.id]);

  useEffect(() => {
    let alive = true;
    const done = () => alive && setSettled(true);
    // A slow answer may still fill an empty place later.
    const timer = window.setTimeout(done, offline ? 0 : 1500);
    if (!offline)
      void trendingNow(settings.tmdbKey)
        .then((found) => alive && setTrending(found.slice(0, 30)))
        .catch(() => {})
        .finally(() => window.setTimeout(done, 150));
    return () => {
      alive = false;
      window.clearTimeout(timer);
    };
  }, [settings.tmdbKey, offline]);

  const noAnime = hiddenTabs.anime || settings.hideContent.anime;
  const noManga = !features.manga || !settings.mangaEnabled || (locked && hiddenTabs.manga);
  const noMine = locked && hiddenTabs.library;
  const noAdult = adultContentHidden();
  const known = useMemo((): KnownTitles => {
    const allowed = (one: WallTitle) => {
      if (one.kind === "manga" && noManga) return false;
      if (one.kind === "book" && !features.ebook) return false;
      const meta = one.meta;
      if (noAnime && meta && ((meta.type as string) === "anime" || metaLooksAnime(meta)))
        return false;
      if (locked && meta && hiddenTabs[meta.type === "movie" ? "movies" : "shows"]) return false;
      return !(noAdult && (meta?.adult || isAdultText(one.name) || (meta && isAdultAnime(meta))));
    };
    const mine: WallTitle[][] = noMine
      ? []
      : [
          watching.map((one) => ({
            ...fromMeta(
              {
                id: one.id,
                type: one.type,
                name: one.name,
                poster: one.poster,
                background: one.background,
              },
              "continue",
            ),
            ids: one.altIds,
            next:
              one.season != null && one.episode != null
                ? { season: one.season, episode: one.episode }
                : undefined,
          })),
          list.map((one) => ({
            ...fromMeta(one as Meta, "list"),
            ids: one.imdbId ? [one.imdbId] : undefined,
          })),
          local.flatMap((one) => {
            const meta = localEntryToMeta(one);
            if (!meta) return [];
            const ids = one.imdbId ? [one.imdbId] : undefined;
            return [
              { ...fromMeta({ ...meta, releaseInfo: one.year ? String(one.year) : undefined }, "computer"), ids },
            ];
          }),
          reading.map((one) => ({
            id: one.id,
            kind: "manga" as const,
            name: one.title,
            poster: one.cover,
            from: "reading" as const,
          })),
          books.map(({ id, book }) => ({
            id,
            kind: "book" as const,
            name: book.title,
            poster: book.cover,
            from: "book" as const,
          })),
        ];
    const own = wallPool(mine, allowed);
    return {
      own,
      pool: wallPool([own, (offline ? [] : [...home, ...trending]).map((meta) => fromMeta(meta))], allowed, true),
      settled,
      offline,
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    watching,
    list,
    local,
    reading,
    books,
    home,
    trending,
    settled,
    offline,
    noAnime,
    noManga,
    noMine,
    noAdult,
    locked,
    hiddenTabs,
    features.ebook,
  ]);
  return <Known.Provider value={known}>{children}</Known.Provider>;
}

/** Online titles for a missing wide picture are never asked for: the poster is used instead. */
export const wallPicture = (one: WallTitle, wide: boolean) =>
  wide ? (one.wide ?? one.poster) : (one.poster ?? one.wide);
