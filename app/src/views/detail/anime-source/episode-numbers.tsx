import { useEffect, useRef } from "react";
import { useT } from "@/lib/i18n";
import type { KitsuEpisode } from "@/lib/providers/kitsu";
import { FILLER_TONE, FillerDot } from "../badges";

/** The season as numbers: small enough that a long show fits. */
export function EpisodeNumbers({
  episodes,
  chosen,
  next,
  onChoose,
  progressFor,
  onContextMenu,
  className = "",
}: {
  episodes: KitsuEpisode[];
  chosen: number | null;
  /** The one that comes next: a long list starts there. */
  next?: number | null;
  onChoose: (ep: KitsuEpisode) => void;
  progressFor: (ep: KitsuEpisode) => { ratio: number; watched: boolean };
  onContextMenu?: (e: React.MouseEvent, ep: KitsuEpisode) => void;
  className?: string;
}) {
  const t = useT();
  const box = useRef<HTMLUListElement>(null);
  useEffect(() => {
    // Only this list moves, never the page.
    const list = box.current;
    const cell = list?.querySelector<HTMLElement>("[aria-current], [data-next]");
    if (!list || !cell) return;
    const away = cell.getBoundingClientRect().top - list.getBoundingClientRect().top;
    list.scrollTop = Math.max(0, list.scrollTop + away - list.clientHeight / 3);
  }, [chosen, next]);
  const kinds = [
    episodes.some((ep) => ep.filler) && ("filler" as const),
    episodes.some((ep) => !ep.filler && ep.fillerMixed) && ("mixed" as const),
  ].filter((kind) => kind !== false);
  const list = (
    <ul
      ref={box}
      data-episode-numbers
      aria-label={t("Episodes")}
      className={`relative grid content-start gap-1.5 overflow-y-auto overscroll-contain p-0.5 [grid-template-columns:repeat(auto-fill,minmax(3rem,1fr))] ${className}`}
    >
      {episodes.map((ep) => {
        const on = ep.id === chosen;
        const { ratio, watched } = progressFor(ep);
        const name = `${ep.number}. ${ep.title || t("Episode {n}", { n: ep.number })}`;
        const mark = ep.filler ? t("Filler") : ep.fillerMixed ? t("Partly filler") : undefined;
        return (
          <li key={ep.id}>
            <button
              type="button"
              data-ep={ep.number}
              aria-current={on || undefined}
              data-next={(chosen === null && ep.id === next) || undefined}
              aria-label={[name, watched && t("Watched"), mark].filter(Boolean).join(", ")}
              title={mark}
              onClick={() => onChoose(ep)}
              onContextMenu={(e) => onContextMenu?.(e, ep)}
              className={`relative h-10 w-full overflow-hidden rounded-md text-[14px] font-medium tabular-nums transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ink ${
                on
                  ? "bg-ink text-canvas"
                  : watched
                    ? "text-ink-subtle hover:bg-elevated hover:text-ink"
                    : "bg-elevated/70 text-ink hover:bg-elevated"
              }`}
            >
              {mark && !on ? (
                <span style={{ color: FILLER_TONE, opacity: watched ? 0.75 : undefined }}>
                  {ep.number}
                </span>
              ) : (
                ep.number
              )}
              {mark && (
                <FillerDot
                  mixed={!ep.filler}
                  chosen={on}
                  className="absolute end-1 top-1 !size-[6px]"
                />
              )}
              {!on && !watched && ratio > 0.01 && (
                <span
                  aria-hidden
                  className="absolute bottom-0 start-0 h-[3px] bg-accent"
                  style={{ width: `${Math.max(8, ratio * 100)}%` }}
                />
              )}
            </button>
          </li>
        );
      })}
    </ul>
  );
  if (kinds.length === 0) return list;
  return (
    <div className="flex flex-col gap-2.5">
      {/* The numbers say it themselves; this only explains the marks to the eye. */}
      <p
        aria-hidden
        data-filler-legend
        className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[12.5px] text-ink-muted"
      >
        {kinds.map((kind) => (
          <span key={kind} className="inline-flex items-center gap-1.5">
            <FillerDot mixed={kind === "mixed"} />
            {kind === "mixed" ? t("Partly filler") : t("Filler")}
          </span>
        ))}
      </p>
      {list}
    </div>
  );
}
