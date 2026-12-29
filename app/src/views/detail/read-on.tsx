import { BookOpen } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useParental } from "@/lib/parental";
import { fetchAnilistMediaDetails } from "@/lib/anilist/media-details";
import { knownRelations } from "@/lib/anilist/relations";
import { useInstallFeatures } from "@/lib/features/install";
import { useT } from "@/lib/i18n";
import {
  listMangaProgress,
  subscribeMangaProgress,
  type MangaProgressEntry,
} from "@/lib/manga-progress";
import { resolveAnilistId, resolveAnimeSourceReading } from "@/lib/manga/anime-adaptation";
import { carryChapter } from "@/lib/manga/carried-chapter";
import { mangaUpdatesFor } from "@/lib/manga/mangaupdates";
import { setMangaReadIntent } from "@/lib/manga/read-intent";
import { chapterAfterSeason, seasonOf } from "@/lib/manga/read-on";
import { linkedIds, placesFor } from "@/lib/manga/reading-links";
import { useActiveKid, useProfiles } from "@/lib/profiles";
import { isFranchiseExtra, type FranchiseEntry } from "@/lib/providers/anime-detail";
import { useSettings } from "@/lib/settings";
import { useViewActions } from "@/lib/view";
import { openUrl } from "@/lib/window";
import { ToolButton } from "./anime-source/tool-line";

type Book = { anilistId: number; title: string; relation: string; poster?: string };
type After = { chapter: number; url: string };

export type ReadOn = { after: After | null; finished: boolean; open: () => void };

export const readingPlaces = (book: Book, profile: string | null) =>
  placesFor(
    {
      key: `a:${book.anilistId}`,
      id: book.anilistId,
      title: book.title,
      altTitles: [],
      genres: [],
    },
    listMangaProgress(profile ?? ""),
  );

/** Told a second time by another anime, or nobody can say: MangaUpdates may mean the other one. */
async function toldAgain(part: FranchiseEntry): Promise<boolean> {
  const id = await resolveAnilistId(part.meta.id);
  if (id === null) return true;
  // The season list has mostly asked this already.
  const known = knownRelations(id);
  if (known) return known.some((other) => other.relationType === "ALTERNATIVE");
  const details = await fetchAnilistMediaDetails(id);
  return !details || details.relatedAnime.some((other) => other.relation === "Alternative");
}

async function chapterAfter(
  book: Book,
  entry: FranchiseEntry,
  franchise: FranchiseEntry[],
): Promise<After | null> {
  if (!/^(?:Source|Adaptation)$/.test(book.relation)) return null;
  const id = await resolveAnilistId(entry.meta.id);
  const details = id === null ? null : await fetchAnilistMediaDetails(id);
  if (!details) return null;
  // The list may be short of a season that AniList knows of.
  const around = details.relatedAnime.filter(
    (other) => /^(?:Sequel|Prequel)$/.test(other.relation) && other.format !== "Movie",
  );
  const more = around.map((other) => other.title);
  const season = seasonOf(entry, franchise, more);
  if (season === null || (season === 1 && around.some((other) => other.relation === "Prequel")))
    return null;
  const seasons = franchise.filter((f) => !isFranchiseExtra(f));
  if ((await Promise.all(seasons.map(toldAgain))).some(Boolean)) return null;
  const info = await mangaUpdatesFor(book.title, { exact: true });
  const only = seasons.length === 1 && around.length === 0;
  const chapter = info && chapterAfterSeason(info, season, only);
  return chapter ? { chapter, url: info.url } : null;
}

/** The manga an entry comes from by AniList's own links, while this profile may see manga at all. */
export function useSourceManga(
  entryId: string | null,
  title: string,
  { adult = false, malId = null }: { adult?: boolean; malId?: number | null } = {},
): Book | null {
  const kid = useActiveKid();
  const { settings } = useSettings();
  const { locked, hiddenTabs } = useParental();
  const closed =
    !useInstallFeatures().manga ||
    settings.navCustomization.hidden.includes("manga") ||
    (locked && hiddenTabs.manga) ||
    !!kid ||
    // Pier has no page for a manga like that.
    adult;
  const [book, setBook] = useState<Book | null>(null);
  // The name only breaks a tie; one that arrives late must not take the button away for a moment.
  const called = useRef(title);
  called.current = title;
  useEffect(() => {
    setBook(null);
    if (closed || !entryId) return;
    let gone = false;
    let found = false;
    const look = () =>
      void resolveAnimeSourceReading(entryId, malId, called.current)
        .catch(() => null)
        .then((reading) => {
          if (gone || found || reading?.kind !== "manga") return;
          found = true;
          setBook(reading.node);
        });
    look();
    // Opened without internet: ask again once it is back.
    const again = () => !found && look();
    window.addEventListener("online", again);
    return () => {
      gone = true;
      window.removeEventListener("online", again);
    };
  }, [entryId, malId, closed]);
  return closed ? null : book;
}

