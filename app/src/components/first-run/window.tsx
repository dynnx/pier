import {
  AudioLines,
  Bell,
  Captions,
  ChevronLeft,
  ChevronRight,
  Ellipsis,
  Info,
  LibraryBig,
  Maximize,
  PanelLeft,
  Pause,
  Play,
  RotateCcw,
  RotateCw,
  Search,
} from "lucide-react";
import { Component, Fragment, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { useSidebarNavigation } from "@/chrome/context-page-navigation";
import type { NavCustomization, NavItemId } from "@/chrome/nav-items";
import { resolveSidebarNavigation } from "@/chrome/navigation-policy";
import { groupRailEntries } from "@/chrome/studio/rail-groups";
import { railIcon } from "@/chrome/studio/rail-icons";
import { HarborMark } from "@/components/icons/harbor-mark";
import type { SourceKind } from "@/lib/anime-source";
import { SourceLine } from "@/views/detail/anime-source/source-line";
import { LivingColor } from "@/components/living-color";
import type { FilmLanguage } from "@/lib/first-run/films";
import type { Source } from "@/lib/first-run/sources";
import type { TasteTitle } from "@/lib/first-run/taste-titles";
import { t, useUiLanguage } from "@/lib/i18n";
import { isMacDesktop } from "@/lib/platform";
import type { Profile } from "@/lib/profiles";
import type { StudioTopStyle } from "@/lib/theme";
import * as A from "./art";
import { SUBLING_ICON } from "./film-player";
import { COLOR, LINE, MEANS, OWN, Ruby } from "./lines";
import { useLanguageName } from "./still";

/*
 * Pier in a window, as the answers make it: the menu is the real one's own pages in the real one's
 * classes, and Home has only rows Pier has. It is a picture: nothing in it can be reached.
 */

export type Menu = "classic" | "floating" | "icons" | "top";
export type Shown = {
  step: "welcome" | "into" | "watch" | "sources" | "taste" | "yours" | "things";
  done: boolean;
  /** Offered interests that are in the menu, the last one chosen first. */
  into: NavItemId[];
  /** The one chosen last. */
  last?: NavItemId;
  nav: NavCustomization;
  learning: boolean;
  /** Where Pier plays from; empty until something is chosen. */
  from: Source[];
  film: FilmLanguage;
  size: number;
  both: boolean;
  picks: TasteTitle[];
  titles: TasteTitle[];
  /** What is watched most now, in order; empty until it is known. */
  top: TasteTitle[];
  menu: Menu;
  look: StudioTopStyle;
  glow: boolean;
  /** Names of connected places. */
  sources: string[];
  synced: boolean;
  me: Profile | null;
  kid?: Profile;
};

/** The window is only a picture: if it fails, setup goes on without it. */
export class OnlyAPicture extends Component<{ children: ReactNode }, { gone: boolean }> {
  state = { gone: false };
  static getDerivedStateFromError() {
    return { gone: true };
  }
  render() {
    return this.state.gone ? null : this.props.children;
  }
}

export const still = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches;

/** Things already there glide to their new place, new ones come up into theirs. */
function useGlide<T extends HTMLElement>() {
  const ref = useRef<T | null>(null);
  const last = useRef<Map<Element, [number, number]>>(new Map());
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const now = new Map<Element, [number, number]>();
    const first = !last.current.size;
    for (const c of [...el.children] as HTMLElement[]) {
      const to: [number, number] = [c.offsetLeft, c.offsetTop];
      now.set(c, to);
      if (first) continue;
      const was = last.current.get(c);
      const how = { duration: 300, easing: "cubic-bezier(.2,.8,.2,1)" };
      if (!was) c.animate?.(still() ? [{ opacity: 0 }, { opacity: 1 }] : [{ opacity: 0, transform: "translateY(18px)" }, { opacity: 1, transform: "none" }], how);
      else if (!still() && (was[0] !== to[0] || was[1] !== to[1]) && Math.abs(was[1] - to[1]) < 1400)
        c.animate?.([{ transform: `translate(${was[0] - to[0]}px, ${was[1] - to[1]}px)` }, { transform: "none" }], how);
    }
    last.current = now;
  });
  return ref;
}


