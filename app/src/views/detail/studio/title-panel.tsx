import {
  useCallback,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
  type RefObject,
} from "react";
import { ChevronDown, Maximize2, Minus, Star, X } from "lucide-react";
import {
  MenuItem,
  MenuSeparator,
  Popover,
  STUDIO_DURATION,
  STUDIO_EASE,
  Tooltip,
  buttonClass,
  prefersReducedMotion,
} from "@/components/studio";
import { setTitleMenu, useTitleMenuRest } from "@/chrome/studio/title-menu";
import { useAssistantUi } from "@/components/assistant/ui-store";
import { useHybridTitleBar } from "@/chrome/use-hybrid-title-bar";
import { useT } from "@/lib/i18n";
import { useIsFavorite, useMediaFavorites } from "@/lib/media-favorites";
import type { Meta } from "@/lib/cinemeta";
import { useView } from "@/lib/view";
import {
  clearTitleTabs,
  closeTitleTab,
  concealUnderlay,
  removeTitleTabs,
  revealUnderlay,
  setTitleTabsMinimized,
  showTitleTab,
  stackShowingTab,
  stackWithoutPanel,
  takeOpenerRect,
  titleTabsState,
  trackTitleOpeners,
  useTitleTabs,
  type TitleTab,
} from "./title-panel-store";
import { FullTitleProvider } from "./full-title";
import { FullTitleBar } from "./full-title-bar";
import { openPanel, PANEL_CLOSE, PANEL_OPEN_MS } from "./panel-motion";
import { useTitleWay } from "./title-way";
import "./studio-detail.css";

let mountedShells = 0;
let lastShellExit = 0;

/**
 * Flies a copy of the panel's hero poster from the pressed poster's rect into its slot, with a
 * translate and one uniform scale, while the real poster stays hidden. Returns the animations so
 * the caller can cancel them, or null when there is no visible poster slot to fly to.
 */
function flyPoster(frame: HTMLElement, opener: DOMRect): Animation[] | null {
  const target = frame.querySelector<HTMLElement>("[data-studio-title-poster]");
  if (!target) return null;
  const to = target.getBoundingClientRect();
  if (to.width < 8 || to.height < 8 || opener.width < 8) return null;
  const clone = target.cloneNode(true) as HTMLElement;
  clone.removeAttribute("data-studio-title-poster");
  clone.setAttribute("aria-hidden", "true");
  Object.assign(clone.style, {
    position: "fixed",
    left: `${to.left}px`,
    top: `${to.top}px`,
    width: `${to.width}px`,
    height: `${to.height}px`,
    margin: "0",
    zIndex: "58",
    pointerEvents: "none",
    transformOrigin: "top left",
  });
  document.body.appendChild(clone);
  const scale = opener.width / to.width;
  const fly = clone.animate(
    [
      {
        transform: `translate(${opener.left - to.left}px, ${opener.top - to.top}px) scale(${scale})`,
      },
      { transform: "none" },
    ],
    { duration: PANEL_OPEN_MS, easing: STUDIO_EASE.out, fill: "forwards" },
  );
  const hide = target.animate([{ opacity: 0 }, { opacity: 0 }], { duration: PANEL_OPEN_MS });
  const drop = () => clone.remove();
  fly.finished.then(drop, drop);
  return [fly, hide];
}

/** What is being read, and how far down the title it stands. Null at the top. */
function readingPlace(body: HTMLElement | null) {
  const main = body?.querySelector<HTMLElement>("main");
  if (!main || main.scrollTop < 1) return null;
  const top = () => main.getBoundingClientRect().top;
  const mark = [...main.querySelectorAll<HTMLElement>("[data-episode-row], h2, h3")].find(
    (el) => el.offsetParent && el.getBoundingClientRect().top - top() > 110,
  );
  if (!mark) return null;
  const at = mark.getBoundingClientRect().top - top();
  return () => {
    // Full screen shows the episodes as one row at its top, so a place in the list is up there.
    if (!mark.isConnected) main.scrollTop = 0;
    else main.scrollTop += mark.getBoundingClientRect().top - top() - at;
  };
}

