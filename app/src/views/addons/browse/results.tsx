import { useEffect, useMemo, useRef, useState } from "react";
import { BROWSE_ORDER, findItems, type BrowseFilter, type BrowseItem } from "@/lib/addons-store/browse";
import { useT, useUiLanguage } from "@/lib/i18n";
import { coverLabel, familyLabel } from "../studio/words";
import type { Sort } from "./menus";
import { Row } from "./row";
import { languageLine, type Thing } from "./things";

/** The items that fit the search and the filter, in the order asked for. */
export function useFound(
  things: Thing[],
  search: string,
  filter: BrowseFilter,
  sort: Sort,
): Thing[] {
  const t = useT();
  const ui = useUiLanguage();
  const texts = useMemo(
    () =>
      new Map(
        things.map(({ item }) => [
          item!.key,
          [
            item!.name,
            item!.by ?? "",
            item!.about ?? "",
            item!.from === "list" ? item!.list.name : "",
            familyLabel(item!.family),
            ...item!.covers.map((cover) => coverLabel(t, cover)),
            ...item!.langs,
            languageLine(t, ui, item!.langs),
          ].join(" "),
        ]),
      ),
    [things, t, ui],
  );
  return useMemo(() => {
    const byKey = new Map(things.map((thing) => [thing.key, thing]));
    const found = findItems(
      things.map((thing) => thing.item!),
      search,
      filter,
      (item: BrowseItem) => texts.get(item.key)!,
    );
    if (sort === "name") found.sort((a, b) => a.name.localeCompare(b.name, ui));
    if (sort === "language")
      found.sort(
        (a, b) =>
          languageLine(t, ui, a.langs).localeCompare(languageLine(t, ui, b.langs), ui) ||
          a.name.localeCompare(b.name, ui),
      );
    return found.map((item) => byKey.get(item.key)!);
  }, [things, texts, search, filter, sort, t, ui]);
}

const STEP = 60;

/** A long list draws as much as is looked at, and more as the end comes near. */
export function Results({
  things,
  byKind = false,
  open,
  onInfo,
}: {
  things: Thing[];
  /** Under the name of their kind, for a search through all of them. */
  byKind?: boolean;
  open: string | null;
  onInfo: (key: string) => void;
}) {
  const t = useT();
  const ui = useUiLanguage();
  const [limit, setLimit] = useState(STEP);
  const end = useRef<HTMLDivElement>(null);
  const more = things.length > limit;
  const kinds = useMemo(
    () =>
      BROWSE_ORDER.map((cover) => ({
        cover,
        things: things.filter((thing) => thing.item!.covers[0] === cover),
      })).filter((kind) => kind.things.length),
    [things],
  );
  useEffect(() => {
    const el = end.current;
    if (!more || !el) return;
    const watch = new IntersectionObserver(
      (seen) => {
        if (seen.some((one) => one.isIntersecting)) setLimit((n) => n + STEP);
      },
      { rootMargin: "900px" },
    );
    watch.observe(el);
    return () => watch.disconnect();
  }, [more, limit]);
  const list = (some: Thing[], left: number) => (
    <ul className="ab-list" data-tv-nav-zone="">
      {some.slice(0, left).map((thing, at) => (
        <Row
          key={thing.key}
          thing={thing}
          open={open === thing.key}
          last={at === some.length - 1}
          middle={
            <>
              <span className="ab-cell ab-cell-language">
                {languageLine(t, ui, thing.item!.langs)}
              </span>
              <span className="ab-cell ab-cell-format">{familyLabel(thing.item!.family)}</span>
            </>
          }
          onInfo={onInfo}
        />
      ))}
    </ul>
  );
  let left = limit;
  return (
    <>
      {!byKind
        ? list(things, limit)
        : kinds.map((kind) => {
            const here = left;
            left -= kind.things.length;
            return (
              here > 0 && (
                <section
                  key={kind.cover}
                  className="ab-found"
                  aria-label={coverLabel(t, kind.cover)}
                >
                  <h2>
                    {coverLabel(t, kind.cover)}
                    <span>{kind.things.length}</span>
                  </h2>
                  {list(kind.things, here)}
                </section>
              )
            );
          })}
      {more && (
        <div ref={end}>
          <button type="button" className="ab-quiet" onClick={() => setLimit((n) => n + STEP)}>
            {t("Show {count} more", {
              count: Math.min(STEP, things.length - limit),
            })}
          </button>
        </div>
      )}
    </>
  );
}