/** A picture with its name behind it, for the moment before it comes and the day it does not. */
export function Pic({ src, name, className = "", lazy }: { src: string; name?: string; className?: string; lazy?: boolean }) {
  const [ready, setReady] = useState("");
  const ok = ready === src;
  return (
    <>
      {name && !ok && <span className="su-pic-name">{name}</span>}
      <img
        key={src}
        src={src || undefined}
        loading={lazy ? "lazy" : undefined}
        alt=""
        draggable={false}
        decoding="async"
        data-ok={ok || undefined}
        ref={(el) => {
          if (el?.complete && el.naturalWidth && !ok) setReady(src);
        }}
        onLoad={() => setReady(src)}
        className={`su-pic ${className}`}
      />
    </>
  );
}


const ITEM = "studio-rail-item relative h-[var(--studio-rail-row)] shrink-0 rounded-[12px] hover:bg-[var(--studio-hover)] hover:text-ink";
const cls = (open: boolean) => `${ITEM} ${open ? "flex w-full min-w-0 items-center gap-3 px-2.5" : "grid w-[var(--studio-rail-item-w)] place-items-center"}`;
const NAME = "min-w-0 flex-1 truncate text-start text-[15px] font-medium";


const line = { size: 20, strokeWidth: 1.8 } as const;

function RailRow({
  id,
  icon,
  name,
  open,
  more,
  current,
  under,
}: {
  id?: string;
  icon: ReactNode;
  name: string;
  open: boolean;
  more?: boolean;
  current?: boolean;
  /** A page inside the list above it. */
  under?: boolean;
}) {
  return (
    <span data-menu-item={id} className={`flex min-w-0 ${open ? "w-full" : ""} ${under && open ? "ps-7" : ""}`}>
      <span className={`${cls(open)} ${current ? "su-is-here text-ink" : "text-ink-muted"}`}>
        <span className="studio-menu-icon shrink-0">{icon}</span>
        {open && <span className={NAME}>{name}</span>}
        {open && more && <ChevronRight size={15} className="dir-icon shrink-0 text-ink-subtle" />}
      </span>
    </span>
  );
}

/** As the menu writes it. */
const nameOf = ({ id, label }: { id: string; label: string }) => t(id === "shows" ? "TV" : label);

/** The real menu's own pages and lists. */
function useMenu(p: Shown) {
  const { items, policy } = useSidebarNavigation();
  const { pinned, groups } = groupRailEntries(resolveSidebarNavigation(items, p.nav, policy));
  return {
    pinned: pinned.map(({ item }) => item),
    groups: groups
      .map((g) => ({ id: g.id, pages: g.entries.map(({ item }) => item) }))
      .filter((g) => g.pages.length > 0),
  };
}
const GROUP = {
  library: ["chrome.sectionLibrary", <LibraryBig {...line} />],
  more: ["common.more", <Ellipsis {...line} />],
} as const;

function Face({ of: who, size = 36 }: { of: Profile | null; size?: number }) {
  const box = { width: size, height: size };
  if (who?.avatar)
    return <img src={who.avatar} alt="" style={box} className="shrink-0 rounded-full object-cover" />;
  return (
    <span
      className="grid shrink-0 place-items-center rounded-full text-xs font-semibold text-white"
      style={{ ...box, background: who?.color ?? "#60a5fa" }}
    >
      {who?.name.slice(0, 1).toUpperCase()}
    </span>
  );
}

function Foot({ p, open }: { p: Shown; open: boolean }) {
  return (
    <div data-rail-foot className={`flex shrink-0 flex-col gap-0.5 pt-2 ${open ? "items-stretch px-2.5" : "items-center"}`}>
      <RailRow icon={<Bell {...line} />} name={t("Notifications")} open={open} />
      <div className={`flex h-[46px] items-center gap-2.5 ${open ? "px-1.5" : "justify-center"}`}>
        <Face of={p.me} />
        {open && (
          <span className="min-w-0 flex-1 leading-tight">
            <span className="block truncate text-start text-[15px] text-ink">{p.me?.name}</span>
            {p.synced && <span className="su-come block truncate text-[12px] text-ink-subtle">{t("On all your devices")}</span>}
          </span>
        )}
        {open && p.kid && <span className="su-come flex"><Face of={p.kid} /></span>}
      </div>
    </div>
  );
}

