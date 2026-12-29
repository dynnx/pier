import { Check, ChevronDown } from "lucide-react";
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { createPortal } from "react-dom";
import { Search } from "@/components/icons/search-icon";
import { useT } from "@/lib/i18n";
import { useBackSteps } from "@/lib/multiview/use-back-steps";
import { getCachedPlaylist, playlistFailed, subscribePlaylists } from "@/lib/iptv/store";
import { arabicAwareMatch } from "@/lib/iptv/rtl";
import type { IptvPlaylistSource } from "@/lib/iptv/types";

/** The value for every playlist together, where the page has that. */
export const ALL_PLAYLISTS = "__ALL_PLAYLISTS__";

/** With more playlists than this the list gets a search box. */
const SEARCH_FROM = 9;
const GAP = 6;
const EDGE = 8;
const WIDTH = 320;
const MAX_HEIGHT = 460;

type Box = { top: number; left: number; width: number; maxHeight: number };

/**
 * Chooses the playlist to look at: in Live TV beside the categories, and in Multiview's channel
 * window. Only the playlists that are switched on belong in `sources`. With one there is nothing to
 * choose, so nothing is drawn.
 */
export function PlaylistSelect({
  sources,
  value,
  onChange,
  all = false,
  loadsAll = false,
  shape = "pill",
  active = true,
}: {
  sources: IptvPlaylistSource[];
  value: string;
  onChange: (id: string) => void;
  /** Offers "All playlists" on top. */
  all?: boolean;
  /** Every playlist is being loaded here, so one without channels yet is on its way. */
  loadsAll?: boolean;
  shape?: "pill" | "field";
  /** The page is the one on screen. The list lies over every page, so it goes with its own. */
  active?: boolean;
}) {
  const t = useT();
  const [open, setOpen] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  const close = useCallback((focus: boolean) => {
    setOpen(false);
    if (focus) button.current?.focus({ preventScroll: true });
  }, []);

  const offered = active && sources.length > 1;
  useEffect(() => {
    if (!offered) setOpen(false);
  }, [offered]);

  if (sources.length < 2) return null;

  const name =
    all && value === ALL_PLAYLISTS
      ? t("All playlists")
      : (sources.find((one) => one.id === value)?.name ?? t("Playlist"));

  return (
    <>
      <button
        ref={button}
        type="button"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label={`${t("Playlist")}: ${name}`}
        title={name}
        onClick={() => setOpen((was) => !was)}
        className={`flex shrink-0 items-center gap-2 text-[13px] font-medium text-ink transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ink/60 ${
          shape === "pill"
            ? "h-8 max-w-[240px] rounded-full bg-elevated px-3.5 hover:bg-raised"
            : "h-11 max-w-[260px] rounded-xl border border-edge-soft/55 bg-elevated px-3.5 hover:bg-raised"
        }`}
      >
        <span dir="auto" className="min-w-0 truncate">
          {name}
        </span>
        <ChevronDown
          size={14}
          aria-hidden
          className={`shrink-0 text-ink-subtle transition-transform ${open ? "rotate-180" : ""}`}
        />
      </button>
      {open && active && (
        <Panel
          anchor={button}
          sources={sources}
          value={value}
          all={all}
          loadsAll={loadsAll}
          onClose={close}
          onChange={(id) => {
            close(true);
            if (id !== value) onChange(id);
          }}
        />
      )}
    </>
  );
}

