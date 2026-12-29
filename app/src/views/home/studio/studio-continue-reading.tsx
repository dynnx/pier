import { useEffect, useMemo, useState, type ReactNode } from "react";
import { BookOpen, ListX, Loader2, X } from "lucide-react";
import anilistLogo from "@/assets/anilist.png";
import { Row } from "@/components/row";
import { useT } from "@/lib/i18n";
import {
  anilistReading,
  hiddenReading,
  hideReading,
  knownTitles,
  mergeReading,
  takeOffRow,
  type AnilistReading,
} from "@/lib/manga/anilist-reading";
import { listingId } from "@/lib/manga/catalogue-title";
import type { ReadingCard } from "@/lib/manga/reading-links";
import { comicForSure } from "@/lib/manga/sources";
import { useAnilistMangaLists, useMangaSourceIds } from "@/lib/manga/use-manga-catalogue";
import {
  CONTINUE_READING_LIMIT,
  useMangaProgressList,
  type MangaProgressEntry,
} from "@/lib/manga-progress";
import { useMangaFavorites } from "@/lib/manga-favorites";
import { useProfiles } from "@/lib/profiles";
import { useMangaContext } from "@/lib/use-manga-context";
import { useView } from "@/lib/view";
import { useTitleArt } from "@/lib/title-art";
import { useEBookResumes, type BookEntry } from "../hooks/use-ebook-resumes";
import { useMixSizes } from "../mixed/home-look";
import { readingBackdrop } from "../mixed/reading-art";
import { ProgressLine, TitleFace } from "../mixed/wide-card";
import "./studio-home.css";

const isComic = (entry: MangaProgressEntry) => comicForSure(entry.id, entry.sourceId);

/**
 * Continue reading in the Studio look: manga (read here or on AniList) and books as wide cards.
 * The same data and removal rules as the classic manga rail.
 */
export function StudioContinueReading({
  title,
  onResume,
  onOpen,
}: {
  title: string;
  onResume: (entry: MangaProgressEntry) => void | Promise<void>;
  onOpen: (mangaId: string) => void;
}) {
  const { wide } = useMixSizes();
  const { openEBook } = useView();
  const { activeId } = useProfiles();
  const pid = activeId ?? "default";
  const progress = useMangaProgressList();
  const { groups } = useAnilistMangaLists();
  const { items: follows } = useMangaFavorites();
  const known = useMemo(() => knownTitles(groups, follows.values()), [groups, follows]);
  const sources = useMangaSourceIds();
  const [hides, setHides] = useState(0);
  const anilist = useMemo(() => anilistReading(groups), [groups]);
  const manga = useMemo(
    () =>
      mergeReading(progress, anilist, hiddenReading(pid), isComic, known).slice(
        0,
        CONTINUE_READING_LIMIT,
      ),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [progress, anilist, known, sources, pid, hides],
  );
  const books = useEBookResumes(pid);
  const hide = (reading: AnilistReading) => {
    hideReading(pid, reading);
    setHides((n) => n + 1);
  };
  const remove = (card: ReadingCard) => {
    const reading = takeOffRow(pid, card, anilist);
    if (reading) hide(reading);
  };

  type Card = { at: number; node: ReactNode };
  const cards: Card[] = [];
  for (const item of manga) {
    if (item.kind === "local") {
      cards.push({
        at: item.entry.updatedAt,
        node: (
          <MangaPoster
            key={item.entry.id}
            entry={item.entry}
            onResume={onResume}
            onRemove={() => remove(item)}
          />
        ),
      });
    } else {
      cards.push({
        at: 0,
        node: (
          <AnilistPoster
            key={item.reading.listing.key}
            reading={item.reading}
            onOpen={() => onOpen(listingId(item.reading.listing))}
            onRemove={() => hide(item.reading)}
          />
        ),
      });
    }
  }
  // Books join by the time they were read; AniList-only titles stay at the end, as before.
  for (const book of books.slice(0, CONTINUE_READING_LIMIT)) {
    const index = cards.findIndex((card) => card.at < book.resume.updatedAt);
    cards.splice(index < 0 ? cards.length : index, 0, {
      at: book.resume.updatedAt,
      node: (
        <BookPoster
          key={`book:${book.ebook.id}`}
          book={book}
          onOpen={() => openEBook(book.ebook.id)}
        />
      ),
    });
  }
  if (cards.length === 0) return null;
  return (
    <Row title={title} min={wide} shape="landscape" scrollKey="home:continue-reading">
      {cards.map((card) => card.node)}
    </Row>
  );
}