function Rail({ p }: { p: Shown }) {
  const open = p.menu !== "icons";
  const list = useGlide<HTMLDivElement>();
  const { pinned, groups } = useMenu(p);
  return (
    <>
      {open && <div aria-hidden className="w-[var(--studio-rail-w)] shrink-0" />}
      <aside
        data-studio-rail="true"
        data-studio-menu-panel={open ? p.menu : undefined}
        data-icon-rail={open ? undefined : "true"}
        className={`flex flex-col ${open ? "absolute z-[60] items-stretch" : "relative z-[60] h-full w-[var(--studio-rail-w)] shrink-0 items-center bg-canvas pb-4"}`}
      >
        {open && <div aria-hidden data-panel-glass className="absolute inset-0 -z-10 rounded-[inherit]" />}
        {open ? (
          <>
            <div className="flex h-10 shrink-0 items-center justify-end pe-2.5 ps-4">
              <span className="grid h-8 w-8 place-items-center text-ink-muted"><PanelLeft size={18} strokeWidth={1.8} className="dir-icon" /></span>
            </div>
            <div className="shrink-0 px-3 pb-3">
              <span dir="ltr" className="flex h-12 w-full items-center gap-0.5 px-1.5 text-ink">
                <HarborMark className="h-10 w-10 shrink-0" />
                <span className="translate-y-[2px] whitespace-nowrap text-[42px] font-medium leading-none tracking-tight" style={{ fontFamily: 'Fraunces, "Iowan Old Style", Georgia, serif' }}>Pier</span>
              </span>
            </div>
            <div className="shrink-0 px-2.5 pb-3">
              <span data-harbor-search="true" className={`${cls(true)} text-ink-muted`}>
                <Search {...line} className="shrink-0" />
                <span className={NAME}>{t("Search")}</span>
              </span>
            </div>
          </>
        ) : (
          <>
            <div className="h-[var(--studio-bar-h)] w-full shrink-0" />
            <span className="grid h-11 w-11 shrink-0 place-items-center text-ink"><HarborMark className="h-7 w-7" /></span>
          </>
        )}
        <div ref={list} className={`studio-rail-list relative flex min-h-0 flex-1 flex-col gap-[var(--studio-rail-gap)] overflow-hidden pb-1.5 pt-[var(--studio-rail-top)] ${open ? "items-stretch px-2.5" : "items-center"}`}>
          {!open && <RailRow key="search" icon={<Search {...line} />} name={t("Search")} open={false} />}
          {pinned.map((item) => (
            <RailRow key={item.id} id={item.id} icon={railIcon(item.id, item.id === "home", 20)} name={nameOf(item)} open={open} current={item.id === "home"} />
          ))}
          {groups.flatMap(({ id, pages }) => {
            if (pages.length === 1 && id !== "more")
              return [<RailRow key={pages[0].id} id={pages[0].id} icon={railIcon(pages[0].id, false, 20)} name={nameOf(pages[0])} open={open} />];
            return [
              <RailRow key={id} id={id === "more" ? id : undefined} icon={GROUP[id][1]} name={t(GROUP[id][0])} open={open} more />,
              // Which list a chosen page is in, while that is the question.
              ...(p.step === "into" && open
                ? pages
                    .filter((page) => p.into.includes(page.id))
                    .map((page) => (
                      <RailRow key={page.id} id={page.id} icon={railIcon(page.id, false, 18)} name={nameOf(page)} open under />
                    ))
                : []),
            ];
          })}
        </div>
        <Foot p={p} open={open} />
      </aside>
    </>
  );
}

function TopMenu({ p }: { p: Shown }) {
  const nav = useGlide<HTMLElement>();
  const { pinned, groups } = useMenu(p);
  const icons = p.look === "icons" || p.look === "one" || p.look === "slide";
  const item = (key: string, name: string, icon: ReactNode, current?: boolean) => (
    <span key={key} data-menu-item={key} className="studio-top-item" data-plain="" data-current={current ? "" : undefined}>
      {icons && <span className="studio-top-icon">{icon}</span>}
      <span className="studio-top-name">{name}</span>
    </span>
  );
  return (
    <header data-studio-topbar={p.look} className="absolute inset-x-0 top-0 z-[55] h-[var(--studio-bar-h)]">
      <div className="flex h-full items-center justify-center">
        <nav ref={nav} data-studio-topnav={p.look} className="flex items-center gap-0.5">
          <span className="studio-top-item"><span className="studio-top-icon"><Search size={18} strokeWidth={1.8} /></span></span>
          {pinned.slice(0, 8).map((i) => item(i.id, nameOf(i), railIcon(i.id, i.id === "home", 18), i.id === "home"))}
          {groups.map(({ id }) => item(id, t(GROUP[id][0]), GROUP[id][1]))}
          <span key="me" className="mx-1 flex"><Face of={p.me} size={26} /></span>
        </nav>
      </div>
    </header>
  );
}

