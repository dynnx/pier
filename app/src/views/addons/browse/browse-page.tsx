import {
  useDeferredValue,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
  type RefObject,
} from "react";
import { ChevronLeft } from "lucide-react";
import {
  NO_FILTER,
  sectionsOf,
  type BrowseFilter,
  type BrowseItem,
  type BrowseSection,
} from "@/lib/addons-store/browse";
import type { AddonCover } from "@/lib/addons-store/link-kind";
import { pushBackHandler } from "@/lib/back-intercept";
import { useT } from "@/lib/i18n";
import { useSessionState } from "@/lib/session-state";
import type { RepoItem } from "@/views/plugins/studio/shared";
import { coverLabel } from "../studio/words";
import { Banner } from "./banner";
import { filterCount, FilterMenu, SortMenu, type Sort } from "./menus";
import { Recommended } from "./recommended";
import { Results, useFound } from "./results";
import { SearchBox } from "./search";
import { CardRow, Section, ShortList } from "./section";
import { Shelf } from "./shelf";
import { slidesOf } from "./slides";
import type { Mine, Thing, Things } from "./things";
import "./browse.css";

/** One kind, or one list the person added, with everything in it. Without one it is "All". */
export type BrowseView = { cover: AddonCover } | { list: string };

/** How many columns the sections get, by the room there really is. */
function useColumns(ref: RefObject<HTMLElement | null>): number {
  const [columns, setColumns] = useState(3);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const look = () => {
      const width = el.clientWidth;
      if (width) setColumns(width < 560 ? 1 : width < 960 ? 2 : 3);
    };
    look();
    const watch = new ResizeObserver(look);
    watch.observe(el);
    return () => watch.disconnect();
  }, [ref]);
  return columns;
}

export function BrowsePage({
  active,
  covered,
  things: { all: things, mine, inList },
  repos,
  open,
  onInfo,
  query,
  onQuery,
  view: asked,
  onView,
  onAdd,
  installedIds,
  onRepos,
  onChanged,
  scrollRef,
}: {
  /** The page is the one on screen. */
  active: boolean;
  /** A window stands in front of the page. */
  covered: boolean;
  things: Things;
  repos: RepoItem[];
  /** The add-on whose window is open. */
  open: string | null;
  onInfo: (key: string) => void;
  query: string;
  onQuery: (query: string) => void;
  view: BrowseView | null;
  onView: (view: BrowseView | null) => void;
  onAdd: () => void;
  installedIds: ReadonlySet<string>;
  onRepos?: () => void;
  onChanged: () => void;
  scrollRef: RefObject<HTMLDivElement | null>;
}) {
  const t = useT();
  const root = useRef<HTMLDivElement>(null);
  const columns = useColumns(root);
  const kinds = useMemo(
    () => sectionsOf(things.map((thing) => thing.item!)).map(({ cover }) => cover),
    [things],
  );
  // A kind can go away with the list it came from. What is left then is All.
  const view = asked && "cover" in asked && !kinds.includes(asked.cover) ? null : asked;
  const kind = view && "cover" in view ? view.cover : null;
  const list = view && "list" in view ? view.list : null;
  const only = list ? repos.find(({ repo }) => repo.url === list)?.repo : undefined;

  const [recommending, setRecommending] = useState(false);

  // Back from a kind goes to the same place on the page, and to the button that led there.
  const left = useRef<{ top: number; from: "tab" | "banner" | AddonCover }>({
    top: 0,
    from: "tab",
  });
  const openKind = (cover: AddonCover, from: "tab" | "banner" | AddonCover) => {
    if (!view) left.current = { top: scrollRef.current?.scrollTop ?? 0, from };
    else left.current.from = from;
    onView({ cover });
  };
  const place = kind ?? list;
  const was = useRef(place);
  // The tabs keep the focus and the page its place; every other way there or back moves both.
  const byTab = useRef(false);
  useLayoutEffect(() => {
    if (was.current === place) return;
    was.current = place;
    const tab = byTab.current;
    byTab.current = false;
    const page = scrollRef.current;
    if (!page || tab) return;
    const at = (what: string) => root.current?.querySelector<HTMLElement>(what);
    if (list) {
      page.scrollTop = 0;
      at("h1")?.focus({ preventScroll: true });
      return;
    }
    if (kind) {
      const above =
        (at(".ab-banner-foot")?.getBoundingClientRect().top ?? 0) -
        page.getBoundingClientRect().top;
      if (above < 0) page.scrollTop += above;
      at(".ab-kind h2")?.focus({ preventScroll: true });
      return;
    }
    page.scrollTop = left.current.top;
    const { from } = left.current;
    (
      (from === "banner"
        ? at("[data-on] :is(.ab-slide-more, .ab-solid)")
        : from !== "tab" && at(`[data-section="${from}"] .ab-section-head .ab-quiet`)) ||
      at('[data-kind="all"]')
    )?.focus({ preventScroll: true });
  }, [place, kind, list, scrollRef]);
  const leave = useRef(onView);
  leave.current = onView;
  const within = view !== null;
  useEffect(() => {
    if (!active || !within || covered) return;
    return pushBackHandler(() => {
      leave.current(null);
      return true;
    });
  }, [active, within, covered]);

  return (
    <div ref={root} className="ab-page" data-columns={columns}>
      {list ? (
        <ListView
          key={list}
          title={only?.name ?? t("Add-ons")}
          things={inList(list)}
          loading={!!only?.loading}
          problem={only?.error ?? null}
          open={open}
          onInfo={onInfo}
          onBack={() => onView(null)}
          onAdd={onAdd}
        />
      ) : query.trim() ? (
        <Found
          things={things}
          query={query}
          open={open}
          onInfo={onInfo}
          onClear={() => onQuery("")}
          onAdd={onAdd}
        />
      ) : (
        <Front
          things={things}
          mine={mine}
          repos={repos}
          kinds={kinds}
          kind={kind}
          columns={columns}
          open={open}
          held={!active || covered || recommending}
          onInfo={onInfo}
          onKind={(cover) => {
            byTab.current = cover !== kind;
            if (cover) openKind(cover, "tab");
            else onView(null);
          }}
          onAll={openKind}
          onAdd={onAdd}
          recommended={
            <Recommended
              repos={repos}
              installedIds={installedIds}
              open={recommending && active}
              onOpen={setRecommending}
              onRepos={onRepos}
              onChanged={onChanged}
            />
          }
        />
      )}
    </div>
  );
}

