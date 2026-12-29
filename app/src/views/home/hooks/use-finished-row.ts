import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { useHideAnimeRows } from "@/lib/anime-hide";
import { isCardAnimeId } from "@/lib/card-anime";
import type { Meta } from "@/lib/cinemeta";
import { isCwDismissed } from "@/lib/cw-dismiss";
import { useInstallFeatures } from "@/lib/features/install";
import { buildExclusionSets, isExcluded } from "@/lib/feed/exclude";
import { getDownvotedIds, subscribePrefs } from "@/lib/feed/preferences";
import { isQueueItemHidden } from "@/lib/feed/skipped";
import { FINISHED_ROW } from "@/lib/home-defaults";
import {
  finishedThings,
  leftToRead,
  leftToWatch,
  type FinishedInput,
  type FinishedThing,
} from "@/lib/home-finished";
import type { NextUp } from "@/lib/home-next-up";
import { useT } from "@/lib/i18n";
import {
  manualWatchedLibraryItems,
  manualWatchedVersion,
  subscribeManualWatched,
} from "@/lib/manual-watched";
import { useAnilistMangaLists } from "@/lib/manga/use-manga-catalogue";
import { comicForSure } from "@/lib/manga/sources";
import { useMangaProgressList } from "@/lib/manga-progress";
import { isMovieWatchedLocal, useMovieWatchedIds } from "@/lib/movie-watched";
import { useTabLocked } from "@/lib/parental";
import { playbackEntries } from "@/lib/playback-history";
import { useProfiles } from "@/lib/profiles";
import { useSettings } from "@/lib/settings";
import type { LibraryItem } from "@/lib/stremio";
import { isWatchedFlagged, useWatchedFlagIds } from "@/lib/watched-flag";
import type { HomeRow } from "../home-types";
import { useEBookResumes } from "./use-ebook-resumes";

const FEWEST = 4;
/** How many finished things are looked up until one has enough to go with it. */
const TRIED = 8;
/** How many shows are checked for being finished. Most of them are still being followed. */
const CHECKED = 8;
/** "Because you watched" waits this long at most to hear which title this row took. */
const SETTLE_MS = 4_000;

const dislikedKey = () => [...getDownvotedIds()].sort().join("\n");

type Found = { thing: FinishedThing; next: NextUp; pid: string };

/**
 * "Because you finished ...": what to watch or read after the last thing that was really
 * finished. `listed` keeps the row in "Customize home", empty; only `wanted` looks anything up.
 */
