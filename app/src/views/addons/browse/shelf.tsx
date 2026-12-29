import { useLayoutEffect, useRef } from "react";
import { useT } from "@/lib/i18n";
import { AddonIcon } from "./icon";
import { Arrows, calm, useScroller } from "./scroller";
import type { Mine } from "./things";

/** What the person has, as small pictures. A new one lands at the start and the rest make room. */
export function Shelf({ mine, onInfo }: { mine: Mine[]; onInfo: (key: string) => void }) {
  const t = useT();
  const list = useRef<HTMLUListElement>(null);
  const places = useRef<Map<string, number> | null>(null);
  const scroller = useScroller(list, mine.length);
  const order = mine.map((one) => one.key).join("\n");
  useLayoutEffect(() => {
    const el = list.current;
    if (!el) return;
    const before = places.current;
    const now = new Map<string, number>();
    for (const child of el.children as HTMLCollectionOf<HTMLElement>)
      now.set(child.dataset.mine!, child.offsetLeft);
    places.current = now;
    if (!before || calm()) return;
    const ease = getComputedStyle(el).getPropertyValue("--ab-spring") || "ease-out";
    for (const child of el.children as HTMLCollectionOf<HTMLElement>) {
      const old = before.get(child.dataset.mine!);
      const at = now.get(child.dataset.mine!)!;
      if (old === undefined)
        child.animate?.(
          [
            { opacity: 0, transform: "translateY(-16px) scale(.86)" },
            { opacity: 1, offset: 0.35 },
            { opacity: 1, transform: "none" },
          ],
          { duration: 620, easing: ease },
        );
      else if (old !== at)
        child.animate?.([{ transform: `translateX(${old - at}px)` }, { transform: "none" }], {
          duration: 520,
          easing: ease,
        });
    }
  }, [order]);
  return (
    <section className="ab-yours" aria-label={t("Yours")}>
      <div className="ab-section-head">
        <h2>{t("Yours")}</h2>
        <Arrows {...scroller} />
      </div>
      <ul ref={list} className="ab-shelf" data-tv-nav-zone="">
        {mine.map((one) => (
          <li key={one.key} data-mine={one.key}>
            <button
              type="button"
              title={one.name}
              data-off={!one.on || undefined}
              onClick={() => onInfo(one.key)}
            >
              <AddonIcon name={one.name} src={one.icon} />
              <b dir="auto">{one.name}</b>
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}
