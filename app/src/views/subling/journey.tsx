import { useEffect, useMemo, useRef, useState } from "react";
import { ChevronLeft } from "lucide-react";
import { useIsStudio } from "@/chrome/studio/use-studio";
import { CoverImg } from "@/components/cover-img";
import { Button, EmptyState, Skeleton } from "@/components/studio";
import { pushBackHandler } from "@/lib/back-intercept";
import { useUiLanguage, useT } from "@/lib/i18n";
import { useWhoIsHere } from "@/lib/child-open";
import { useSettings } from "@/lib/settings";
import { canGoBack, type Meeting, type MetPlace } from "@/lib/subling/met";
import { askBookPlace, journeyOfWord, type AskedWord } from "@/lib/subling/met-now";
import { languageName } from "@/lib/subtitles/language";
import { useWithoutOld } from "@/lib/use-kids-rating";
import { useView } from "@/lib/view";

const FIRST = 60;
/** The picture starts a little before the line. */
const LEAD_SEC = 1.5;

/** 754 → "12:34", and with hours from an hour on. */
export function clock(seconds: number): string {
  const whole = Math.max(0, Math.floor(seconds));
  const [h, m, s] = [Math.floor(whole / 3600), Math.floor(whole / 60) % 60, whole % 60];
  const two = (n: number) => String(n).padStart(2, "0");
  return h ? `${h}:${two(m)}:${two(s)}` : `${m}:${two(s)}`;
}

/** The line cut around the word, as it is written there. */
export function around(text: string, word: string): [string, string, string] {
  const letter = /[\p{L}\p{M}\p{N}]/u;
  const find = (whole: boolean) => {
    for (let i = text.indexOf(word); word && i >= 0; i = text.indexOf(word, i + 1)) {
      const free = !letter.test(text[i - 1] ?? "") && !letter.test(text[i + word.length] ?? "");
      if (free || !whole) return i;
    }
    return -1;
  };
  const whole = find(true);
  // Chinese and Japanese have no gaps between words.
  const at = whole >= 0 ? whole : find(false);
  if (at < 0) return [text, "", ""];
  return [text.slice(0, at), text.slice(at, at + word.length), text.slice(at + word.length)];
}

const nameAndPicture = (place: MetPlace) =>
  place.kind === "video"
    ? { name: place.title.name, poster: place.title.poster }
    : { name: place.book.title, poster: place.book.cover };

type State = { of: string; list: Meeting[] | null; failed?: boolean };

/** Everywhere somebody met a word, the first time first. A press goes back to that moment. */
export function WordJourney({
  asked,
  active,
  onClose,
}: {
  asked: AskedWord;
  active: boolean;
  onClose: () => void;
}) {
  const studio = useIsStudio();
  const t = useT();
  const who = useWhoIsHere();
  const [again, setAgain] = useState(0);
  const [limit, setLimit] = useState(FIRST);
  const of = `${who}|${asked.lang}|${asked.word}`;
  const [state, setState] = useState<State>({ of, list: null });
  const heading = useRef<HTMLHeadingElement>(null);

  useEffect(() => {
    let here = true;
    // Coming back from what a line led to, there may be new ones.
    if (!active) return;
    journeyOfWord(asked.lang, asked.word)
      .then((list) => here && setState({ of, list }))
      .catch(() => here && setState({ of, list: null, failed: true }));
    return () => void (here = false);
  }, [of, again, active, asked]);

  useEffect(() => heading.current?.focus({ preventScroll: true }), [asked]);
  useEffect(() => {
    if (!active) return;
    const removeBack = pushBackHandler(() => {
      onClose();
      return true;
    });
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented) return;
      if (document.querySelector('[role="dialog"], [role="menu"]')) return;
      event.preventDefault();
      onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => {
      removeBack();
      window.removeEventListener("keydown", onKey);
    };
  }, [active, onClose]);

  const now = state.of === of ? state : { of, list: null };
  // Titles too old for the open profile stay out, as everywhere.
  const videos = useMemo(
    () =>
      (now.list ?? []).flatMap(({ id, place }) =>
        place.kind === "video" ? [{ key: id, meta: place.title }] : [],
      ),
    [now.list],
  );
  const allowed = useWithoutOld(videos);
  const list = useMemo(() => {
    if (!now.list || !allowed) return null;
    const open = new Set(allowed.map(({ key }) => key));
    return now.list.filter(({ id, place }) => place.kind === "book" || open.has(id));
  }, [now.list, allowed]);

  return (
    <div
      className={`min-h-0 flex-1 overflow-y-auto pb-16 pt-6 ${studio ? "px-[var(--studio-page-x)]" : "px-5 sm:px-8 lg:px-[var(--page-x,3rem)]"}`}
    >
      <div className="w-full max-w-[920px]">
        <Button variant="ghost" size="sm" className="-ms-3" onClick={onClose}>
          <ChevronLeft size={15} className="dir-icon" aria-hidden />
          {t("Back to words")}
        </Button>
        <h2
          ref={heading}
          tabIndex={-1}
          lang={asked.lang}
          dir="auto"
          className="mt-3 break-words text-[40px] font-semibold leading-tight tracking-[-0.02em] text-ink outline-none"
        >
          {asked.word}
        </h2>
        <p className="mt-1 text-[14px] text-ink-muted">
          {t(languageName(asked.lang))}
          {!!list?.length && (
            <>
              {" · "}
              {list.length === 1
                ? t("Met in one place")
                : t("Met in {count} places", { count: list.length })}
            </>
          )}
        </p>
        {now.failed ? (
          <EmptyState
            title={t("The places of this word could not be read.")}
            action={<Button onClick={() => setAgain((n) => n + 1)}>{t("Try again")}</Button>}
          />
        ) : !list ? (
          <div className="mt-8 flex flex-col gap-6" aria-busy>
            {[0, 1, 2].map((i) => (
              <div key={i} className="flex gap-5">
                <Skeleton className="h-[108px] w-[72px] shrink-0" />
                <Skeleton className="mt-2 h-5 w-1/2" rounded="sm" />
              </div>
            ))}
          </div>
        ) : !list.length ? (
          <EmptyState
            title={t("Not met anywhere yet")}
            description={t(
              "Pier keeps the line and the moment when a word comes by in a film, a show or a book.",
            )}
          />
        ) : (
          <ol className="-mx-3 mt-6 flex flex-col gap-1">
            {list.slice(0, limit).map((meeting) => (
              <li key={meeting.id}>
                <Stop meeting={meeting} lang={asked.lang} />
              </li>
            ))}
          </ol>
        )}
        {list && list.length > limit && (
          <Button className="mt-5" onClick={() => setLimit((n) => n + FIRST)}>
            {t("Show more")}
          </Button>
        )}
      </div>
    </div>
  );
}