export function useFinishedRow(
  library: LibraryItem[],
  cwItems: LibraryItem[],
  {
    listed,
    wanted,
    active,
    watched,
  }: { listed: boolean; wanted: boolean; active: boolean; watched: (meta: Meta) => boolean },
): { row: HomeRow[]; taken: FinishedThing | null; settled: boolean; answered: boolean } {
  const t = useT();
  const { settings } = useSettings();
  const { tmdbKey, hideContent } = settings;
  const pid = useProfiles().activeId ?? "default";
  const manga = !useTabLocked("manga");
  const anime = !useTabLocked("anime") && !hideContent.anime;
  const books = useInstallFeatures().ebook;
  const progress = useMangaProgressList();
  const resumes = useEBookResumes(pid);
  const { groups } = useAnilistMangaLists();
  const ticks = useSyncExternalStore(subscribeManualWatched, manualWatchedVersion, () => 0);
  const disliked = useSyncExternalStore(subscribePrefs, dislikedKey, dislikedKey);
  const films = useMovieWatchedIds();
  const flags = useWatchedFlagIds();

  const things = useMemo(() => {
    if (!wanted) return [];
    const input: FinishedInput = {
      library: library.filter((item) => !isCwDismissed(item)),
      watching: cwItems,
      ticked: manualWatchedLibraryItems().filter((item) => !isCwDismissed(item)),
      played: playbackEntries()
        .filter((entry) => entry.movie)
        .map(({ metaId: id, title, parsedTitle, savedAt: at }) => ({
          id,
          at,
          name: title ?? parsedTitle ?? "",
          watched: isMovieWatchedLocal(id) || isWatchedFlagged(id),
        })),
      manga: manga ? progress.filter(({ id, sourceId }) => !comicForSure(id, sourceId)) : [],
      books: books ? resumes : [],
      disliked: new Set(disliked ? disliked.split("\n") : []),
      now: Date.now(),
    };
    let shows = 0;
    return finishedThings(input)
      .filter((thing) => anime || !(thing.anime || isCardAnimeId(thing.id)))
      .filter(({ kind }) => kind !== "show" || ++shows <= CHECKED)
      .slice(0, TRIED + CHECKED);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    ...[wanted, library, cwItems, manga, anime, books, progress, resumes, disliked],
    ...[ticks, films, flags, pid],
  ]);

  const picked = useMemo(() => {
    const known = [
      ...progress.map(({ id, title }) => ({ id, name: title })),
      ...resumes.map(({ ebook }) => ({ id: ebook.id, name: ebook.title })),
      ...groups
        .filter((group) => group.status !== "PLANNING")
        .flatMap(({ entries }) => entries)
        .map(({ media }) => ({
          id: `al::${media.id}`,
          name: media.title.userPreferred ?? media.title.romaji ?? "",
        })),
    ];
    return ({ thing, next }: Pick<Found, "thing" | "next">) => {
      const sets = buildExclusionSets();
      const leaveOut = (meta: Meta) =>
        meta.id === thing.id ||
        (!anime && isCardAnimeId(meta.id)) ||
        isExcluded(meta, sets) ||
        isQueueItemHidden(meta.id) ||
        watched(meta);
      return {
        metas: leftToWatch(next.watch, [...cwItems, ...library], leaveOut),
        reads: leftToRead(
          next.reads.filter(({ kind }) => (kind === "manga" ? manga : books)),
          thing.kind === "manga" || thing.kind === "book" ? [...known, thing] : known,
        ),
      };
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cwItems, library, progress, resumes, groups, manga, anime, books, watched, disliked]);
  const pick = useRef(picked);
  pick.current = picked;

  const [last, setFound] = useState<Found | null>(null);
  // Another profile must not see what the one before finished, not even while its own loads.
  const found = last?.pid === pid ? last : null;
  const thingsKey = [
    ...[pid, wanted],
    ...things.map((thing) => `${thing.kind}|${thing.id}|${thing.at}`),
  ].join("\n");
  const [settledFor, setSettledFor] = useState("");
  const [answeredFor, setAnsweredFor] = useState("");
  const shown = useMemo(() => (found ? picked(found) : null), [found, picked]);
  // Nothing there may be a lost connection, so opening Home again asks again.
  const kept = !!shown && shown.metas.length + shown.reads.length >= FEWEST;
  const asked = kept ? "found" : active;
  useEffect(() => {
    if (!wanted) {
      setFound(null);
      setSettledFor(thingsKey);
      setAnsweredFor(thingsKey);
      return;
    }
    if (!asked) return;
    let alive = true;
    const timer = setTimeout(() => alive && setSettledFor(thingsKey), SETTLE_MS);
    void (async () => {
      const { nextUp, showFinished } = await import("@/lib/home-next-up");
      for (const thing of things) {
        if (!alive) return;
        if (thing.kind === "show" && !(await showFinished(thing, tmdbKey))) continue;
        const next = await nextUp(thing, { tmdbKey, anime, manga, books });
        if (!alive) return;
        const { metas, reads } = pick.current({ thing, next });
        if (metas.length + reads.length < FEWEST) continue;
        setFound({ thing, next, pid });
        setSettledFor(thingsKey);
        setAnsweredFor(thingsKey);
        return;
      }
      if (!alive) return;
      setFound(null);
      setSettledFor(thingsKey);
      setAnsweredFor(thingsKey);
    })();
    return () => {
      alive = false;
      clearTimeout(timer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [wanted, thingsKey, tmdbKey, anime, manga, books, asked]);

  const pool = useMemo(() => [{ metas: shown?.metas ?? [] }], [shown]);
  const metas = useHideAnimeRows(pool)[0]?.metas;
  const row = useMemo<HomeRow[]>(() => {
    if (!listed) return [];
    const reads = shown?.reads ?? [];
    const enough = (metas?.length ?? 0) + reads.length >= FEWEST;
    return [
      {
        key: FINISHED_ROW,
        type: "movie",
        name:
          found && enough
            ? t("studioHome.becauseYouFinished", { title: found.thing.name })
            : "Because you finished it",
        metas: (enough && metas) || [],
        reads: enough ? reads : [],
        readFirst: found?.thing.kind === "manga" || found?.thing.kind === "book",
        page: 1,
        hasMore: false,
        noDedup: true,
      },
    ];
  }, [listed, found, shown, metas, t]);
  return {
    row,
    taken: found?.thing ?? null,
    settled: settledFor === thingsKey,
    /** Not only waited for long enough. */
    answered: answeredFor === thingsKey,
  };
}
