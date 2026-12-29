import { Search as SearchIcon, SlidersHorizontal, X } from "lucide-react";
import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
  type RefObject,
  type UIEvent,
} from "react";
import { Chip, IconButton, Popover, SegmentedPills } from "@/components/studio";
import { useInstallFeatures } from "@/lib/features/install";
import { useT } from "@/lib/i18n";
import { moveFocus } from "@/lib/keyboard-navigation";
import { useOffline } from "@/lib/offline-mode";
import { useReducedMotion } from "@/lib/use-reduced-motion";
import { isComposing } from "@/lib/search-wall";
import { useView } from "@/lib/view";
import { useContentDrag } from "@/lib/window-drag";
import type { StudioSearchGroup } from "../studio-search";
import { ArtWall } from "./art-wall";
import { KnownTitlesProvider } from "./known-titles";
import { useSearchKinds, type SearchKind } from "./wall-home";
import "./search-wall.css";

const DIRS: Record<string, "up" | "down" | "left" | "right"> = {
  ArrowUp: "up",
  ArrowDown: "down",
  ArrowLeft: "left",
  ArrowRight: "right",
};

/**
 * Search as a wall of the person's own titles. Before anything is typed the field lies in the
 * middle of it; with the first letter it moves up and the results take the wall's place. The
 * field is one element the whole time, so typing never stops. Keys, closing and scroll memory
 * stay with SearchOverlay.
 */
