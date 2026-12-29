import { useEffect, useMemo, useRef, useState } from "react";
import { useIsStudio } from "@/chrome/studio/use-studio";
import { CoverImg } from "@/components/cover-img";
import { Button, EmptyState, PosterCard, PosterGrid, Select, Skeleton } from "@/components/studio";
import type { Meta } from "@/lib/cinemeta";
import { useContinueWatching } from "@/lib/continue-watching";
import { useUiLanguage, useT } from "@/lib/i18n";
import { useSessionState } from "@/lib/session-state";
import { FEW_MARKED, aboutPercent, levelWord, type TitleLevel } from "@/lib/subling/levels";
import { canGoBack } from "@/lib/subling/met";
import { useLevelChecks, useLevelMap } from "@/lib/subling/use-levels";
import { languageName } from "@/lib/subtitles/language";
import { useWithoutOld } from "@/lib/use-kids-rating";
import { useView } from "@/lib/view";
import { readLocalEntries, subscribeWatchlist } from "@/lib/watchlist";
import { useSureness } from "@/views/detail/known-words";

const PAGE = 60;
const CARDS = 24;
/** So many titles are looked at for one press. */
const ROUND = 5;

const SORTS = ["easiest", "hardest", "name", "recent"] as const;
type Sort = (typeof SORTS)[number];

export function sortLevels(levels: TitleLevel[], sort: Sort, language: string): TitleLevel[] {
  const byName = (a: TitleLevel, b: TitleLevel) =>
    a.title.name.localeCompare(b.title.name, language);
  return [...levels].sort(
    (a, b) =>
      (sort === "easiest"
        ? b.known - a.known
        : sort === "hardest"
          ? a.known - b.known
          : sort === "recent"
            ? b.last - a.last
            : 0) || byName(a, b),
  );
}

type Card = { key: string; meta: Meta };

/** What somebody watches and has saved, without what has a level already. */
function useOwnTitles(): Card[] {
  const watching = useContinueWatching(undefined, 60);
  const [saved, setSaved] = useState(readLocalEntries);
  useEffect(() => subscribeWatchlist(() => setSaved(readLocalEntries())), []);
  return useMemo(() => {
    const cards = new Map<string, Card>();
    const newest = [...saved].sort((a, b) => b.addedAt - a.addedAt);
    for (const { id, type, name, poster } of [...watching, ...newest]) {
      const meta: Meta = { id, type, name, poster };
      if (cards.has(id) || !canGoBack({ kind: "video", title: meta })) continue;
      cards.set(id, { key: id, meta });
    }
    return [...cards.values()];
  }, [watching, saved]);
}