type Part = { look: "short"; kinds: BrowseSection[] } | { look: "pages"; kind: BrowseSection };

/**
 * The kinds as short lists beside each other: three, then films and shows over the whole width,
 * then the rest. One left on its own gets the whole width too.
 */
export function arrange(kinds: BrowseSection[]): Part[] {
  const films = kinds.find(({ cover, items }) => cover === "video" && items.length > 4);
  const others = kinds.filter((kind) => kind !== films);
  const parts: Part[] = [];
  for (let at = 0; at < others.length; at += 3) {
    const group = others.slice(at, at + 3);
    parts.push(
      group.length > 1 ? { look: "short", kinds: group } : { look: "pages", kind: group[0]! },
    );
  }
  if (films) parts.splice(1, 0, { look: "pages", kind: films });
  return parts;
}

function Front({
  things,
  mine,
  repos,
  kinds,
  kind,
  columns,
  open,
  held,
  onInfo,
  onKind,
  onAll,
  onAdd,
  recommended,
}: {
  things: Thing[];
  mine: Mine[];
  repos: RepoItem[];
  /** Every kind there is something of. */
  kinds: AddonCover[];
  kind: AddonCover | null;
  columns: number;
  open: string | null;
  held: boolean;
  onInfo: (key: string) => void;
  onKind: (kind: AddonCover | null) => void;
  onAll: (cover: AddonCover, from: "banner" | AddonCover) => void;
  onAdd: () => void;
  recommended: ReactNode;
}) {
  const t = useT();
  const seeAll = (cover: AddonCover) => onAll(cover, cover);
  const byKey = new Map(things.map((thing) => [thing.key, thing]));
  const free = things.filter((thing) => thing.item!.from === "free");
  // The libraries Pier comes with have a row of their own; a kind with nothing else needs no list.
  const sections = sectionsOf(things.map((thing) => thing.item!)).filter(({ items }) =>
    items.some((item) => item.from !== "free"),
  );
  const thingsOf = (items: BrowseItem[]) => items.map((item) => byKey.get(item.key)!);
  const parts = arrange(sections);
  const reading = repos.some(({ repo }) => repo.loading && !repo.entries.length);
  const down = repos.filter(({ repo }) => repo.error && !repo.loading);
  return (
    <>
      {mine.length > 0 && <Shelf mine={mine} onInfo={onInfo} />}
      <Banner
        slides={slidesOf(t, things)}
        kinds={kinds}
        kind={kind}
        held={held}
        onInfo={onInfo}
        onKind={onKind}
        onSection={(cover) => onAll(cover, "banner")}
        onLink={onAdd}
      />
      {down.map((item) => (
        <Down key={`${item.adapter.kind}|${item.repo.url}`} {...item} />
      ))}
      {reading && (
        <p className="ab-note" role="status">
          {t("Reading the list…")}
        </p>
      )}
      {kind ? (
        <KindList
          key={kind}
          kind={kind}
          things={things.filter((thing) => thing.item!.covers.includes(kind))}
          open={open}
          onInfo={onInfo}
          onAdd={onAdd}
        />
      ) : (
        <>
          {recommended}
          {free.length > 0 && (
            <CardRow title={t("Good to start with")} things={free} open={open} onInfo={onInfo} />
          )}
          {parts.map((part) =>
            part.look === "short" ? (
              <div key={part.kinds[0]!.cover} className="ab-trio" data-count={part.kinds.length}>
                {part.kinds.map(({ cover, items }) => (
                  <ShortList
                    key={cover}
                    cover={cover}
                    things={thingsOf(items)}
                    open={open}
                    onInfo={onInfo}
                    onAll={seeAll}
                  />
                ))}
              </div>
            ) : (
              <Section
                key={part.kind.cover}
                cover={part.kind.cover}
                things={thingsOf(part.kind.items)}
                columns={columns}
                open={open}
                onInfo={onInfo}
                onAll={seeAll}
              />
            ),
          )}
        </>
      )}
      {!repos.length && (
        <section className="ab-section ab-more">
          <h2>{t("Add more")}</h2>
          <p>
            {t(
              "Pier comes with free libraries only. Paste the link of an add-on, or of a list of add-ons, and what is in it shows up here.",
            )}
          </p>
          <button type="button" className="ab-solid" onClick={onAdd}>
            {t("Add by link")}
          </button>
        </section>
      )}
    </>
  );
}

