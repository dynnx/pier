import { useState } from "react";
import { Poster } from "@/components/poster";
import { formatAirDate } from "@/lib/dates";
import { useT } from "@/lib/i18n";
import { seasonArtId } from "@/lib/title-art";
import type { PickerItem } from "../series-episodes/season-arc-picker";

type T = ReturnType<typeof useT>;
const nameOf = (item: PickerItem, t: T) =>
  item.isGenericName && item.seasonNumber
    ? t("Season {n}", { n: item.seasonNumber })
    : item.name || (item.seasonNumber ? t("Season {n}", { n: item.seasonNumber }) : "");

/** What there is to know about the season, in a few words. */
export function seasonFacts(item: PickerItem | undefined, count: number, t: T): string {
  const from = item?.from && formatAirDate(item.from);
  const to = item?.to && formatAirDate(item.to);
  return [
    count === 1 ? t("{n} episode", { n: count }) : t("{n} episodes", { n: count }),
    from && to && from !== to ? `${from} – ${to}` : (from ?? item?.year),
  ]
    .filter(Boolean)
    .join(" · ");
}

/** The seasons as small pictures with their names, on one line. */
export function SeasonLine({
  titleId,
  items,
  activeKey,
  onSelect,
}: {
  /** The show, whose seasons may have a poster somebody chose. */
  titleId?: string;
  items: PickerItem[];
  activeKey: string;
  onSelect: (key: string) => void;
}) {
  const t = useT();
  const [open, setOpen] = useState(false);
  const active = items.find((i) => i.key === activeKey);
  if (items.length < 2) return null;
  const pictures = items.every((i) => i.poster);
  return (
    <div data-new="seasons" data-season-line className="flex min-w-0 flex-col gap-1">
      <div
        role="tablist"
        data-arrow-nav=""
        aria-label={t("Seasons")}
        className="-mx-2 flex gap-x-1 overflow-x-auto px-2 py-0.5 [scrollbar-width:none]"
      >
        {items.map((item) => {
          const on = item.key === activeKey;
          return (
            <button
              key={item.key}
              type="button"
              role="tab"
              aria-selected={on}
              tabIndex={on || (!active && item === items[0]) ? 0 : -1}
              onClick={() => (on ? item.overview && setOpen((v) => !v) : onSelect(item.key))}
              className={`-ms-2 me-4 flex shrink-0 items-center gap-2.5 rounded-md px-2 py-1 text-start focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ink ${on ? "text-ink" : "text-ink-subtle hover:text-ink"}`}
            >
              {pictures && (
                <span
                  className={`w-[26px] overflow-hidden rounded-[4px] ${on ? "" : "opacity-70"}`}
                >
                  <Poster
                    src={item.poster}
                    seed={
                      titleId && item.seasonNumber != null
                        ? seasonArtId(titleId, item.seasonNumber)
                        : item.key
                    }
                    ratio="portrait"
                    className=""
                    lazy
                  />
                </span>
              )}
              <span className="flex flex-col leading-[1.25]">
                <span className="text-[14.5px] font-medium">{nameOf(item, t)}</span>
                <span className="text-[12.5px] text-ink-subtle">
                  {[
                    item.count > 0 &&
                      t(item.count === 1 ? "{n} episode" : "{n} episodes", {
                        n: item.count,
                      }),
                    item.year,
                  ]
                    .filter(Boolean)
                    .join(" · ")}
                </span>
              </span>
            </button>
          );
        })}
      </div>
      {open && active?.overview && (
        <p dir="auto" className="max-w-[660px] pb-1 text-[14.5px] leading-relaxed text-ink-muted">
          {active.overview}
        </p>
      )}
    </div>
  );
}