export function WallView({
  panelRef,
  bodyRef,
  onBodyScroll,
  closing,
  mode,
  onClose,
  onDismiss,
  onLeave,
  inputRef,
  query,
  onQuery,
  onKeyDown,
  placeholder,
  inputOverlay,
  loading,
  onOffline,
  aiButton,
  onClear,
  kind,
  onKind,
  showFilters,
  filtersActive,
  filtersMenu,
  children,
  after,
}: {
  panelRef: RefObject<HTMLDivElement | null>;
  bodyRef: RefObject<HTMLDivElement | null>;
  onBodyScroll: (e: UIEvent<HTMLDivElement>) => void;
  closing: boolean;
  /** Before typing, with something typed, or nothing found. */
  mode: "home" | "page" | "none";
  onClose: () => void;
  onDismiss: () => void;
  /** A title on the wall was opened. */
  onLeave: () => void;
  inputRef: RefObject<HTMLInputElement | null>;
  query: string;
  onQuery: (q: string) => void;
  onKeyDown: (e: KeyboardEvent<HTMLInputElement>) => void;
  placeholder: string;
  inputOverlay?: ReactNode;
  /** Something is still being looked up. */
  loading: boolean;
  onOffline: (offline: boolean) => void;
  aiButton?: ReactNode;
  onClear: () => void;
  kind: SearchKind;
  onKind: (kind: SearchKind) => void;
  showFilters: boolean;
  filtersActive: boolean;
  filtersMenu: (close: () => void) => ReactNode;
  children: ReactNode;
  after?: ReactNode;
}) {
  const t = useT();
  const drag = useContentDrag();
  const offline = useOffline();
  useLayoutEffect(() => onOffline(offline), [onOffline, offline]);
  const features = useInstallFeatures();
  const reduced = useReducedMotion();
  const { openMeta, openManga, openEBook } = useView();
  const kinds = useSearchKinds();
  const filters = useRef<HTMLDivElement>(null);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const field = useRef<HTMLDivElement>(null);

  // The rail stays visible beside search, so using it leaves search the way Escape does.
  const dismiss = useRef(onDismiss);
  dismiss.current = onDismiss;
  useEffect(() => {
    if (closing) return;
    const onDown = (e: PointerEvent) => {
      const target = e.target instanceof Element ? e.target : null;
      if (!target?.closest("[data-studio-rail], [data-studio-topnav]")) return;
      if (target.closest("[data-harbor-search]")) return;
      dismiss.current();
    };
    document.addEventListener("pointerdown", onDown, true);
    return () => document.removeEventListener("pointerdown", onDown, true);
  }, [closing]);

  // The field glides to its new place. Only a transform, so nothing is laid out on the way.
  const home = mode === "home";
  const last = useRef<{ home: boolean; x: number; y: number } | null>(null);
  useLayoutEffect(() => {
    const el = field.current;
    if (!el) return;
    const { left: x, top: y } = el.getBoundingClientRect();
    const from = last.current;
    last.current = { home, x, y };
    if (!from || from.home === home || reduced || !el.animate) return;
    el.animate(
      [{ transform: `translate(${from.x - x}px, ${from.y - y}px)` }, { transform: "none" }],
      { duration: 260, easing: "cubic-bezier(.2,.8,.2,1)" },
    );
  }, [home, reduced]);

  // Arrows. App moves the focus itself when "Keyboard navigation" is on; this is for the way
  // into and out of the field, and for when it is off.
  const onKeys = (e: KeyboardEvent<HTMLDivElement>) => {
    const dir = DIRS[e.key];
    const target = e.target as HTMLElement;
    if (!dir || e.defaultPrevented || isComposing(e.nativeEvent) || e.altKey || e.ctrlKey || e.metaKey) return;
    if (!panelRef.current?.contains(target)) return;
    if (target === inputRef.current) {
      if (dir !== "down") return;
      const next = panelRef.current.querySelector<HTMLElement>(
        "[data-wall-main] :is(button, a[href], input):not([tabindex='-1'], :disabled)",
      );
      if (!next) return;
      e.preventDefault();
      next.focus();
      return;
    }
    if (target.closest("[role=menu], [role=tablist], input, textarea, select")) return;
    e.preventDefault();
    moveFocus(dir, false);
  };

  const groups = [
    { id: "all" as const, label: t("All") },
    { id: "watch" as const, label: t("Watch") },
    ...(features.manga || features.ebook ? [{ id: "read" as const, label: t("Read") }] : []),
    ...(features.music ? [{ id: "listen" as const, label: t("Listen") }] : []),
  ];
  const chosen = kind.type && kinds.find((one) => one.type === kind.type);

  return (
    <div
      ref={panelRef}
      role="dialog"
      aria-modal="true"
      aria-label={t("Search")}
      data-search-overlay="true"
      data-search-wall=""
      data-mode={mode}
      data-tv-focus-scope={closing ? undefined : "true"}
      onKeyDown={onKeys}
      className={`sw ${closing ? "sw-out" : "studio-page-enter"}`}
    >
      <KnownTitlesProvider>
        {mode !== "page" && (
          <ArtWall
            dim={mode === "none"}
            onOpen={(one) => {
              onLeave();
              if (one.meta) openMeta(one.meta);
              else if (one.kind === "manga") openManga(one.id);
              else openEBook(one.id);
            }}
          />
        )}
        <div ref={bodyRef} onScroll={onBodyScroll} className="sw-body">
          <div className="sw-in">
            <div {...drag} className="sw-top" />
            <div data-tv-focus-container className="sw-head">
              <div ref={field} className="sw-field">
                <SearchIcon size={home ? 26 : 19} strokeWidth={2} aria-hidden />
                <div className="relative min-w-0 flex-1">
                  <input
                    ref={inputRef}
                    type="text"
                    value={query}
                    onChange={(e) => onQuery(e.target.value)}
                    onKeyDown={onKeyDown}
                    placeholder={placeholder}
                    aria-label={t("Search")}
                    spellCheck={false}
                    autoComplete="off"
                    data-tv-text-auto="true"
                  />
                  {inputOverlay}
                </div>
                {loading && (
                  <span role="status" className="sw-busy">
                    <span className="sr-only">{t("Searching…")}</span>
                  </span>
                )}
                {aiButton}
                {query && (
                  <IconButton
                    label={t("Clear")}
                    icon={<X size={16} strokeWidth={2.2} />}
                    size="sm"
                    onClick={onClear}
                  />
                )}
              </div>
              {showFilters && (
                <>
                  <SegmentedPills
                    options={groups}
                    value={kind.group}
                    onChange={(group: StudioSearchGroup) => onKind({ group, type: null })}
                    label={t("Search")}
                  />
                  {chosen && (
                    <Chip
                      label={chosen.label}
                      selected
                      icon={<X size={13} strokeWidth={2.4} aria-hidden />}
                      onClick={() => onKind({ group: kind.group, type: null })}
                    />
                  )}
                  <div ref={filters}>
                    <Chip
                      label={t("Filters")}
                      icon={<SlidersHorizontal size={14} strokeWidth={2} aria-hidden />}
                      selected={filtersActive}
                      menu
                      onClick={() => setFiltersOpen((v) => !v)}
                    />
                  </div>
                  <Popover
                    anchorRef={filters}
                    open={filtersOpen}
                    onClose={() => {
                      setFiltersOpen(false);
                      // Escape leaves the keys nowhere. A click has gone to what was clicked.
                      requestAnimationFrame(() => {
                        const at = document.activeElement;
                        if (!at || at === document.body) inputRef.current?.focus({ preventScroll: true });
                      });
                    }}
                    width={280}
                  >
                    <div className="max-h-[min(560px,70vh)] overflow-y-auto">
                      {filtersMenu(() => setFiltersOpen(false))}
                    </div>
                  </Popover>
                </>
              )}
              <IconButton
                label={t("Close search")}
                icon={<X size={18} strokeWidth={2} />}
                variant="secondary"
                onClick={onClose}
                className="sw-close"
              />
            </div>
            <div data-wall-main="" className="sw-main">
              {children}
            </div>
          </div>
        </div>
      </KnownTitlesProvider>
      {after}
    </div>
  );
}