function Row({ title, w: width, children }: { title: ReactNode; w: number; children: ReactNode }) {
  return (
    <div className="flex min-w-0 flex-col gap-5">
      <h3 className="truncate text-[length:var(--studio-text-section)] font-semibold leading-6 text-ink">{title}</h3>
      <div className="grid grid-flow-col items-start -me-[var(--studio-home-x)]" style={{ gridAutoColumns: width, columnGap: 14 }}>
        {children}
      </div>
    </div>
  );
}

const Poster = ({ t, rank }: { t: TasteTitle; rank?: number }) => (
  <div className="mix-card relative w-full min-w-0" style={rank ? { containerType: "inline-size", paddingInlineStart: "22%" } : undefined}>
    {rank && (
      <span aria-hidden dir="ltr" className="mix-rank pointer-events-none absolute bottom-[-7cqw] whitespace-nowrap text-end font-bold leading-none tracking-[-0.08em]" style={{ fontSize: "58cqw", insetInlineStart: 0, width: "35cqw" }}>{rank}</span>
    )}
    <span className="relative z-[1] block aspect-[2/3] w-full overflow-hidden rounded-[10px] bg-elevated"><Pic src={t.poster ?? ""} name={t.name} /></span>
  </div>
);

function WideCard({ c, square }: { c: A.Wide; square?: boolean }) {
  const [plain, setPlain] = useState(!c.logo);
  return (
    <div className="shm-card relative w-full min-w-0">
      <div className={`relative overflow-hidden rounded-[10px] bg-elevated ${square ? "aspect-square" : "aspect-video"}`}>
        <Pic src={c.art} name={square ? c.name : undefined} className={square ? "object-[50%_30%]" : "mix-picture object-[50%_25%]"} />
        {!square && (
          <span aria-hidden className="pointer-events-none absolute inset-0">
            <span className="mix-shade absolute inset-x-0 bottom-0 h-[65%]" />
            {plain ? (
              <span className="absolute inset-x-4 bottom-[13px] line-clamp-2 text-start text-[17px] font-semibold leading-[1.2] text-white">{c.name}</span>
            ) : (
              <img src={c.logo} alt={c.name} onError={() => setPlain(true)} className="absolute bottom-[15px] start-4 max-h-[44%] max-w-[54%] object-contain text-[17px] font-semibold text-white" style={{ filter: "drop-shadow(rgba(0,0,0,.55) 0 4px 18px)" }} />
            )}
          </span>
        )}
      </div>
      {(square || c.note) && (
        <span className="mt-[9px] block min-h-5 truncate text-[13.5px] leading-5 text-ink-muted">
          {square ? <><span className="text-ink">{c.name}</span> · {c.note}</> : c.note}
        </span>
      )}
    </div>
  );
}



/** A page Pier fills with what somebody has: only its place, with the page's own sign. */
const Tiles = ({ id }: { id: NavItemId }) =>
  [0, 1, 2, 3, 4, 5].map((n) => (
    <span key={n} className="grid aspect-video place-items-center rounded-[10px] bg-ink/[0.07] text-ink-subtle">
      {railIcon(id, false, 26)}
    </span>
  ));