/** A list that did not answer. What Pier knew of it is still on the page. */
function Down({ repo, adapter }: RepoItem) {
  const t = useT();
  const [busy, setBusy] = useState(false);
  return (
    <p className="ab-note" role="status">
      <span>
        {t(
          repo.entries.length
            ? "{name} did not answer. This is what it had last time."
            : "{name} did not answer.",
          { name: repo.name },
        )}
      </span>
      <button
        type="button"
        className="ab-quiet"
        disabled={busy}
        onClick={() => {
          setBusy(true);
          void adapter
            .refreshRepo(repo.url)
            .catch(() => undefined)
            .finally(() => setBusy(false));
        }}
      >
        {t("Try again")}
      </button>
    </p>
  );
}

function Found({
  things,
  query,
  open,
  onInfo,
  onClear,
  onAdd,
}: {
  things: Thing[];
  query: string;
  open: string | null;
  onInfo: (key: string) => void;
  onClear: () => void;
  onAdd: () => void;
}) {
  const t = useT();
  const [filter, setFilter] = useSessionState<BrowseFilter>("addons.browse.filter", NO_FILTER);
  const search = useDeferredValue(query);
  const found = useFound(things, search, filter, "suggested");
  return (
    <>
      <div className="ab-bar">
        <p role="status">
          {t(found.length === 1 ? "{count} result" : "{count} results", {
            count: found.length,
          })}
        </p>
        <FilterMenu
          items={things.map((thing) => thing.item!)}
          value={filter}
          onChange={setFilter}
        />
      </div>
      {found.length ? (
        <Results key={search} byKind things={found} open={open} onInfo={onInfo} />
      ) : (
        <Nothing
          search={search}
          onClear={onClear}
          onClearFilter={filterCount(filter) ? () => setFilter(NO_FILTER) : undefined}
          onAdd={onAdd}
        />
      )}
    </>
  );
}