/** Which films and shows somebody can follow already, the easiest first. */
export function LevelMapPage({ lang, active }: { lang: string; active: boolean }) {
  const studio = useIsStudio();
  const t = useT();
  const language = useUiLanguage();
  const { openMeta } = useView();
  const [sort, setSort] = useSessionState<Sort>("subling.levelSort", "easiest");
  const [limit, setLimit] = useState(PAGE);
  const [cards, setCards] = useState(CARDS);
  const { map, failed, retry } = useLevelMap(lang, undefined, active);
  const { stateOf, check } = useLevelChecks(lang);
  const sureness = useSureness();
  const own = useOwnTitles();

  const counted = useMemo(
    () => (map?.levels ?? []).map((level) => ({ key: level.title.id, meta: level.title, level })),
    [map],
  );
  const open = useMemo(() => {
    const done = new Set(counted.map(({ key }) => key));
    return own.filter(({ key }) => !done.has(key));
  }, [own, counted]);
  // Titles too old for the open profile stay out. Only what is on the page is asked about.
  const fits = useWithoutOld(counted);
  const others = useWithoutOld(useMemo(() => open.slice(0, cards), [open, cards]));
  const levels = useMemo(
    () =>
      sortLevels(
        (fits ?? []).map(({ level }) => level),
        sort,
        language,
      ),
    [fits, sort, language],
  );

  const here = useRef(active);
  useEffect(() => {
    here.current = active;
    return () => void (here.current = false);
  }, [active]);
  const next = [undefined, "failed"].flatMap((state) =>
    (others ?? []).filter(({ key }) => stateOf(key) === state),
  );
  const busy = (others ?? []).some(({ key }) => stateOf(key) === "checking");
  const checkMore = () => {
    for (const { meta } of next.slice(0, ROUND)) void check(meta, () => here.current);
  };

  const names: Record<Sort, string> = {
    easiest: t("Easiest first"),
    hardest: t("Hardest first"),
    name: t("Name"),
    recent: t("Last counted first"),
  };
  const openTitle = ({ id, type, name, poster, background }: TitleLevel["title"]) =>
    openMeta({ id, type, name, poster, background });

  const list = failed ? (
    <EmptyState
      title={t("The level map could not be read.")}
      action={<Button onClick={retry}>{t("Try again")}</Button>}
    />
  ) : !map || !fits ? (
    <div className="mt-8 flex flex-col gap-6" aria-busy>
      {[0, 1, 2].map((i) => (
        <div key={i} className="flex gap-5">
          <Skeleton className="h-[108px] w-[72px] shrink-0" />
          <Skeleton className="mt-2 h-5 w-1/2" rounded="sm" />
        </div>
      ))}
    </div>
  ) : !levels.length ? (
    <EmptyState
      title={t("Nothing counted yet")}
      description={t("Most of what you watch with {language} subtitles is counted by itself.", {
        language: t(languageName(lang)),
      })}
    />
  ) : (
    <>
      <ul className="-mx-3 mt-6 flex flex-col gap-1">
        {levels.slice(0, limit).map((level) => (
          <li key={level.title.id}>
            <button
              type="button"
              onClick={() => openTitle(level.title)}
              className="flex w-full items-center gap-5 rounded-[12px] px-3 py-3 text-start transition-colors hover:bg-[var(--studio-hover)] focus-visible:bg-[var(--studio-hover)]"
            >
              {level.title.poster ? (
                <CoverImg
                  src={level.title.poster}
                  alt=""
                  loading="lazy"
                  className="h-[108px] w-[72px] shrink-0 rounded-[8px] bg-raised object-cover"
                />
              ) : (
                <span aria-hidden className="h-[108px] w-[72px] shrink-0 rounded-[8px] bg-raised" />
              )}
              <span className="flex min-w-0 flex-1 flex-col gap-1.5">
                <span className="truncate text-[19px] font-medium text-ink">
                  {level.title.name}
                </span>
                <span className="text-[13.5px] text-ink-muted">{sureness(level)}</span>
                <span
                  aria-hidden
                  className="mt-1 flex h-[3px] w-full max-w-[420px] overflow-hidden rounded-full bg-raised"
                >
                  <span className="bg-ink" style={{ width: `${level.known * 100}%` }} />
                  <span
                    className="bg-ink-subtle/50"
                    style={{ width: `${level.learning * 100}%` }}
                  />
                </span>
              </span>
              <span className="shrink-0 text-end">
                <span className="block text-[24px] font-semibold tabular-nums tracking-tight text-ink">
                  {t("about {percent}%", { percent: aboutPercent(level.known) })}
                </span>
                <span className="block text-[13.5px] text-ink-muted">
                  {t(levelWord(level.known))}
                </span>
              </span>
            </button>
          </li>
        ))}
      </ul>
      {levels.length > limit && (
        <Button className="mt-5" onClick={() => setLimit((n) => n + PAGE)}>
          {t("Show more")}
        </Button>
      )}
    </>
  );

  return (
    <div
      className={`min-h-0 flex-1 overflow-y-auto pb-16 pt-6 ${studio ? "px-[var(--studio-page-x)]" : "px-5 sm:px-8 lg:px-[var(--page-x,3rem)]"}`}
    >
      <div className="max-w-[1400px]">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <h2 className="text-[32px] font-semibold leading-tight tracking-[-0.02em] text-ink">
              {t("What you can follow already")}
            </h2>
            <p className="mt-1 text-[14px] text-ink-muted">
              {t("How many of the {language} words in the subtitles you know", {
                language: t(languageName(lang)),
              })}
              {!!levels.length &&
                map!.marked < FEW_MARKED &&
                ` · ${t("rough, few words are marked as known yet")}`}
            </p>
          </div>
          {levels.length > 1 && (
            <Select
              label={t("Sort by")}
              value={sort}
              options={SORTS.map((value) => ({ value, label: names[value] }))}
              onChange={(id) => setSort(id as Sort)}
            />
          )}
        </div>
        {list}
      </div>
      {!!others?.length && (
        <section className="mt-12 max-w-[1400px]">
          <div className="mb-5 flex flex-wrap items-center justify-between gap-4">
            <h3 className="text-[20px] font-semibold tracking-tight text-ink">
              {t("Not counted yet")}
            </h3>
            {(busy || next.length > 0) && (
              <Button disabled={busy} onClick={checkMore}>
                {busy
                  ? t("Reading the subtitles…")
                  : next.every(({ key }) => stateOf(key))
                    ? t("Try again")
                    : next.length === 1
                      ? t("Look at the next one")
                      : t("Look at the next {count}", { count: Math.min(ROUND, next.length) })}
              </Button>
            )}
          </div>
          <PosterGrid min={130}>
            {others.map(({ key, meta }) => {
              const state = stateOf(key);
              return (
                <PosterCard
                  key={key}
                  title={meta.name}
                  image={meta.poster}
                  subtitle={
                    state === "checking"
                      ? t("Reading the subtitles…")
                      : state === "none"
                        ? t("No subtitles found")
                        : state === "failed"
                          ? t("Could not be read")
                          : undefined
                  }
                  onOpen={() => openMeta(meta)}
                />
              );
            })}
          </PosterGrid>
          {open.length > cards && (
            <Button className="mt-6" onClick={() => setCards((n) => n + CARDS)}>
              {t("Show more")}
            </Button>
          )}
        </section>
      )}
    </div>
  );
}