/** What Home shows for one key. */
function rowOf(key: string, p: Shown, langName: (code: string) => string): ReactNode {
  const posters = (title: ReactNode, l: TasteTitle[]) => <Row title={title} w={158}>{l.map((m) => <Poster key={m.id} t={m} />)}</Row>;
  const cards = (title: ReactNode, l: A.Wide[]) => <Row title={title} w={270}>{l.map((c) => <WideCard key={c.name} c={c} />)}</Row>;
  switch (key) {
    case "watching":
      return (
        <Row
          w={270}
          title={
            <>
              {t("Continue Watching")}
              <span className="ms-3 text-[14px] font-normal text-ink-subtle">
                {p.sources.length ? p.sources.join(", ") : t("Connect an account and this fills up")}
              </span>
            </>
          }
        >
          {[0, 1, 2, 3, 4, 5].map((n) => <span key={n} className="su-slot su-slot-wide" />)}
        </Row>
      );
    case "picks":
      return (
        <Row title={t("Favorites")} w={158}>
          {[0, 1, 2, 3, 4].map((n) => (p.picks[n] ? <div key={p.picks[n].id} className="su-come"><Poster t={p.picks[n]} /></div> : <span key={n} className="su-slot" />))}
        </Row>
      );
    case "like": {
      const kinds = new Set(p.picks.map((m) => m.kind));
      const near = p.titles.filter((m) => kinds.has(m.kind) && !p.picks.some((x) => x.id === m.id));
      const from = near.length > 14 ? p.picks.reduce((n, m) => n + m.name.length, 0) % Math.min(9, near.length - 13) : 0;
      return posters(t("Because you loved these"), near.slice(from, from + 14));
    }
    case "learn":
      return cards(
        t("Watch and learn"),
        [p.film, ...(Object.keys(A.SPOKEN) as FilmLanguage[]).filter((l) => l !== p.film)].slice(0, 7).map((l) => ({
          name: A.SPOKEN[l].name,
          note: langName(l),
          art: A.wide(A.SPOKEN[l].id),
          logo: A.logo(A.SPOKEN[l].id),
        })),
      );
    case "anime":
      return posters(t("Popular Anime"), A.ANIME);
    case "movies":
      return p.top.length ? (
        <Row title={t("Popular Movies")} w={180}>{p.top.map((m, i) => <Poster key={m.id} t={m} rank={i + 1} />)}</Row>
      ) : (
        posters(t("Popular Movies"), A.MOVIES)
      );
    case "shows":
      return posters(t("Popular Series"), A.SHOWS);
    case "manga":
      return cards(t("Popular manga"), A.MANGA);
    case "ebook":
      return cards(t("Books"), A.BOOKS);
    case "games":
      return cards(t("Games"), A.GAMES);
    case "music":
      return <Row title={t("Music")} w={190}>{A.MUSIC.map((c) => <WideCard key={c.name} c={c} square />)}</Row>;
    case "live":
      return <Row title={t("Live TV")} w={270}><Tiles id="live" /></Row>;
    case "sports":
      return <Row title={t("Sports")} w={270}><Tiles id="sports" /></Row>;
  }
}

/** The last few pictures stay under the new one, so one melts into the next. */
export function Layers({ id, className }: { id: string; className?: string }) {
  const [seen, setSeen] = useState([id]);
  useEffect(() => setSeen((s) => (s.at(-1) === id ? s : [...s.filter((x) => x !== id), id].slice(-3))), [id]);
  return (seen.includes(id) ? seen : [...seen, id]).map((s) => (
    <div key={s} className="su-hero-layer" data-on={s === id || undefined}>
      <Pic src={A.wide(s)} className={className} />
      <Pic src={A.big(s)} className={className} />
    </div>
  ));
}


function Hero({ id, name, line: about }: { id: string; name: string; line: string }) {
  const [logoOf, setLogoOf] = useState("");
  return (
    <section data-studio-hero="" className="relative h-[clamp(320px,64vh,700px)] w-full overflow-hidden">
      <div className="su-hero-art absolute inset-0">
        <Layers id={id} className="object-[center_20%]" />
        <div className="su-hero-shade" />
      </div>
      <div key={id} className="su-hero-words absolute z-10 inset-x-0 bottom-0 px-[var(--studio-home-x)] pb-7">
        <div className="flex h-[104px] items-end">
          {/* The name stands in until its own lettering is here. */}
          {logoOf !== id && <span className="su-come-late text-[44px] font-semibold leading-none tracking-[-0.02em] text-white">{name}</span>}
          <img src={A.logo(id) || undefined} alt="" onLoad={() => setLogoOf(id)} className={`max-h-[104px] w-auto max-w-[min(420px,60vw)] object-contain object-left ${logoOf === id ? "" : "absolute opacity-0"}`} style={{ filter: "drop-shadow(0 4px 18px rgba(0,0,0,.5))" }} />
        </div>
        <p className="mt-4 truncate text-[13px] leading-5 text-ink/85">{about}</p>
        <div className="mt-4 flex items-center gap-3">
          <span className="inline-flex h-11 items-center gap-2 rounded-full bg-[var(--studio-primary-bg)] px-5 text-[14.5px] font-medium text-[var(--studio-primary-ink)]"><Play size={14} fill="currentColor" strokeWidth={0} />{t("Play")}</span>
          <span className="grid h-9 w-9 place-items-center rounded-full bg-white/15 text-white"><Info size={17} /></span>
        </div>
      </div>
    </section>
  );
}