/** Everything of one kind, under its tab. */
function KindList({
  kind,
  things,
  open,
  onInfo,
  onAdd,
}: {
  kind: AddonCover;
  things: Thing[];
  open: string | null;
  onInfo: (key: string) => void;
  onAdd: () => void;
}) {
  const t = useT();
  const [sort, setSort] = useState<Sort>("suggested");
  const [filter, setFilter] = useState<BrowseFilter>(NO_FILTER);
  const found = useFound(things, "", filter, sort);
  return (
    <section className="ab-kind" role="tabpanel" aria-label={coverLabel(t, kind)}>
      <div className="ab-tools">
        <h2 tabIndex={-1}>{coverLabel(t, kind)}</h2>
        <span className="ab-count" role="status">
          {found.length}
        </span>
        <SortMenu value={sort} onChange={setSort} />
        <FilterMenu
          items={things.map((thing) => thing.item!)}
          value={filter}
          onChange={setFilter}
        />
      </div>
      {found.length ? (
        <Results key={sort} things={found} open={open} onInfo={onInfo} />
      ) : (
        <Nothing
          search=""
          onClear={() => undefined}
          onClearFilter={filterCount(filter) ? () => setFilter(NO_FILTER) : undefined}
          onAdd={onAdd}
        />
      )}
    </section>
  );
}

/** One list the person added, on a page of its own. */
function ListView({
  title,
  things,
  loading,
  problem,
  open,
  onInfo,
  onBack,
  onAdd,
}: {
  title: string;
  things: Thing[];
  loading: boolean;
  problem: string | null;
  open: string | null;
  onInfo: (key: string) => void;
  onBack: () => void;
  onAdd: () => void;
}) {
  const t = useT();
  const [sort, setSort] = useState<Sort>("suggested");
  const [filter, setFilter] = useState<BrowseFilter>(NO_FILTER);
  const [query, setQuery] = useState("");
  const search = useDeferredValue(query);
  const found = useFound(things, search, filter, sort);
  return (
    <>
      <div className="ab-tools">
        <button
          type="button"
          className="ab-arrow ab-back"
          aria-label={t("common.back")}
          onClick={onBack}
        >
          <ChevronLeft className="dir-icon" aria-hidden />
        </button>
        <h1 tabIndex={-1} dir="auto">
          {title}
        </h1>
        <span className="ab-count" role="status">
          {found.length}
        </span>
        <SortMenu value={sort} onChange={setSort} />
        <FilterMenu
          items={things.map((thing) => thing.item!)}
          value={filter}
          onChange={setFilter}
        />
        <SearchBox value={query} onChange={setQuery} label={t("Search add-ons")} />
      </div>
      {problem && (
        <p className="ab-note" role="status">
          {t("{name} did not answer.", { name: title })}
        </p>
      )}
      {found.length ? (
        <Results key={`${search}|${sort}`} things={found} open={open} onInfo={onInfo} />
      ) : loading ? (
        <p className="ab-note" role="status">
          {t("Reading the list…")}
        </p>
      ) : (
        <Nothing
          search={search}
          onClear={() => setQuery("")}
          onClearFilter={filterCount(filter) ? () => setFilter(NO_FILTER) : undefined}
          onAdd={onAdd}
        />
      )}
    </>
  );
}

function Nothing({
  search,
  onClear,
  onClearFilter,
  onAdd,
}: {
  search: string;
  onClear: () => void;
  onClearFilter?: () => void;
  onAdd: () => void;
}): ReactNode {
  const t = useT();
  const words = search.trim();
  return (
    <div className="ab-nothing">
      <h2 dir="auto">
        {words ? t("Nothing for “{query}”", { query: words }) : t("Nothing here yet")}
      </h2>
      <div>
        {onClearFilter && (
          <button type="button" className="ab-quiet" onClick={onClearFilter}>
            {t("Clear the filter")}
          </button>
        )}
        {words && (
          <button type="button" className="ab-quiet" onClick={onClear}>
            {t("Clear the search")}
          </button>
        )}
        <button type="button" className="ab-quiet" onClick={onAdd}>
          {t("Add by link")}
        </button>
      </div>
    </div>
  );
}