function Panel({
  anchor,
  sources,
  value,
  all,
  loadsAll,
  onChange,
  onClose,
}: {
  anchor: React.RefObject<HTMLButtonElement | null>;
  sources: IptvPlaylistSource[];
  value: string;
  all: boolean;
  loadsAll: boolean;
  onChange: (id: string) => void;
  onClose: (focus: boolean) => void;
}) {
  const t = useT();
  const panel = useRef<HTMLDivElement>(null);
  const field = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const [box, setBox] = useState<Box | null>(null);
  const [query, setQuery] = useState("");
  const searchable = sources.length >= SEARCH_FROM;

  const count = (n: number) =>
    n === 1 ? t("{n} channel", { n }) : t("{n} channels", { n: n.toLocaleString() });
  // One line of text for each playlist, so nothing is drawn again while the answer stays the same.
  const lines = useSyncExternalStore(subscribePlaylists, () =>
    sources
      .map(({ id }) => {
        const channels = getCachedPlaylist(id)?.channels.length;
        if (channels !== undefined) return channels;
        return playlistFailed(id) ? "failed" : loadsAll || id === value ? "loading" : "";
      })
      .join(),
  );
  const states = lines.split(",");
  const total = states.reduce((sum, one) => sum + (Number(one) || 0), 0);

  const options = useMemo(() => {
    const rows = sources.map((one, at) => ({ id: one.id, name: one.name, at }));
    const wanted = query.trim().toLowerCase();
    return wanted ? rows.filter((one) => arabicAwareMatch(one.name, wanted)) : rows;
  }, [sources, query]);
  const rows = () => [...(list.current?.querySelectorAll<HTMLElement>('[role="option"]') ?? [])];

  useBackSteps(true, () => {
    onClose(true);
    return true;
  });

  useEffect(() => {
    const onOutside = (event: Event) => {
      const target = event.target as Node;
      if (!panel.current?.contains(target) && !anchor.current?.contains(target)) onClose(false);
    };
    document.addEventListener("pointerdown", onOutside, true);
    document.addEventListener("focusin", onOutside, true);
    return () => {
      document.removeEventListener("pointerdown", onOutside, true);
      document.removeEventListener("focusin", onOutside, true);
    };
  }, [anchor, onClose]);

  useLayoutEffect(() => {
    const place = () => {
      const from = anchor.current;
      if (!from) return;
      const r = from.getBoundingClientRect();
      const width = Math.min(Math.max(WIDTH, r.width), window.innerWidth - EDGE * 2);
      const below = window.innerHeight - r.bottom - GAP - EDGE;
      const above = r.top - GAP - EDGE;
      const up = below < 240 && above > below;
      const maxHeight = Math.max(0, Math.min(MAX_HEIGHT, up ? above : below));
      const height = Math.min(maxHeight, panel.current?.scrollHeight ?? maxHeight);
      const start = getComputedStyle(from).direction === "rtl" ? r.right - width : r.left;
      const next = {
        top: up ? r.top - GAP - height : r.bottom + GAP,
        left: Math.max(EDGE, Math.min(start, window.innerWidth - width - EDGE)),
        width,
        maxHeight,
      };
      setBox((was) => (was && JSON.stringify(was) === JSON.stringify(next) ? was : next));
    };
    place();
    const onScroll = (event: Event) => {
      if (!panel.current?.contains(event.target as Node)) place();
    };
    window.addEventListener("resize", place);
    window.addEventListener("scroll", onScroll, true);
    return () => {
      window.removeEventListener("resize", place);
      window.removeEventListener("scroll", onScroll, true);
    };
  }, [anchor, options.length]);

  // Opens on the playlist that is on now, wherever it is in a long list.
  const placed = box !== null;
  useLayoutEffect(() => {
    if (!placed) return;
    const chosen = list.current?.querySelector<HTMLElement>('[aria-selected="true"]');
    const holder = list.current;
    if (chosen && holder)
      holder.scrollTop = chosen.offsetTop - (holder.clientHeight - chosen.offsetHeight) / 2;
    (field.current ?? chosen ?? rows()[0])?.focus({ preventScroll: true });
  }, [placed]);

  const go = (row: HTMLElement | null | undefined) => {
    row?.focus({ preventScroll: true });
    row?.scrollIntoView?.({ block: "nearest" });
  };

  const onKeyDown = (event: React.KeyboardEvent) => {
    if (event.nativeEvent.isComposing || event.altKey || event.ctrlKey || event.metaKey) return;
    const all = rows();
    const at = all.indexOf(document.activeElement as HTMLElement);
    const typing = document.activeElement === field.current;
    const { key } = event;
    if (key === "Escape") onClose(true);
    else if (key === "ArrowDown") go(typing ? entryRow() : all[at + 1]);
    else if (key === "ArrowUp") go(typing ? null : at > 0 ? all[at - 1] : field.current);
    else if (key === "Home" && !typing) go(all[0]);
    else if (key === "End" && !typing) go(all.at(-1));
    else if (key === "Enter" && typing) {
      if (!query.trim()) onClose(true);
      else if (options.length > 0) onChange(options[0].id);
    } else if (key === "Tab") {
      if (typing && !event.shiftKey && all.length) go(entryRow());
      else if (!typing && event.shiftKey && field.current) go(field.current);
      else onClose(true);
    } else {
      // A letter typed on the list starts a search.
      if (!typing && key.length === 1 && key !== " ") field.current?.focus();
      event.stopPropagation();
      return;
    }
    event.preventDefault();
    event.stopPropagation();
    event.nativeEvent.stopImmediatePropagation();
  };
  /** From the search box: the first one found, or without a search the one that is on. */
  const entryRow = () => {
    const found = rows();
    if (query.trim()) return found[found.length - options.length] ?? found[0];
    return found.find((one) => one.getAttribute("aria-selected") === "true") ?? found[0];
  };

  const row = (id: string, name: string, note: string) => {
    const chosen = id === value;
    return (
      <button
        key={id}
        type="button"
        role="option"
        aria-selected={chosen}
        tabIndex={-1}
        onClick={() => onChange(id)}
        className={`flex min-h-10 w-full shrink-0 items-center gap-3 rounded-lg px-3 py-2 text-start text-[13px] outline-none transition-colors hover:bg-raised focus:bg-raised ${
          chosen ? "font-semibold text-ink" : "text-ink-muted hover:text-ink focus:text-ink"
        }`}
      >
        <Check size={14} aria-hidden className={`shrink-0 ${chosen ? "" : "invisible"}`} />
        <span title={name} className="line-clamp-2 min-w-0 flex-1 [overflow-wrap:anywhere]">
          <bdi>{name}</bdi>
        </span>
        {note && (
          <span className="shrink-0 text-[12px] font-normal tabular-nums text-ink-subtle">
            {note}
          </span>
        )}
      </button>
    );
  };

  return createPortal(
    <div
      ref={panel}
      data-playlist-panel=""
      data-popover-menu=""
      data-local-keyboard=""
      onKeyDown={onKeyDown}
      onMouseDown={(event) => {
        // A press between the rows keeps the focus where it is, so the keys go on working.
        if (!(event.target as Element).closest("input, button")) event.preventDefault();
      }}
      style={{
        top: box?.top ?? 0,
        left: box?.left ?? 0,
        width: box?.width ?? WIDTH,
        maxHeight: box?.maxHeight,
        // Not visibility: with that it is still hidden for a frame, and could not take the focus.
        opacity: box ? 1 : 0,
      }}
      className="menu-card fixed z-[9999] flex flex-col overflow-hidden rounded-xl border border-edge-soft bg-elevated shadow-[0_18px_50px_-15px_rgba(0,0,0,0.6)]"
    >
      {searchable && (
        <label className="flex h-11 shrink-0 items-center gap-2.5 border-b border-edge-soft/60 px-4">
          <Search size={14} strokeWidth={2} className="shrink-0 text-ink-subtle" />
          <input
            ref={field}
            type="text"
            data-local-text=""
            value={query}
            onChange={(event) => {
              setQuery(event.target.value);
              if (list.current) list.current.scrollTop = 0;
            }}
            aria-label={t("Search playlists")}
            placeholder={t("Search playlists")}
            spellCheck={false}
            className="min-w-0 flex-1 bg-transparent text-[13px] text-ink outline-none placeholder:text-ink-subtle"
          />
        </label>
      )}
      <div
        ref={list}
        role="listbox"
        aria-label={t("Playlist")}
        className="relative flex min-h-0 flex-col overflow-y-auto overscroll-contain p-1"
      >
        {all && row(ALL_PLAYLISTS, t("All playlists"), total ? count(total) : "")}
        {options.map((one) => {
          const state = states[one.at];
          return row(
            one.id,
            one.name,
            state === "failed"
              ? t("Failed to load")
              : state === "loading"
                ? t("Loading…")
                : state === ""
                  ? ""
                  : count(Number(state)),
          );
        })}
        {options.length === 0 && (
          <p className="px-3 py-3 text-[13px] text-ink-subtle">{t("No matches")}</p>
        )}
      </div>
    </div>,
    document.body,
  );
}