function Player({ p, on }: { p: Shown; on: boolean }) {
  const ui = useUiLanguage();
  const show = A.SPOKEN[filmOf(p)];
  const words = LINE[p.film];
  const marked = words.map((x, i) => (x[1] ? i : -1)).filter((i) => i >= 0);
  const [beat, setBeat] = useState(0);
  useEffect(() => {
    setBeat(0);
    if (!on || !p.learning || still()) return;
    const id = window.setInterval(() => setBeat((b) => b + 1), 2200);
    return () => window.clearInterval(id);
  }, [on, p.learning, p.film]);
  const lit = marked[beat % marked.length];
  const mean = (i: number) => (MEANS[ui] ?? MEANS.en)[{ yet: 0, breakfast: 1, eaten: 2 }[words[i][1]!]];
  const own = OWN[ui] ?? OWN.en;
  return (
    <div className="su-player" data-on={on || undefined} dir="ltr" aria-hidden={!on}>
      <Layers id={show.id} />
      <div className="su-player-shade" />
      <div className="su-player-top"><ChevronLeft size={24} /><span>{show.name}</span></div>
      <div className="su-player-lines" style={{ ["--s" as string]: [0.78, 1, 1.3][p.size] }}>
        {p.learning ? (
          <>
            <div key={p.film} lang={p.film} className="su-line-learn su-come" data-read={words.some((x) => x[2]) || undefined}>
              {words.map((x, i) => (
                <Fragment key={i}>
                  {x[1] ? (
                    <span className="su-line-word" data-lit={i === lit || undefined} style={{ ["--c" as string]: COLOR[x[1]] }}>
                      <Ruby word={x} />
                      {i === lit && <span lang={ui} className="su-line-mean">{mean(i)}</span>}
                    </span>
                  ) : (
                    x[0]
                  )}
                </Fragment>
              ))}
            </div>
            {p.both && <div lang={ui} dir="auto" className="su-line-own su-come">{own}</div>}
          </>
        ) : (
          <div lang={ui} dir="auto" className="line-plain">{own}</div>
        )}
      </div>
      <div className="su-player-bar">
        <span className="su-player-time"><i /></span>
        <div className="su-player-keys">
          <span className="su-player-clock">08:12 / 24:00</span>
          <span className="su-player-mid"><RotateCcw size={24} /><Pause size={34} fill="currentColor" strokeWidth={0} /><RotateCw size={24} /></span>
          <span className="su-player-end">
            {p.learning && <img src={SUBLING_ICON} alt="Subling" className="su-come h-7 w-7 rounded-[7px]" />}
            <Captions size={24} /><AudioLines size={24} /><Maximize size={22} />
          </span>
        </div>
      </div>
    </div>
  );
}


const filmOf = (p: Shown): FilmLanguage => (p.learning ? p.film : p.into[0] === "anime" ? "ja" : "en");

/** With nothing picked yet, each question brings the next one. */
const LEADS = { welcome: 0, into: 1, watch: 0, sources: 0, taste: 2, yours: 1, things: 0 };

/** Which picture Home leads with: the newest thing they like, else what they are into. */
export function heroOf(p: Shown): { id: string; name: string; line: string } {
  // Sources stand over episodes, so there it is always a series.
  if (p.step === "sources") {
    const id = p.into.includes("anime") ? "tt9335498" : "tt4574334";
    const { name, year, kind } = A.HERO[id];
    return { id, name, line: `${year} / ${t(kind)}` };
  }
  const liked = [...p.picks].reverse().find((m) => A.artId(m));
  if (liked) return { id: A.artId(liked), name: liked.name, line: t("Picked for you") };
  const at: Partial<Record<NavItemId, string>> = {
    anime: "tt9335498",
    movies: "tt15239678",
    shows: "tt4574334",
  };
  const all = (["anime", "movies", "shows"] as const)
    .filter((i) => p.into.includes(i))
    .map((i) => at[i]!);
  const id =
    p.step === "into" && p.last && at[p.last]
      ? at[p.last]!
      : (all[LEADS[p.step] % (all.length || 1)] ?? "tt15239678");
  const { name, year, kind } = A.HERO[id];
  return { id, name, line: `${year} / ${t(kind)}` };
}
/** The picture that lights the room around the window. */
export const pictureOf = (p: Shown) => (p.step === "watch" ? A.SPOKEN[filmOf(p)].id : heroOf(p).id);