function Stop({ meeting, lang }: { meeting: Meeting; lang: string }) {
  const t = useT();
  const language = useUiLanguage();
  const { settings } = useSettings();
  const { openPicker, openEBook } = useView();
  const { place, pos, text, spelling, at } = meeting;
  const [before, word, after] = around(text, spelling);
  const meta = nameAndPicture(place);
  const where =
    place.kind === "book"
      ? place.chapter.title
      : [
          place.episode &&
            t("S{season} E{episode}", {
              season: place.episode.season,
              episode: place.episode.episode,
            }),
          clock(pos),
        ]
          .filter(Boolean)
          .join(" · ");
  const go = () => {
    if (place.kind === "book") {
      askBookPlace(place.book.id, place.chapter.id, pos);
      openEBook(place.book.id);
      return;
    }
    openPicker(place.title, place.episode, {
      autoPlay: settings.instantPlay,
      startAtMs: Math.max(0, Math.round((pos - LEAD_SEC) * 1000)),
    });
  };
  const inside = (
    <>
      {meta.poster ? (
        <CoverImg
          src={meta.poster}
          alt=""
          loading="lazy"
          className="h-[108px] w-[72px] shrink-0 rounded-[8px] bg-raised object-cover"
        />
      ) : (
        <span aria-hidden className="h-[108px] w-[72px] shrink-0 rounded-[8px] bg-raised" />
      )}
      <span className="flex min-w-0 flex-1 flex-col justify-center gap-1.5">
        <span lang={lang} dir="auto" className="text-[19px] leading-[1.4] text-ink-muted">
          {before}
          <b className="font-semibold text-ink">{word}</b>
          {after}
        </span>
        <span className="truncate text-[13.5px] text-ink-muted">
          <span className="font-medium text-ink">{meta.name}</span>
          {where && ` · ${where}`}
        </span>
      </span>
      <time
        dateTime={new Date(at).toISOString()}
        className="shrink-0 self-center text-[13px] tabular-nums text-ink-subtle"
      >
        {new Intl.DateTimeFormat(language, { dateStyle: "medium" }).format(at)}
      </time>
    </>
  );
  const row = "flex w-full items-stretch gap-5 rounded-[12px] px-3 py-3 text-start";
  if (!canGoBack(place)) return <div className={row}>{inside}</div>;
  return (
    <button
      type="button"
      onClick={go}
      className={`${row} transition-colors hover:bg-[var(--studio-hover)] focus-visible:bg-[var(--studio-hover)]`}
    >
      {inside}
    </button>
  );
}
