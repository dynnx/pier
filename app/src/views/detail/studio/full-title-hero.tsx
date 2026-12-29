import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { DragStrip } from "@/components/drag-strip";
import { LivingColor } from "@/components/living-color";
import { Poster } from "@/components/poster";
import type { Meta } from "@/lib/cinemeta";
import { useContextMenu } from "@/lib/context-menu";
import { useT } from "@/lib/i18n";
import { useSettings } from "@/lib/settings";
import { useTransparency } from "@/lib/transparency";
import { useView } from "@/lib/view";
import { bannerArt, tooSmallForBanner, useBannerBackdropSize } from "@/views/home/studio/hero-art";
import { DetailHeroTrailer } from "../detail-hero-trailer";
import {
  StudioContextMenu,
  StudioTitleLogo,
  type HeroTrailer,
  type StudioMenuEntry,
} from "./studio-title-hero";

/** A picture's own name, whatever size of it an address asks for. */
const sameArt = (url?: string) =>
  url
    ?.replace(/(image\.tmdb\.org\/t\/p\/)[^/]+\//, "$1")
    .replace(/(images\.metahub\.space\/\w+\/)\w+\//, "$1");

/**
 * The picture behind a full screen title: the first wide one that loads and is big enough. With
 * none, the poster once, large, over a dark blend of its own colors; a poster is never stretched.
 */
function FullPicture({
  wide,
  poster,
  loading,
  tint,
  trailer,
}: {
  wide: Array<string | undefined>;
  poster?: string;
  loading: boolean;
  /** The lower picture of a page with its episodes right under it. */
  tint: boolean;
  /** Plays over the picture. */
  trailer?: ReactNode;
}) {
  const { settings } = useSettings();
  const living = useTransparency().on;
  const size = useBannerBackdropSize(settings.heroFullQuality);
  const [bad, setBad] = useState<ReadonlySet<string>>(new Set());
  const [shown, setShown] = useState<string>();
  const [badPoster, setBadPoster] = useState<string>();
  const box = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    const page = box.current?.closest<HTMLElement>(".studio-title-page");
    if (!tint || !page) return;
    page.dataset.short = "";
    return () => {
      delete page.dataset.short;
    };
  }, [tint]);
  const upright = sameArt(poster);
  const urls = useMemo(
    () => [
      ...new Set(
        wide
          .filter((url): url is string => !!url && sameArt(url) !== upright)
          .map((url) => bannerArt(url, size)),
      ),
    ],
    [wide, upright, size],
  );
  const url = urls.find((candidate) => !bad.has(candidate));
  // While the next picture loads, the one before it stays.
  const drawn = [...new Set([shown, url])].filter((x): x is string => !!x && !bad.has(x));
  const reject = (src: string) => setBad((now) => new Set(now).add(src));
  const alone = !url && !loading && !!poster && badPoster !== poster;
  return (
    <>
      <span ref={box} hidden />
      {(drawn.length > 0 || trailer) && (
        <div aria-hidden className="studio-full-art">
          {drawn.map((src) => (
            <img
              key={src}
              src={src}
              alt=""
              decoding="async"
              draggable={false}
              data-shown={src === shown ? "" : undefined}
              onLoad={(e) => {
                if (tooSmallForBanner(e.currentTarget.naturalWidth, e.currentTarget.naturalHeight))
                  reject(src);
                else if (src === url) setShown(src);
              }}
              onError={() => reject(src)}
            />
          ))}
          {trailer}
        </div>
      )}
      {(drawn.length > 0 || trailer) && <div aria-hidden className="studio-full-shade" />}
      {alone && (
        <>
          {!living && <LivingColor art={poster} />}
          <img
            src={poster}
            alt=""
            draggable={false}
            data-studio-full-poster=""
            onError={() => setBadPoster(poster)}
            className="studio-full-poster"
          />
        </>
      )}
    </>
  );
}

/**
 * Full screen title: the picture fills the window, with the name, one line of facts, two lines of
 * text and the buttons at the lower left. `row` says whether a row of cards follows, so the first
 * screen ends with it.
 */