/** The first episodes of the title in front, under the same row of sources its own page has. */
function Episodes({ id, from }: { id: string; from: Source[] }) {
  const all: Source[] = ["local", "torrents", "online"];
  const on = from.length ? all.filter((kind) => from.includes(kind)) : all;
  const kinds: SourceKind[] = on.length === 1 ? on : ["all", ...on];
  return (
    <div className="flex min-w-0 flex-col gap-5">
      <SourceLine kind={kinds[0]} onKind={() => {}} files={0} kinds={kinds} />
      <div
        className="grid grid-flow-col items-start -me-[var(--studio-home-x)]"
        style={{ gridAutoColumns: 270, columnGap: 14 }}
      >
        {[1, 2, 3, 4, 5, 6].map((n) => (
          <WideCard
            key={n}
            square={false}
            c={{
              name: t("Episode {n}", { n }),
              art: `https://episodes.metahub.space/${id}/1/${n}/w780.jpg`,
            }}
          />
        ))}
      </div>
    </div>
  );
}

/** Home has rows for these. The other pages only show themselves while they are being chosen. */
const HAS_ROW: NavItemId[] = ["anime", "movies", "shows", "manga"];

export function AppWindow(p: Shown) {
  const { step, done } = p;
  const main = useRef<HTMLElement | null>(null);
  const rows = useGlide<HTMLDivElement>();
  const langName = useLanguageName();
  const hero = heroOf(p);
  const keys = [
    ...(p.sources.length || (step === "things" && !done) ? ["watching"] : []),
    ...(step === "taste" ? ["picks"] : []),
    ...(p.picks.length ? ["like"] : []),
    ...(p.learning ? ["learn"] : []),
    ...(step === "into" ? p.into : p.into.filter((id) => HAS_ROW.includes(id))),
  ];
  // Each question brings up the part of Home it is about.
  const at =
    done || step === "welcome" || step === "yours" ? "top" : step === "into" ? "rows" : "both";
  const count = p.into.length;
  useEffect(() => {
    const el = main.current;
    if (!el || !rows.current) return;
    el.scrollTo?.({
      left: 0,
      top: at === "top" ? 0 : at === "rows" ? rows.current.offsetTop - el.clientHeight * 0.15 : el.clientHeight * 0.36,
      behavior: still() ? "auto" : "smooth",
    });
  }, [at, count, rows]);
  return (
    <div className="relative flex h-full text-ink">
      <div className="absolute inset-0 -z-30 bg-canvas" />
      {p.glow && <LivingColor art={A.wide(hero.id)} />}
      {isMacDesktop() && <span className="su-mac-dots" data-menu={p.menu}><i /><i /><i /></span>}
      <div className="relative flex h-full min-w-0 flex-1">
        {p.menu === "top" ? <TopMenu p={p} /> : <Rail p={p} />}
        <main
          ref={main}
          className="min-h-0 min-w-0 flex-1 overflow-hidden px-[var(--studio-home-x)] pb-16"
          style={{ ["--studio-home-x" as string]: "var(--studio-page-x)" }}
        >
          <div className="-mx-[var(--studio-home-x)] mb-7">
            <Hero {...hero} />
          </div>
          <div
            ref={rows}
            className="-mx-[var(--studio-home-x)] flex flex-col gap-[34px] overflow-x-clip px-[var(--studio-home-x)]"
            style={{ ["--poster-radius" as string]: "10px" }}
          >
            {step === "sources" && !done && (
              <div key="sources" data-row="sources">
                <Episodes id={hero.id} from={p.from} />
              </div>
            )}
            {keys.map((k) => (
              <div key={k} data-row={k}>
                {rowOf(k, p, langName)}
              </div>
            ))}
          </div>
        </main>
      </div>
      <Player p={p} on={step === "watch" && !done} />
    </div>
  );
}
