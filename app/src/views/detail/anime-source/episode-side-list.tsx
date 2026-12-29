import { Check } from "lucide-react";
import { useEffect, useRef } from "react";
import { Poster } from "@/components/poster";
import { useT } from "@/lib/i18n";
import type { KitsuEpisode } from "@/lib/providers/kitsu";
import { FillerBadge } from "../badges";
import { SPOILER_TEXT_CLASS, SPOILER_THUMB_CLASS, type SpoilerMask } from "@/lib/spoilers";

/** The season as a narrow list beside something: one episode is chosen. */
export function EpisodeSideList({
  episodes,
  chosen,
  onChoose,
  progressFor,
  spoilerFor,
  onContextMenu,
  pictures = false,
  columns = false,
  className = "",
}: {
  episodes: KitsuEpisode[];
  chosen: number | null;
  onChoose: (ep: KitsuEpisode) => void;
  progressFor: (ep: KitsuEpisode) => { ratio: number; watched: boolean };
  spoilerFor?: (ep: KitsuEpisode) => SpoilerMask;
  onContextMenu?: (e: React.MouseEvent, ep: KitsuEpisode) => void;
  pictures?: boolean;
  /** Several next to each other, where there is width for it. */
  columns?: boolean;
  className?: string;
}) {
  const t = useT();
  const box = useRef<HTMLUListElement>(null);
  useEffect(() => {
    // Only this list moves, never the page.
    const list = box.current;
    const row = list?.querySelector<HTMLElement>("[aria-current]");
    if (!list || !row) return;
    const away = row.getBoundingClientRect().top - list.getBoundingClientRect().top;
    list.scrollTop = Math.max(0, list.scrollTop + away - list.clientHeight / 3);
  }, [chosen]);
  return (
    <ul
      ref={box}
      aria-label={t("Episodes")}
      className={`relative ${columns ? "grid content-start gap-x-6 sm:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-4" : "flex flex-col"} overflow-y-auto overscroll-contain ${className}`}
    >
      {episodes.map((ep, i) => {
        const on = ep.id === chosen;
        const next = chosen !== null && episodes[i - 1]?.id === chosen;
        const { ratio, watched } = progressFor(ep);
        const mask = spoilerFor?.(ep);
        return (
          <li
            key={ep.id}
            style={{
              contentVisibility: "auto",
              containIntrinsicSize: `auto ${pictures ? 72 : 44}px`,
            }}
          >
            <button
              type="button"
              data-ep={ep.number}
              aria-current={on || undefined}
              onClick={() => onChoose(ep)}
              onContextMenu={(e) => onContextMenu?.(e, ep)}
              className={`flex w-full items-center gap-3 rounded-lg px-2 text-start transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ink ${pictures ? "py-2" : "min-h-11 py-1.5"} ${
                on ? "bg-elevated text-ink" : "text-ink-muted hover:bg-elevated/50 hover:text-ink"
              }`}
            >
              {pictures ? (
                <span className="relative block w-[100px] shrink-0 overflow-hidden rounded-md">
                  <span className={`block ${mask?.thumb ? SPOILER_THUMB_CLASS : ""}`}>
                    <Poster
                      src={ep.thumbnail ?? undefined}
                      seed={String(ep.id)}
                      ratio="landscape"
                      lazy
                      fallbacks={[ep.thumbnailFallback]}
                    />
                  </span>
                  {ratio > 0.01 && !watched && (
                    <span className="absolute inset-x-0 bottom-0 h-[3px] bg-black/55">
                      <span
                        className="block h-full bg-accent"
                        style={{ width: `${Math.max(2, ratio * 100)}%` }}
                      />
                    </span>
                  )}
                </span>
              ) : (
                <span className="w-6 shrink-0 text-end text-[13px] tabular-nums text-ink-subtle">
                  {ep.number}
                </span>
              )}
              <span className="flex min-w-0 flex-1 flex-col">
                <span
                  className={`text-[13.5px] ${pictures ? "line-clamp-2" : "truncate"} ${on ? "font-semibold" : ""} ${mask?.title ? SPOILER_TEXT_CLASS : ""}`}
                >
                  {ep.title || t("Episode {n}", { n: ep.number })}
                </span>
                {pictures && (
                  <span className="flex flex-wrap items-center gap-x-2 text-[12px] text-ink-subtle">
                    {[
                      next && t("Up Next"),
                      `E${ep.number}`,
                      ep.length ? t("{n} min", { n: ep.length }) : "",
                    ]
                      .filter(Boolean)
                      .join(" · ")}
                    {(ep.filler || ep.fillerMixed) && <FillerBadge mixed={!ep.filler} />}
                  </span>
                )}
              </span>
              {watched && (
                <Check
                  size={14}
                  strokeWidth={2.6}
                  aria-label={t("Watched")}
                  className="shrink-0 text-success"
                />
              )}
            </button>
          </li>
        );
      })}
    </ul>
  );
}