/** Manga has wide art on AniList. A book, or a manga without any, shows its cover. */
function useReadingArt(id: string, cover: string | null | undefined, manga?: string) {
  const chosenWide = useTitleArt(id, "backdrop");
  const chosenCover = useTitleArt(id, "poster");
  const [wide, setWide] = useState<string | null>(null);
  const [failed, setFailed] = useState<readonly string[]>([]);
  useEffect(() => {
    setWide(null);
    if (!manga) return;
    let alive = true;
    void readingBackdrop(manga).then((url) => {
      if (alive) setWide(url);
    });
    return () => {
      alive = false;
    };
  }, [manga]);
  const src = [chosenWide, chosenCover, wide, cover].find(
    (url): url is string => !!url && !failed.includes(url),
  );
  return { src, onError: () => src && setFailed((had) => [...had, src]) };
}

/** A wide picture with the title on it, like the cards of Continue watching. */
function ReadingFrame({
  id,
  title,
  cover,
  manga,
  busy,
  progress,
}: {
  /** The title the person may have chosen a picture for. */
  id: string;
  title: string;
  cover?: string | null;
  /** The name to look wide art up by. Left out for books. */
  manga?: string;
  busy?: boolean;
  progress?: number;
}) {
  const { src, onError } = useReadingArt(id, cover, manga);
  return (
    <span className="relative block aspect-video overflow-hidden rounded-[var(--poster-radius,10px)] bg-elevated">
      <span className="shm-card-media absolute inset-0 block">
        {src && (
          <img
            key={src}
            src={src}
            alt=""
            decoding="async"
            draggable={false}
            onError={onError}
            className="mix-picture h-full w-full object-cover object-[50%_25%]"
          />
        )}
      </span>
      <TitleFace name={title} />
      <span className="pointer-events-none absolute inset-0 flex items-center justify-center">
        {busy ? (
          <span className="grid h-11 w-11 place-items-center rounded-full bg-black/55 text-white backdrop-blur-md">
            <Loader2 size={18} className="animate-spin motion-reduce:animate-none" />
          </span>
        ) : (
          <span className="shm-card-play grid h-11 w-11 place-items-center rounded-full bg-black/45 text-white ring-1 ring-white/20 backdrop-blur-md">
            <BookOpen size={18} />
          </span>
        )}
      </span>
      {progress !== undefined && progress > 0 && <ProgressLine value={progress} />}
    </span>
  );
}

function Caption({ line }: { line: ReactNode }) {
  return (
    <span className="mt-[9px] flex min-h-5 min-w-0 items-center gap-1.5 text-[13.5px] leading-5 text-ink-muted">
      {typeof line === "string" ? <span className="truncate">{line}</span> : line}
    </span>
  );
}

function RemoveButton({ onRemove }: { onRemove: () => void }) {
  const t = useT();
  return (
    <button
      type="button"
      data-tv-skip
      tabIndex={-1}
      onClick={onRemove}
      aria-label={t("Remove from continue reading")}
      title={t("Remove from continue reading")}
      className="shm-card-dismiss absolute end-2 top-2 z-10 grid h-7 w-7 place-items-center rounded-full bg-black/60 text-white backdrop-blur-md hover:bg-black/80"
    >
      <X size={14} strokeWidth={2.4} />
    </button>
  );
}

