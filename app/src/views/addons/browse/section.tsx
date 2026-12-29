import { useRef } from "react";
import { useT } from "@/lib/i18n";
import type { AddonCover } from "@/lib/addons-store/link-kind";
import { coverLabel } from "../studio/words";
import { ThingCard } from "./card";
import { Row } from "./row";
import { Arrows, useScroller } from "./scroller";
import type { Thing } from "./things";

/** A list can hold hundreds. Past this many, "See all" is the way to the rest. */
const PAGED = 45;
const ROWS = 3;
const CARDS = 18;

export function Section({
  cover,
  things,
  columns,
  open,
  onInfo,
  onAll,
}: {
  cover: AddonCover;
  things: Thing[];
  columns: number;
  open: string | null;
  onInfo: (key: string) => void;
  onAll: (cover: AddonCover) => void;
}) {
  const t = useT();
  const list = useRef<HTMLUListElement>(null);
  const shown = things.slice(0, PAGED);
  const rows =
    columns === 1
      ? Math.min(ROWS, shown.length)
      : Math.min(ROWS, Math.ceil(shown.length / columns));
  const scroller = useScroller(list, `${shown.length}|${columns}`);
  const label = coverLabel(t, cover);
  return (
    <section className="ab-section" aria-label={label} data-section={cover}>
      <div className="ab-section-head">
        <h2>{label}</h2>
        <Arrows {...scroller} />
        <button
          type="button"
          className="ab-quiet"
          aria-label={`${t("See all")}, ${label}`}
          onClick={() => onAll(cover)}
        >
          {t("See all")}
        </button>
      </div>
      <ul
        ref={list}
        className="ab-pager"
        data-tv-nav-zone=""
        style={{ "--ab-rows": rows, "--ab-columns": columns } as React.CSSProperties}
      >
        {shown.map((thing, at) => (
          <Row
            key={thing.key}
            thing={thing}
            open={open === thing.key}
            last={at % rows === rows - 1 || at === shown.length - 1}
            onInfo={onInfo}
          />
        ))}
      </ul>
    </section>
  );
}

/** What one of the lists side by side shows before "See all". */
const SHORT = 4;

/** One kind as a short list, for standing beside two others. */
export function ShortList({
  cover,
  things,
  open,
  onInfo,
  onAll,
}: {
  cover: AddonCover;
  things: Thing[];
  open: string | null;
  onInfo: (key: string) => void;
  onAll: (cover: AddonCover) => void;
}) {
  const t = useT();
  const label = coverLabel(t, cover);
  const shown = things.slice(0, SHORT);
  return (
    <section className="ab-short" aria-label={label} data-section={cover}>
      <div className="ab-section-head">
        <h2>{label}</h2>
        <button
          type="button"
          className="ab-quiet"
          aria-label={`${t("See all")}, ${label}`}
          onClick={() => onAll(cover)}
        >
          {t("See all")}
        </button>
      </div>
      <ul data-tv-nav-zone="">
        {shown.map((thing, at) => (
          <Row
            key={thing.key}
            thing={thing}
            open={open === thing.key}
            last={at === shown.length - 1}
            onInfo={onInfo}
          />
        ))}
      </ul>
    </section>
  );
}

/** Small cards in one line that goes on to the side. */
export function CardRow({
  title,
  things,
  open,
  onInfo,
}: {
  title: string;
  things: Thing[];
  open: string | null;
  onInfo: (key: string) => void;
}) {
  const list = useRef<HTMLUListElement>(null);
  const shown = things.slice(0, CARDS);
  const scroller = useScroller(list, shown.length);
  return (
    <section className="ab-section" aria-label={title}>
      <div className="ab-section-head">
        <h2>{title}</h2>
        <Arrows {...scroller} />
      </div>
      <ul ref={list} className="ab-rail" data-tv-nav-zone="">
        {shown.map((thing) => (
          <ThingCard key={thing.key} thing={thing} open={open === thing.key} onInfo={onInfo} />
        ))}
      </ul>
    </section>
  );
}
