import { useCardMenu } from "@/lib/context-menu";
import { Check } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { ArrowedScrollRow } from "@/components/arrowed-scroll-row";
import { Poster } from "@/components/poster";
import { adultContentHidden } from "@/lib/addons-store/adult-filter";
import { useT } from "@/lib/i18n";
import type { FranchiseEntry } from "@/lib/providers/anime-detail";
import { tmdbCollection } from "@/lib/providers/tmdb";
import { useSettings } from "@/lib/settings";
import { useViewActions } from "@/lib/view";
import { filmSteps, inStoryOrder, type WatchStep } from "@/lib/watch-order";
import { useSeenVersion } from "@/lib/watch-order-seen";
import { useAnimeWatchOrder, useStepWords } from "./use-watch-order";

/** Every part of an anime, films and specials too. */
export function AnimeWatchOrder({
  franchise,
  currentId,
  otherIds,
}: {
  franchise: FranchiseEntry[];
  currentId: string;
  /** More ids the open title goes by. */
  otherIds: string[];
}) {
  const { steps, story } = useAnimeWatchOrder(franchise, currentId);
  return <WatchOrder steps={steps} story={story} otherIds={otherIds} />;
}

/** The films of a collection, with the open one among them. */
export function FilmWatchOrder({ id, currentIds }: { id: number; currentIds: string[] }) {
  const { tmdbKey } = useSettings().settings;
  const [parts, setParts] = useState<Awaited<ReturnType<typeof tmdbCollection>>>(null);
  useEffect(() => {
    setParts(null);
    let gone = false;
    void tmdbCollection(tmdbKey, id)
      .catch(() => null)
      .then((found) => !gone && setParts(found));
    return () => {
      gone = true;
    };
  }, [tmdbKey, id]);
  const ids = currentIds.join();
  const steps = useMemo(
    () => filmSteps(parts?.parts ?? [], ids.split(","), adultContentHidden()),
    [parts, ids],
  );
  return <WatchOrder steps={steps} story={null} otherIds={currentIds} />;
}

const CHOICE =
  "-mx-1.5 rounded-sm px-1.5 py-1 text-[14px] transition-colors hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ink";

export function WatchOrder({
  steps,
  story,
  otherIds,
}: {
  steps: WatchStep[];
  story: string[] | null;
  otherIds: string[];
}) {
  const t = useT();
  const [byStory, setByStory] = useState(false);
  const told = useMemo(() => {
    const found = story && inStoryOrder(steps, story);
    return found && found.story.length > 1 ? found : null;
  }, [steps, story]);
  if (steps.length < 2) return null;
  const now = byStory && told ? told : { story: steps, apart: [] };
  return (
    <section data-watch-order className="flex min-w-0 flex-col">
      <div className="mb-3 flex flex-wrap items-baseline gap-x-6 gap-y-1">
        <h3 className="text-[18px] font-semibold tracking-tight text-ink">{t("Watch order")}</h3>
        {told && (
          <div role="group" aria-label={t("Watch order")} className="flex gap-x-5">
            {[false, true].map((on) => (
              <button
                key={String(on)}
                type="button"
                aria-pressed={byStory === on}
                onClick={() => setByStory(on)}
                className={`${CHOICE} ${byStory === on ? "font-medium text-ink" : "text-ink-subtle"}`}
              >
                {t(on ? "Story order" : "Release order")}
              </button>
            ))}
          </div>
        )}
      </div>
      <Steps key={String(byStory)} steps={now.story} numbered otherIds={otherIds} />
      {now.apart.length > 0 && (
        <>
          <p className="mb-3 mt-5 text-[14px] text-ink-muted">{t("No fixed place in the story")}</p>
          <Steps steps={now.apart} otherIds={otherIds} />
        </>
      )}
    </section>
  );
}

function Steps({
  steps,
  numbered = false,
  otherIds,
}: {
  steps: WatchStep[];
  numbered?: boolean;
  otherIds: string[];
}) {
  const here = useRef<HTMLButtonElement>(null);
  const place = steps.findIndex((step) => step.here);
  // A long row opens where you are. Only the row moves, never the page.
  useEffect(() => {
    const card = here.current;
    const row = card?.parentElement;
    if (!card || !row) return;
    const a = card.getBoundingClientRect();
    const b = row.getBoundingClientRect();
    if (a.left < b.left || a.right > b.right)
      row.scrollLeft += a.left + a.width / 2 - (b.left + b.width / 2);
  }, [place]);
  const version = useSeenVersion();
  return (
    <ArrowedScrollRow className="-mx-1 pb-1">
      {steps.map((step, i) => (
        <Step
          key={step.meta.id}
          step={step}
          number={numbered ? i + 1 : undefined}
          otherIds={step.here ? otherIds : undefined}
          version={version}
          cardRef={step.here ? here : undefined}
        />
      ))}
    </ArrowedScrollRow>
  );
}

function Step({
  step,
  number,
  otherIds,
  version,
  cardRef,
}: {
  step: WatchStep;
  number?: number;
  otherIds?: string[];
  version: string;
  cardRef?: React.Ref<HTMLButtonElement>;
}) {
  const t = useT();
  const { openMeta } = useViewActions();
  const { meta, here } = step;
  const open = () => {
    if (!here) openMeta(meta, { exact: true });
  };
  const menu = useCardMenu();
  const { facts, state, all } = useStepWords(step, otherIds, version);
  return (
    <button
      ref={cardRef}
      type="button"
      aria-current={here ? "step" : undefined}
      onClick={open}
      onContextMenu={menu({ kind: "meta", meta, openDetails: open })}
      className={`group flex w-36 shrink-0 flex-col gap-2 rounded-lg text-start focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ink ${here ? "cursor-default" : ""}`}
    >
      <Poster
        src={meta.poster}
        seed={meta.id}
        ratio="portrait"
        className={`rounded-lg ${here ? "ring-2 ring-ink" : ""}`}
        lazy
      >
        {all && (
          <span
            role="img"
            aria-label={t("Watched")}
            className="pointer-events-none absolute end-2 top-2 grid size-6 place-items-center rounded-md bg-canvas/85 text-ink"
          >
            <Check size={15} strokeWidth={2.6} aria-hidden />
          </span>
        )}
      </Poster>
      <span className="flex min-w-0 flex-col gap-0.5">
        <span dir="auto" className="line-clamp-2 text-[14px] leading-snug text-ink">
          {number !== undefined && (
            <span className="me-1.5 text-ink-subtle tabular-nums">{number}</span>
          )}
          {meta.name}
        </span>
        <span className="text-[12.5px] text-ink-subtle">{facts}</span>
        {state.map((line) => (
          <span key={line} className="text-[12.5px] font-medium text-ink">
            {line}
          </span>
        ))}
      </span>
    </button>
  );
}