/** The copy this person reads already, else the one they linked, else the manga's own page. */
const pageOf = (book: Book, place: MangaProgressEntry | undefined) =>
  place?.id ?? linkedIds(`a:${book.anilistId}`)[0] ?? `al::${book.anilistId}`;

/**
 * The manga an anime comes from, opened where the season on the page ends. The chapter is named
 * only after its last episode, and only where MangaUpdates says it without a doubt.
 */
export function useReadOn({
  entryId,
  franchise,
  name,
  finished,
}: {
  entryId: string | null;
  franchise: FranchiseEntry[];
  name: string;
  /** Every episode of that entry was watched, and there are no more to come. */
  finished: boolean;
}): ReadOn | null {
  const { openManga } = useViewActions();
  const { activeId } = useProfiles();
  const entry = franchise.find((f) => f.meta.id === entryId);
  const book = useSourceManga(entryId, entry?.meta.name ?? name, { adult: !!entry?.meta.adult });
  const [after, setAfter] = useState<After | null>(null);
  useEffect(() => {
    setAfter(null);
    if (!book || !entry || !finished) return;
    let gone = false;
    void chapterAfter(book, entry, franchise)
      .catch(() => null)
      .then((found) => !gone && setAfter(found));
    return () => {
      gone = true;
    };
  }, [book, entry, finished, franchise]);
  // Whoever has read further isn't sent back.
  const [read, setRead] = useState(0);
  useEffect(() => {
    if (!book || !after) return;
    const look = () =>
      setRead(
        Math.max(0, ...readingPlaces(book, activeId).map((p) => Number(p.chapterNumber) || 0)),
      );
    look();
    return subscribeMangaProgress(look);
  }, [book, after, activeId]);
  if (!book) return null;

  const next = after && read < after.chapter ? after : null;
  return {
    after: next,
    finished,
    open: () => {
      const id = pageOf(book, readingPlaces(book, activeId)[0]);
      if (next) {
        const place: MangaProgressEntry = {
          id,
          title: book.title,
          chapterId: "",
          chapterNumber: String(next.chapter),
          chapterLabel: "",
          page: 1,
          totalPages: 0,
          updatedAt: Date.now(),
        };
        carryChapter({ mangaId: id, place });
      }
      openManga(id);
    },
  };
}

export function ReadOnButton({ to }: { to: ReadOn }) {
  const t = useT();
  return (
    <span data-read-on className="me-2">
      <ToolButton onClick={to.open}>
        {to.after ? t("Read on from chapter {n}", { n: to.after.chapter }) : t("Read the Manga")}
      </ToolButton>
    </span>
  );
}

/** The same button under the last episode, once that was watched. */
export function ReadOnEnd({ to }: { to: ReadOn }) {
  const t = useT();
  if (!to.finished) return null;
  return (
    <div data-read-on-end className="flex flex-wrap items-baseline gap-x-5">
      <ReadOnButton to={to} />
      {to.after?.url && (
        <button
          type="button"
          onClick={() => openUrl(to.after!.url)}
          className="rounded-sm text-[12.5px] text-ink-subtle transition-colors hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ink"
        >
          {t("From {source}", { source: "MangaUpdates" })}
        </button>
      )}
    </div>
  );
}

/**
 * With the title's own actions, on every anime that has a manga: whichever season is on the page.
 * Goes on where this person is in it, else opens its page. The title page mounts only this.
 */
export function ReadMangaAction({
  entryId,
  name,
  malId,
  adult,
}: {
  /** The page's Kitsu, AniList or MyAnimeList id; null while it is not known to be an anime. */
  entryId: string | null;
  name: string;
  malId?: number | null;
  adult?: boolean;
}) {
  const t = useT();
  const { openManga } = useViewActions();
  const { activeId } = useProfiles();
  const book = useSourceManga(entryId, name, { adult, malId });
  if (!book) return null;
  const open = () => {
    const place = readingPlaces(book, activeId)[0];
    if (place) setMangaReadIntent(place);
    openManga(pageOf(book, place));
  };
  return (
    <button
      type="button"
      data-read-manga
      onClick={open}
      title={book.title}
      className="inline-flex h-12 max-w-[22rem] items-center gap-2.5 rounded-full bg-white/[0.06] px-6 text-[15px] font-semibold text-ink ring-1 ring-inset ring-edge-soft transition-colors duration-150 hover:bg-white/[0.10] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ink active:scale-[0.98]"
    >
      <BookOpen size={18} strokeWidth={2} className="shrink-0" aria-hidden />
      <span className="shrink-0">{t("Read the Manga")}</span>
      <span className="min-w-0 truncate font-medium text-ink-muted">{book.title}</span>
    </button>
  );
}