export function FullTitleHero({
  title,
  logo,
  loading,
  wide,
  poster,
  facts,
  overview,
  actions,
  menu,
  row,
  short = false,
  sources,
  trailer,
}: {
  title: string;
  logo?: string;
  loading: boolean;
  /** Wide pictures of this title, best first. */
  wide: Array<string | undefined>;
  poster?: string;
  facts: Array<string | null | undefined | false>;
  overview?: string;
  actions: ReactNode;
  menu: StudioMenuEntry[];
  row: boolean;
  /** A lower picture, so the episodes are in view as well, and a page in its color. */
  short?: boolean;
  /** The choice of source stands below: with the episodes, or alone for a film. */
  sources?: "film" | "series";
  /** "Auto-play trailer on detail pages". */
  trailer?: HeroTrailer;
}) {
  const [front, setFront] = useState<HTMLElement | null>(null);
  const [menuAt, setMenuAt] = useState<{ x: number; y: number } | null>(null);
  const [expanded, setExpanded] = useState(false);
  const shownFacts = facts.filter((f): f is string => !!f);
  return (
    <>
      <FullPicture
        wide={wide}
        poster={poster}
        loading={loading}
        tint={short}
        trailer={trailer && <DetailHeroTrailer {...trailer} soundIn={front} />}
      />
      <section
        ref={setFront}
        className="studio-full-first"
        data-row={row ? "" : undefined}
        data-sources={sources}
        data-scroll-anchor="detail-hero"
        data-tv-hero-zone
        onContextMenu={(e) => {
          if ((e.target as Element).closest("input, textarea, [contenteditable='true']")) return;
          e.preventDefault();
          setMenuAt({ x: e.clientX, y: e.clientY });
        }}
      >
        <div className="studio-full-text">
          <StudioTitleLogo title={title} logo={logo} loading={loading} full />
          {shownFacts.length > 0 && (
            <p className="studio-full-facts">
              {shownFacts.map((fact, i) => (
                <span key={`${i}:${fact}`}>
                  {i > 0 && <span aria-hidden> · </span>}
                  <bdi>{fact}</bdi>
                </span>
              ))}
            </p>
          )}
          {overview && (
            <button
              type="button"
              dir="auto"
              aria-expanded={expanded}
              onClick={() => setExpanded((v) => !v)}
              className={`studio-full-overview ${expanded ? "" : "line-clamp-2"}`}
            >
              {overview}
            </button>
          )}
          {actions}
        </div>
        {menuAt && <StudioContextMenu at={menuAt} entries={menu} onClose={() => setMenuAt(null)} />}
      </section>
    </>
  );
}

/** Other titles, far below the film itself: upright posters with a heading, never like episodes. */
export function FullRelatedRow({ items, loading }: { items: Meta[]; loading: boolean }) {
  const t = useT();
  const { openMeta } = useView();
  const { open } = useContextMenu();
  if (items.length === 0 && !loading) return null;
  return (
    <section data-full-related="" className="flex flex-col gap-4">
      <h3 className="text-[20px] font-semibold tracking-[-0.01em] text-ink">
        {t("More like this")}
      </h3>
      {items.length === 0 ? (
        <div className="flex gap-5 overflow-hidden" aria-hidden>
          {Array.from({ length: 10 }, (_, i) => (
            <div key={i} className="w-[168px] shrink-0">
              <div className="aspect-[2/3] animate-pulse rounded-[8px] bg-elevated/40" />
            </div>
          ))}
        </div>
      ) : (
        <DragStrip itemCount={items.length}>
          {items.map((item) => (
            <button
              key={item.id}
              type="button"
              data-no-card-ring
              onClick={() => openMeta(item)}
              onContextMenu={(e) => open(e, { kind: "meta", meta: item })}
              className="group me-1 w-[168px] shrink-0 text-start focus-visible:outline-none"
            >
              <div className="overflow-hidden rounded-[8px] group-focus-visible:ring-2 group-focus-visible:ring-ink">
                <Poster src={item.poster} seed={item.id} ratio="portrait" className="" lazy />
              </div>
              <span className="mt-2.5 line-clamp-2 text-[15px] leading-snug text-ink" title={item.name}>
                <bdi>{item.name}</bdi>
              </span>
              {item.releaseInfo && (
                <span className="text-[13.5px] text-ink-subtle">
                  {item.releaseInfo.slice(0, 4)}
                </span>
              )}
            </button>
          ))}
        </DragStrip>
      )}
    </section>
  );
}