const cardButton =
  "block w-full min-w-0 rounded-[var(--poster-radius,10px)] text-start focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ink/70 focus-visible:ring-offset-2 focus-visible:ring-offset-canvas";

function MangaPoster({
  entry,
  onResume,
  onRemove,
}: {
  entry: MangaProgressEntry;
  onResume: (entry: MangaProgressEntry) => void | Promise<void>;
  onRemove: () => void;
}) {
  const t = useT();
  const [busy, setBusy] = useState(false);
  const open = () => {
    if (busy) return;
    setBusy(true);
    // Never leave the card stuck on its spinner if the chapter lookup stalls.
    let settled = false;
    const clear = () => {
      if (settled) return;
      settled = true;
      setBusy(false);
    };
    const guard = setTimeout(clear, 8_000);
    return Promise.resolve(onResume(entry)).finally(() => {
      clearTimeout(guard);
      clear();
    });
  };
  const context = useMangaContext(entry, {
    resume: onResume,
    disabled: busy,
    extra: () => [
      {
        id: `manga:remove-progress:${entry.id}`,
        icon: <ListX size={16} />,
        label: t("Remove from continue reading"),
        disabled: busy,
        run: onRemove,
      },
    ],
  });
  const pageProgress = entry.totalPages > 0 ? entry.page / entry.totalPages : 0;
  const line =
    entry.titleStatus === "caught-up"
      ? t("Caught up")
      : entry.completed && entry.chapterId
        ? t("Chapter read")
        : entry.upNext
          ? t("{label} · Up Next", { label: entry.chapterLabel })
          : entry.chapterLabel;
  return (
    <div className="shm-card group relative w-full min-w-0">
      <button
        ref={context.ref}
        type="button"
        onClick={open}
        aria-busy={busy}
        className={cardButton}
      >
        <ReadingFrame
          id={entry.id}
          title={entry.title}
          cover={entry.cover}
          manga={entry.title}
          busy={busy}
          progress={entry.upNext || entry.completed ? undefined : pageProgress}
        />
        <Caption line={busy ? t("Opening…") : line} />
      </button>
      <RemoveButton onRemove={onRemove} />
    </div>
  );
}

function AnilistPoster({
  reading,
  onOpen,
  onRemove,
}: {
  reading: AnilistReading;
  onOpen: () => void;
  onRemove: () => void;
}) {
  const t = useT();
  const { listing, progress } = reading;
  const id = listingId(listing);
  const context = useMangaContext(
    { id, title: listing.title, cover: listing.cover },
    {
      open: onOpen,
      extra: () => [
        {
          id: `manga:remove-progress:${id}`,
          icon: <ListX size={16} />,
          label: t("Remove from continue reading"),
          run: onRemove,
        },
      ],
    },
  );
  return (
    <div className="shm-card group relative w-full min-w-0">
      <button ref={context.ref} type="button" onClick={onOpen} className={cardButton}>
        <ReadingFrame id={id} title={listing.title} cover={listing.cover} manga={listing.title} />
        <Caption
          line={
            <>
              <img
                src={anilistLogo}
                alt=""
                className="h-3.5 w-3.5 shrink-0 rounded-[3px] object-contain"
              />
              <span className="truncate">{t("Chapter {n}", { n: progress + 1 })}</span>
            </>
          }
        />
      </button>
      <RemoveButton onRemove={onRemove} />
    </div>
  );
}

function BookPoster({ book, onOpen }: { book: BookEntry; onOpen: () => void }) {
  const { ebook, resume } = book;
  const line = [resume.chapterLabel, resume.chapterTitle].filter(Boolean).join(" · ");
  return (
    <div className="shm-card group relative w-full min-w-0">
      <button type="button" onClick={onOpen} className={cardButton}>
        <ReadingFrame
          id={`ebook:${ebook.id}`}
          title={ebook.title}
          cover={ebook.cover}
          progress={(resume.bookProgress ?? 0) / 100}
        />
        <Caption line={line || ebook.authors.join(", ")} />
      </button>
    </div>
  );
}
