import { Check } from "lucide-react";
import { useLayoutEffect, useMemo, useRef, useState } from "react";
import { adultContentHidden } from "@/lib/addons-store/adult-filter";
import type { Meta } from "@/lib/cinemeta";
import type { FranchiseEntry } from "@/lib/providers/anime-detail";
import { useProxiedImageSrc } from "@/lib/remote-image-proxy";
import { SFX } from "@/lib/sfx";
import { useKidTitles } from "@/lib/use-kids-rating";
import { filmSteps, inStoryOrder, type WatchStep } from "@/lib/watch-order";
import { useSeenVersion } from "@/lib/watch-order-seen";
import { useAnimeWatchOrder, useStepWords } from "@/views/detail/use-watch-order";
import { BP_TILE_BOX, bpBoxCss, bpBoxPx, bpCardArt } from "../bp-art";
import { BpArt } from "../bp-art-img";
import { BpStateCircle } from "../bp-card-state-marks";
import { useBpT } from "../bp-i18n";
import { useBpStudio } from "../studio";
import { setBpFocus } from "../use-bp-focus";
import {
  BP_DETAIL_HEADING,
  BP_DETAIL_TRACK,
  BPD_CAPTION,
  BPD_NAME,
  BPD_PICTURE,
  BPD_SUB,
} from "./bp-detail-chrome";

const NONE: FranchiseEntry[] = [];
const NO_STEPS: WatchStep[] = [];
const STATE = BPD_SUB.replace("text-ink-muted", "font-medium text-ink");
const CELL = bpBoxCss(BP_TILE_BOX.poster);

/** The parts of the open title. What a child may not see, or isn't known yet, is left out. */
export function useBpWatchOrder({
  franchise,
  currentId,
  parts,
  ids,
}: {
  /** For an anime. Without it the films of a collection are asked. */
  franchise?: FranchiseEntry[];
  currentId: string;
  parts: Meta[];
  ids: string[];
}): { steps: WatchStep[]; story: string[] | null } {
  const anime = useAnimeWatchOrder(franchise ?? NONE, currentId);
  const key = ids.join();
  const films = useMemo(
    () => (franchise ? NO_STEPS : filmSteps(parts, key.split(","), adultContentHidden())),
    [franchise, parts, key],
  );
  const all = franchise ? anime.steps : films;
  const metas = useMemo(() => all.map((step) => step.meta), [all]);
  const allowed = useKidTitles(metas);
  const steps = useMemo(() => {
    const seen = new Set(allowed?.map((meta) => meta.id));
    return seen.size === all.length ? all : all.filter((step) => seen.has(step.meta.id));
  }, [all, allowed]);
  return { steps, story: anime.story };
}