export type FullTab<T extends string> = {
  id: T;
  label: string;
  /** The part of the page it goes to. The first tab is the top of the page and has none. */
  target?: string;
};

/**
 * On a full screen title everything is on one page, so the tabs are shortcuts to its parts. The
 * marked one follows the scrolling, which also is the tab a pop-out then opens on.
 */
export function FullTabs<T extends string>({
  tabs,
  value,
  onChange,
  label,
  scrollRef,
}: {
  tabs: FullTab<T>[];
  value: T;
  onChange: (tab: T) => void;
  label: string;
  scrollRef: React.RefObject<HTMLElement | null>;
}) {
  const find = (tab: FullTab<T>) =>
    tab.target ? scrollRef.current?.querySelector<HTMLElement>(tab.target) : null;
  const go = (tab: FullTab<T>, behavior: ScrollBehavior) => {
    const main = scrollRef.current;
    if (!main) return;
    const top = () => {
      const el = find(tab);
      return el
        ? main.scrollTop + el.getBoundingClientRect().top - main.getBoundingClientRect().top - 84
        : 0;
    };
    chosen.current = true;
    onChange(tab.id);
    main.scrollTo({ top: top(), behavior });
    if (!tab.target) return;
    // Parts between here and there take their real height as they come into view.
    main.addEventListener(
      "scrollend",
      () => {
        if (Math.abs(top() - main.scrollTop) > 24) main.scrollTo({ top: top(), behavior: "auto" });
      },
      { once: true },
    );
  };

  // A chosen tab stays marked, also where the page is too short to bring its part to the top, until
  // the person scrolls.
  const chosen = useRef(false);
  useEffect(() => {
    const main = scrollRef.current;
    if (!main) return;
    const free = (e: Event) => {
      const moves =
        e instanceof KeyboardEvent
          ? /^(Arrow(Up|Down)|Page|Home|End)/.test(e.key)
          : !(e.target as Element).closest?.(".studio-full-tabs");
      if (moves) chosen.current = false;
    };
    const kinds = ["wheel", "touchmove", "pointerdown", "keydown"];
    for (const kind of kinds) main.addEventListener(kind, free, { passive: true });
    return () => kinds.forEach((kind) => main.removeEventListener(kind, free));
  }, [scrollRef]);

  // Coming from a pop-out that stood on another tab.
  useEffect(() => {
    const tab = tabs.find((x) => x.id === value);
    if (tab?.target) go(tab, "auto");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const main = scrollRef.current;
    if (!main) return;
    let frame = 0;
    const look = () => {
      frame = 0;
      if (chosen.current) return;
      const line = main.getBoundingClientRect().top + main.clientHeight * 0.45;
      const end = main.scrollTop > 0 && main.scrollTop + main.clientHeight >= main.scrollHeight - 4;
      let now = tabs[0].id;
      let at = -Infinity;
      for (const tab of tabs) {
        const top = find(tab)?.getBoundingClientRect().top;
        // The lowest part that has come up to the line; at the very end, whatever is in view.
        if (top === undefined || top <= at) continue;
        if (top <= line || (end && top < main.getBoundingClientRect().bottom)) {
          now = tab.id;
          at = top;
        }
      }
      if (now !== value) onChange(now);
    };
    const onScroll = () => {
      frame ||= requestAnimationFrame(look);
    };
    main.addEventListener("scroll", onScroll, { passive: true });
    return () => {
      cancelAnimationFrame(frame);
      main.removeEventListener("scroll", onScroll);
    };
  });

  return (
    <nav aria-label={label} className="studio-full-tabs">
      {tabs.map((tab) => (
        <button
          key={tab.id}
          type="button"
          data-tab-id={tab.id}
          aria-current={tab.id === value ? "true" : undefined}
          onClick={() =>
            go(
              tab,
              window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth",
            )
          }
        >
          {tab.label}
        </button>
      ))}
    </nav>
  );
}