/**
 * Studio's title surface: a rounded panel with browser-like title tabs that floats over the page
 * the title was opened from, or the same layout as a full page ("Full screen"). `children` is the
 * page's own scrolling `<main>`, so every detail feature renders inside it unchanged.
 */
export function StudioTitleShell({
  meta,
  name,
  poster,
  liveContext,
  episodeHint,
  active,
  children,
}: {
  meta: Meta;
  /** As the page shows them: a link brings only the title's number. */
  name?: string;
  poster?: string;
  liveContext?: boolean;
  episodeHint?: { season: number; episode: number };
  active: boolean;
  children: ReactNode;
}) {
  const t = useT();
  const { setNavStack } = useView();
  const { page, canFloat, setWay } = useTitleWay();
  const keepPlace = useRef<(() => void) | null>(null);
  const changeWay = (way: "popout" | "page") => {
    keepPlace.current = readingPlace(bodyRef.current);
    setWay(way);
  };
  const tabsState = useTitleTabs();
  const hybridBar = useHybridTitleBar();
  const frameRef = useRef<HTMLDivElement>(null);
  const scrimRef = useRef<HTMLDivElement>(null);
  const bodyRef = useRef<HTMLDivElement>(null);
  // The tab strip floats over the backdrop; it turns solid once the body scrolls.
  const [barSolid, setBarSolid] = useState(false);
  const leaving = useRef(false);
  const opened = useRef(false);

  useLayoutEffect(() => {
    trackTitleOpeners();
    mountedShells++;
    return () => {
      mountedShells--;
      lastShellExit = performance.now();
      window.setTimeout(() => {
        // Going somewhere else keeps the title in the menu; only its X takes it away.
        if (mountedShells === 0 && titleTabsState().tabs.length > 0) setTitleTabsMinimized(true);
      }, 0);
    };
  }, []);

  useLayoutEffect(() => {
    if (!active) return;
    const shown = { ...meta, name: meta.name || name || "", poster: meta.poster || poster };
    showTitleTab({ id: meta.id, meta: shown, liveContext, episodeHint });
    // `meta` changes identity on every fetch; the tab only needs its picture and name.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active, meta.id, meta.name || name, meta.poster || poster]);

  useLayoutEffect(() => {
    const restore = keepPlace.current;
    keepPlace.current = null;
    if (!restore) return;
    restore();
    // With reduced motion every size still takes a moment to change, so once more after it.
    const again = window.setTimeout(restore, 50);
    return () => window.clearTimeout(again);
  }, [page]);

  useLayoutEffect(() => {
    if (!active || page) return;
    revealUnderlay();
    return concealUnderlay;
  }, [active, page]);

  // The picture gets the whole window: the menu keeps only its icons on it, or waits beside Back
  // in a narrow one. It comes back by itself with any other page, the Assistant's own included. The user's own menu setting is not touched.
  const assistant = useAssistantUi().mode;
  const covered = assistant === "page";
  const rest = useTitleMenuRest();
  useLayoutEffect(() => {
    if (!active || !page || covered) return;
    setTitleMenu(rest);
    return () => setTitleMenu(null);
  }, [active, page, covered, rest]);

  // Open: the panel grows out of the poster that was pressed, then its contents and the dimmed
  // page fade in. Switching tabs only cross-fades the contents.
  useLayoutEffect(() => {
    if (!active) return;
    const frame = frameRef.current;
    const body = bodyRef.current;
    const opener = takeOpenerRect();
    // Coming back from the player or settings shows the panel as it was, without replaying.
    if (opened.current) return;
    opened.current = true;
    if (prefersReducedMotion() || !frame || !body) return;
    const switching = performance.now() - lastShellExit < 80;
    const animations: Animation[] = [];
    if (switching) {
      animations.push(
        body.animate([{ opacity: 0 }, { opacity: 1 }], {
          duration: STUDIO_DURATION.fast,
          easing: STUDIO_EASE.out,
        }),
      );
      return () => animations.forEach((a) => a.cancel());
    }
    if (page) {
      animations.push(
        frame.animate([{ opacity: 0 }, { opacity: 1 }], {
          duration: STUDIO_DURATION.base,
          easing: STUDIO_EASE.out,
        }),
      );
      return () => animations.forEach((a) => a.cancel());
    }
    animations.push(
      ...openPanel({
        frame,
        body,
        scrim: scrimRef.current,
        opener,
        onOpener: (from) => flyPoster(frame, from),
      }),
    );
    return () => animations.forEach((a) => a.cancel());
    // Runs when the title becomes visible; later renders of the same title must not replay it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active, meta.id]);

  /** Plays an exit, then navigates. Reduced motion navigates at once. */
  const exitWith = useCallback((frames: Keyframe[], duration: number, then: () => void) => {
    if (leaving.current) return;
    const frame = frameRef.current;
    if (prefersReducedMotion() || !frame) {
      then();
      return;
    }
    leaving.current = true;
    const out = frame.animate(frames, { duration, easing: STUDIO_EASE.inOut, fill: "forwards" });
    const fade = scrimRef.current?.animate([{ opacity: 1 }, { opacity: 0 }], {
      duration,
      easing: STUDIO_EASE.inOut,
      fill: "forwards",
    });
    const done = () => {
      leaving.current = false;
      then();
      // The navigation normally unmounts the panel. Should it stay, never leave it invisible;
      // waiting past the commit keeps the closed panel from flashing back for a frame.
      window.setTimeout(() => {
        out.cancel();
        fade?.cancel();
      }, 400);
    };
    out.finished.then(done, done);
  }, []);

  const closeWith = useCallback(
    (tidy: () => void) =>
      exitWith(PANEL_CLOSE, STUDIO_DURATION.fast, () => {
        tidy();
        setTitleTabsMinimized(true);
        setNavStack(stackWithoutPanel);
      }),
    [exitWith, setNavStack],
  );
  const closeAll = useCallback(() => closeWith(clearTitleTabs), [closeWith]);
  /** Its own X: this one is done with, the others stay in the menu. */
  const closePanel = useCallback(
    () => closeWith(() => removeTitleTabs(new Set([meta.id]))),
    [closeWith, meta.id],
  );
  /** A click beside it. */
  const leavePanel = useCallback(() => closeWith(() => {}), [closeWith]);

  const minimize = useCallback(() => {
    exitWith(
      [
        { transformOrigin: "bottom left", opacity: 1, transform: "none" },
        {
          transformOrigin: "bottom left",
          opacity: 0,
          transform: "translate(-48px, 24px) scale(0.18)",
        },
      ],
      170,
      () => {
        setTitleTabsMinimized(true);
        setNavStack(stackWithoutPanel);
      },
    );
  }, [exitWith, setNavStack]);

  const showTab = useCallback(
    (tab: TitleTab) => {
      if (tab.id === meta.id) return;
      setNavStack((stack) => stackShowingTab(stack, tab, new Set()));
    },
    [meta.id, setNavStack],
  );

  const closeTab = useCallback(
    (tab: TitleTab) => {
      // The last one plays the panel's own exit.
      if (titleTabsState().tabs.every((x) => x.id === tab.id)) closePanel();
      else closeTitleTab(tab.id, setNavStack);
    },
    [closePanel, setNavStack],
  );

  const closeOthers = useCallback(() => {
    const { tabs } = titleTabsState();
    const drop = new Set(tabs.filter((x) => x.id !== meta.id).map((x) => x.id));
    removeTitleTabs(drop);
    setNavStack((stack) => stackShowingTab(stack, { id: meta.id, meta }, drop));
  }, [meta, setNavStack]);

  const tabs = tabsState.tabs.length > 0 ? tabsState.tabs : [{ id: meta.id, meta }];

  // One tree for both ways, so changing between them keeps the title's place, tab and season.
  // Full screen lies under what belongs to the whole app: the offline message (z-50), the
  // Assistant (z-54) and a message from Watch Together (z-55).
  return (
    <div
      data-studio-title-root={page ? "page" : "panel"}
      data-beside-menu={page && rest === "beside" ? "" : undefined}
      data-hybrid-bar={page && hybridBar ? "" : undefined}
      className={page ? "studio-title-page fixed inset-0 z-[45]" : "contents"}
    >
      {!page && (
        <div
          ref={scrimRef}
          aria-hidden
          onClick={leavePanel}
          className="studio-title-scrim fixed inset-0 z-[50]"
        />
      )}
      <div
        ref={frameRef}
        data-hybrid-bar={!page && hybridBar ? "" : undefined}
        role={page ? undefined : "dialog"}
        aria-modal={page ? undefined : "false"}
        aria-label={page ? undefined : meta.name}
        className={
          page
            ? "absolute inset-0 flex flex-col"
            : "studio-title-panel fixed z-[57] flex flex-col overflow-hidden"
        }
      >
        {!page && (
          <div
            data-tauri-drag-region
            data-solid={barSolid ? "" : undefined}
            className="studio-title-panel-bar absolute inset-x-0 top-0 z-30 flex h-12 items-center gap-1 ps-2 pe-2"
          >
            <div
              role="tablist"
              aria-label={t("Title tabs")}
              data-tv-nav-zone=""
              className="flex min-w-0 flex-1 items-center gap-1 overflow-x-auto [scrollbar-width:none]"
            >
              {tabs.map((tab) => (
                <TitleTabChip
                  key={tab.id}
                  tab={tab}
                  selected={tab.id === meta.id}
                  onSelect={() => showTab(tab)}
                  onClose={() => closeTab(tab)}
                />
              ))}
            </div>
            <PanelControls
              onFullScreen={() => changeWay("page")}
              onCloseOthers={closeOthers}
              onCloseAll={closeAll}
              onMinimize={minimize}
              onClose={closePanel}
              many={tabs.length > 1}
            />
          </div>
        )}
        <div
          ref={bodyRef}
          className="relative min-h-0 flex-1"
          onScrollCapture={(e) => {
            const at = e.target as HTMLElement;
            if (at.tagName !== "MAIN") return; // a row moving sideways inside the page
            // On the full page the picture runs on behind the buttons until text comes up to them.
            const text = page && at.querySelector(".studio-full-text");
            const solid = text
              ? text.getBoundingClientRect().top - at.getBoundingClientRect().top < 84
              : at.scrollTop > 24;
            if (solid !== barSolid) setBarSolid(solid);
          }}
        >
          <FullTitleProvider full={page}>{children}</FullTitleProvider>
        </div>
        {page && (
          <FullTitleBar
            active={active}
            solid={barSolid}
            besidePanel={assistant === "panel"}
            onPopOut={canFloat ? () => changeWay("popout") : undefined}
          />
        )}
      </div>
    </div>
  );
}

function TitleTabChip({
  tab,
  selected,
  onSelect,
  onClose,
}: {
  tab: TitleTab;
  selected: boolean;
  onSelect: () => void;
  onClose: () => void;
}) {
  const t = useT();
  const isFav = useIsFavorite(tab.id);
  const { toggle } = useMediaFavorites();
  return (
    <div
      data-selected={selected ? "" : undefined}
      onAuxClick={(e) => {
        if (e.button === 1) {
          e.preventDefault();
          onClose();
        }
      }}
      className="studio-title-tab group flex h-8 max-w-[240px] shrink-0 items-center gap-2 rounded-[8px] ps-1.5 pe-1"
    >
      <button
        type="button"
        role="tab"
        aria-selected={selected}
        data-tv-nav-cell=""
        onClick={onSelect}
        className="flex min-w-0 items-center gap-2 focus-visible:outline-none"
      >
        {tab.meta.poster ? (
          <img
            src={tab.meta.poster}
            alt=""
            draggable={false}
            className="h-[22px] w-[15px] shrink-0 rounded-[3px] object-cover"
          />
        ) : (
          <span className="h-[22px] w-[15px] shrink-0 rounded-[3px] bg-raised" />
        )}
        <span className="truncate text-[13px] font-medium italic">{tab.meta.name}</span>
      </button>
      <button
        type="button"
        aria-label={isFav ? t("Remove from favorites") : t("Add to favorites")}
        aria-pressed={isFav}
        onClick={() =>
          toggle({ id: tab.id, type: tab.meta.type, name: tab.meta.name, poster: tab.meta.poster })
        }
        className={`studio-title-tab-icon grid h-6 w-6 shrink-0 place-items-center rounded-[6px] ${
          isFav ? "text-ink" : ""
        }`}
      >
        <Star size={13} strokeWidth={2} fill={isFav ? "currentColor" : "none"} />
      </button>
      <button
        type="button"
        aria-label={t("Close tab")}
        onClick={onClose}
        className="studio-title-tab-icon grid h-6 w-6 shrink-0 place-items-center rounded-[6px]"
      >
        <X size={14} strokeWidth={2} />
      </button>
    </div>
  );
}

function PanelControls({
  onFullScreen,
  onCloseOthers,
  onCloseAll,
  onMinimize,
  onClose,
  many,
}: {
  onFullScreen: () => void;
  onCloseOthers: () => void;
  onCloseAll: () => void;
  onMinimize: () => void;
  onClose: () => void;
  many: boolean;
}) {
  const t = useT();
  const [menuOpen, setMenuOpen] = useState(false);
  const menuRef = useRef<HTMLButtonElement>(null);
  return (
    <div className="flex shrink-0 items-center gap-1">
      <button
        type="button"
        data-title-open-as="page"
        onClick={onFullScreen}
        className={`${buttonClass("ghost", "sm")} gap-1.5`}
      >
        <Maximize2 size={14} strokeWidth={2} aria-hidden />
        {t("Full screen")}
      </button>
      <PanelIcon
        refEl={menuRef}
        label={t("More options")}
        onClick={() => setMenuOpen((v) => !v)}
        expanded={menuOpen}
      >
        <ChevronDown size={15} strokeWidth={2} />
      </PanelIcon>
      <Popover anchorRef={menuRef} open={menuOpen} onClose={() => setMenuOpen(false)} width={250}>
        <MenuItem
          label={t("Always open in full screen")}
          onSelect={() => {
            setMenuOpen(false);
            onFullScreen();
          }}
        />
        <MenuSeparator />
        <MenuItem
          label={t("Close other tabs")}
          disabled={!many}
          onSelect={() => {
            setMenuOpen(false);
            onCloseOthers();
          }}
        />
        <MenuItem
          label={t("Close all tabs")}
          onSelect={() => {
            setMenuOpen(false);
            onCloseAll();
          }}
        />
      </Popover>
      <PanelIcon label={t("Minimize")} onClick={onMinimize}>
        <Minus size={16} strokeWidth={2} />
      </PanelIcon>
      <PanelIcon label={t("Close")} onClick={onClose}>
        <X size={16} strokeWidth={2} />
      </PanelIcon>
    </div>
  );
}

function PanelIcon({
  label,
  onClick,
  children,
  refEl,
  expanded,
}: {
  label: string;
  onClick: () => void;
  children: ReactNode;
  refEl?: RefObject<HTMLButtonElement | null>;
  expanded?: boolean;
}) {
  return (
    <Tooltip label={label}>
      <button
        ref={refEl}
        type="button"
        aria-label={label}
        aria-expanded={expanded}
        onClick={onClick}
        className="grid h-8 w-8 place-items-center rounded-[8px] text-ink-muted transition-colors duration-150 hover:bg-[var(--studio-hover)] hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ink/50"
      >
        {children}
      </button>
    </Tooltip>
  );
}