export function BpWatchOrderRow({
  title,
  steps,
  story,
  otherIds,
  onSelect,
}: {
  title: string;
  steps: WatchStep[];
  story: string[] | null;
  /** More ids the open title goes by. */
  otherIds: string[];
  onSelect: (meta: Meta) => void;
}) {
  const t = useBpT();
  const [byStory, setByStory] = useState(false);
  const told = useMemo(() => {
    const found = story && inStoryOrder(steps, story);
    return found && found.story.length > 1 ? found : null;
  }, [steps, story]);
  const now = byStory && told ? told : { story: steps, apart: NO_STEPS };
  const version = useSeenVersion();
  const trackRef = useRef<HTMLDivElement>(null);
  const place = now.story.findIndex((step) => step.here);

  // A long row stands at the open part. Only the row moves, never the page.
  useLayoutEffect(() => {
    const track = trackRef.current;
    const card = track?.querySelector<HTMLElement>("[aria-current]");
    if (!track || !card) return;
    const a = card.getBoundingClientRect();
    const b = track.getBoundingClientRect();
    if (a.left < b.left || a.right > b.right)
      track.scrollLeft += a.left + a.width / 2 - (b.left + b.width / 2);
  }, [place, byStory]);

  if (steps.length < 2) return null;
  const card = (step: WatchStep, number?: number) => (
    <BpWatchStep
      key={step.meta.id}
      step={step}
      number={number}
      otherIds={step.here ? otherIds : undefined}
      version={version}
      onSelect={onSelect}
    />
  );
  return (
    <section
      data-bp-row
      data-bp-row-key="watch-order"
      className="relative"
      style={{ containIntrinsicSize: "auto 420px" }}
    >
      <div className="flex items-center gap-[clamp(10px,1vw,22px)]">
        <h2 className={BP_DETAIL_HEADING}>{title}</h2>
        {told && (
          <div
            data-bp-row
            data-bp-row-key="watch-order-by"
            className="mb-[clamp(6px,0.8vh,12px)]"
            style={{ paddingInline: 0, contentVisibility: "visible" }}
          >
            <div role="tablist" aria-label={t("Watch order")} data-bp-head-tabs className="flex">
              {[false, true].map((on) => (
                <button
                  key={String(on)}
                  type="button"
                  role="tab"
                  aria-selected={byStory === on}
                  data-bp-focusable
                  data-bps="tab"
                  data-bp-restore-key={`bp-lead:order:${on ? "story" : "release"}`}
                  onClick={() => {
                    SFX.click();
                    setByStory(on);
                  }}
                  className={`flex h-[clamp(36px,5vh,56px)] shrink-0 items-center whitespace-nowrap rounded-[8px] px-[clamp(8px,0.75vw,14px)] text-[clamp(15px,2.15vh,24px)] font-medium ${
                    byStory === on ? "text-ink" : "text-ink-muted"
                  }`}
                >
                  {t(on ? "Story order" : "Release order")}
                </button>
              ))}
            </div>
          </div>
        )}
      </div>
      <div ref={trackRef} data-bp-scroll-x className={BP_DETAIL_TRACK}>
        {now.story.map((step, i) => card(step, i + 1))}
        {now.apart.length > 0 && (
          <p
            className="flex shrink-0 items-center px-[clamp(8px,0.8vw,16px)] text-[clamp(13.5px,1.95vh,21px)] text-ink-muted"
            style={{ width: CELL }}
          >
            {t("No fixed place in the story")}
          </p>
        )}
        {now.apart.map((step) => card(step))}
      </div>
    </section>
  );
}

function BpWatchStep({
  step,
  number,
  otherIds,
  version,
  onSelect,
}: {
  step: WatchStep;
  number?: number;
  otherIds?: string[];
  version: string;
  onSelect: (meta: Meta) => void;
}) {
  const t = useBpT();
  const studio = useBpStudio();
  const { meta, here } = step;
  const { facts, state, all } = useStepWords(step, otherIds, version);
  const src = useProxiedImageSrc(bpCardArt(meta.poster, bpBoxPx(BP_TILE_BOX.poster)));
  // The open part has no other page to go to: it leads up to its own buttons.
  const press = (el: HTMLElement) => {
    SFX.click();
    if (!here) return onSelect(meta);
    const play = el
      .closest("[data-bp-root]")
      ?.querySelector<HTMLElement>("[data-bp-autofocus='true']");
    if (play) setBpFocus(play);
  };
  return (
    <div data-watch-step className="flex shrink-0 flex-col" style={{ width: CELL }}>
      <button
        type="button"
        data-bp-focusable
        data-bp-tile
        data-bp-row-start={here ? "true" : undefined}
        data-bp-restore-key={`watch-order:${meta.id}`}
        aria-current={here ? "step" : undefined}
        aria-label={[number, meta.name, facts, ...state, all && t("Watched")]
          .filter(Boolean)
          .join(", ")}
        onClick={(e) => press(e.currentTarget)}
        className={studio ? BPD_PICTURE : `${BPD_PICTURE} rounded-xl`}
        style={{ aspectRatio: "2 / 3" }}
      >
        {src ? (
          <BpArt src={src} className="object-cover" />
        ) : (
          <span
            dir="auto"
            className="absolute inset-0 line-clamp-4 p-[12px] text-[clamp(13.5px,1.95vh,21px)] text-ink-muted"
          >
            {meta.name}
          </span>
        )}
        {all && (
          <span className="absolute end-[8px] top-[8px]">
            <BpStateCircle label={t("Watched")}>
              <Check className="h-[0.5em] w-[0.5em]" strokeWidth={2.8} />
            </BpStateCircle>
          </span>
        )}
      </button>
      <span className={BPD_CAPTION}>
        <span dir="auto" className={BPD_NAME}>
          {number !== undefined && (
            <span className="me-[0.4em] tabular-nums text-ink-muted">{number}</span>
          )}
          {meta.name}
        </span>
        <span className={BPD_SUB}>{facts}</span>
        {state.map((line) => (
          <span key={line} className={STATE}>
            {line}
          </span>
        ))}
      </span>
    </div>
  );
}
