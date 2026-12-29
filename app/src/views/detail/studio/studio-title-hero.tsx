import { ArtworkButton } from "@/components/artwork-button";
import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type HTMLAttributes,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";
import { ChevronDown, Play } from "lucide-react";
import { MenuItem, MenuSeparator, Popover, buttonClass, surfaceClass } from "@/components/studio";
import { pushBackHandler } from "@/lib/back-intercept";
import { useT } from "@/lib/i18n";
import { DetailHeroTrailer } from "../detail-hero-trailer";

/** The trailer that plays in the picture of a title. */
export type HeroTrailer = { candidateIds: readonly string[]; paused: boolean };

export type StudioMenuEntry =
  | {
      label: string;
      icon?: ReactNode;
      hint?: ReactNode;
      danger?: boolean;
      disabled?: boolean;
      onSelect: () => void;
    }
  | "separator";

function MenuEntries({ entries, close }: { entries: StudioMenuEntry[]; close: () => void }) {
  return (
    <>
      {entries.map((entry, i) =>
        entry === "separator" ? (
          <MenuSeparator key={`sep-${i}`} />
        ) : (
          <MenuItem
            key={entry.label}
            label={entry.label}
            icon={entry.icon}
            hint={entry.hint}
            danger={entry.danger}
            disabled={entry.disabled}
            onSelect={() => {
              close();
              entry.onSelect();
            }}
          />
        ),
      )}
    </>
  );
}

/** A title's logo art, or its name in type when there is no art (or it fails to load). */
export function StudioTitleLogo({
  title,
  logo,
  loading,
  full,
}: {
  title: string;
  logo?: string;
  loading: boolean;
  /** The large one of a full screen title. */
  full?: boolean;
}) {
  const [failed, setFailed] = useState<string | null>(null);
  const [loaded, setLoaded] = useState<string | null>(null);
  const art = logo && failed !== logo ? logo : undefined;
  if (art) {
    return (
      <h1 className="m-0">
        <img
          src={art}
          alt={title}
          decoding="async"
          ref={(el) => {
            if (el?.complete && el.naturalWidth > 0 && loaded !== art) setLoaded(art);
          }}
          onLoad={() => setLoaded(art)}
          onError={() => setFailed(art)}
          className={`${full ? "studio-full-logo" : "max-h-[112px] max-w-[min(400px,100%)]"} w-auto object-contain object-left drop-shadow-[0_4px_18px_rgba(0,0,0,0.45)] transition-opacity duration-300 rtl:object-right ${
            loaded === art ? "opacity-100" : "opacity-0"
          }`}
        />
      </h1>
    );
  }
  if (loading) return <div className="h-[56px]" />;
  return (
    <h1
      data-long={title.length > 32 ? "" : undefined}
      className={`studio-anim-fade-in font-semibold text-ink ${
        full ? "studio-full-name-big" : "text-[38px] leading-[1.05] tracking-tight"
      }`}
    >
      {title}
    </h1>
  );
}

/**
 * Studio hero for a title: the backdrop fading down, the poster on the left and, beside it, the
 * logo, facts, pills, progress, actions and overview. Every piece comes from the page so the
 * classic hero's features stay where the page computes them.
 */
export function StudioTitleHero({
  title,
  logo,
  loading,
  originalTitle,
  poster: wanted,
  posterElse,
  backdrop,
  facts,
  pills,
  aside,
  below,
  progress,
  actions,
  tagline,
  overview,
  menu,
  trailer,
}: {
  title: string;
  logo?: string;
  loading: boolean;
  originalTitle?: string;
  poster?: string;
  /** Shown when the poster can't be loaded. */
  posterElse?: string;
  backdrop?: string;
  facts: Array<string | null | undefined | false>;
  pills: ReactNode;
  aside?: ReactNode;
  below?: ReactNode;
  progress?: ReactNode;
  actions: ReactNode;
  tagline?: string;
  overview?: string;
  /** Right-click menu for the hero. */
  menu: StudioMenuEntry[];
  /** "Auto-play trailer on detail pages". */
  trailer?: HeroTrailer;
}) {
  const [front, setFront] = useState<HTMLElement | null>(null);
  const [lost, setLost] = useState<string>();
  const poster = wanted && wanted === lost ? posterElse : wanted;
  const [menuAt, setMenuAt] = useState<{ x: number; y: number } | null>(null);
  const [expanded, setExpanded] = useState(false);
  const shownFacts = facts.filter((f): f is string => !!f);
  return (
    <section
      ref={setFront}
      className="relative"
      data-scroll-anchor="detail-hero"
      data-tv-hero-zone
      onContextMenu={(e) => {
        if ((e.target as Element).closest("input, textarea, [contenteditable='true']")) return;
        e.preventDefault();
        setMenuAt({ x: e.clientX, y: e.clientY });
      }}
    >
      <div
        aria-hidden
        className="studio-title-art pointer-events-none absolute inset-x-0 top-0 overflow-hidden h-[520px]"
      >
        {backdrop ? (
          <img
            key={backdrop}
            src={backdrop}
            alt=""
            decoding="async"
            className="studio-title-backdrop studio-anim-fade-in h-full w-full object-cover opacity-75"
          />
        ) : null}
        {trailer && (
          // As dim as the picture, but not see-through: the picture must not show in the video.
          <div className="studio-title-backdrop absolute inset-0 brightness-75">
            <DetailHeroTrailer {...trailer} soundIn={front} soundAt="top-[60px] end-7 z-10" />
          </div>
        )}
        <div className="absolute inset-0 bg-gradient-to-r from-[color-mix(in_srgb,var(--color-canvas)_70%,transparent)] via-[color-mix(in_srgb,var(--color-canvas)_34%,transparent)] to-transparent rtl:bg-gradient-to-l" />
        <div className="absolute inset-x-0 bottom-0 h-3/5 bg-gradient-to-t from-[color-mix(in_srgb,var(--color-canvas)_88%,transparent)] to-transparent" />
      </div>
      <div className="relative flex items-end gap-7 px-7 pt-[96px]">
        <div className="w-[208px] shrink-0 self-start max-md:hidden">
          {poster ? (
            <ArtworkButton src={poster} title={title}>
              <img
                src={poster}
                onError={() => setLost(poster)}
                alt=""
                draggable={false}
                decoding="async"
                data-studio-title-poster=""
                className="aspect-[2/3] w-full rounded-[var(--studio-radius-md)] object-cover shadow-[0_18px_40px_-18px_rgba(0,0,0,0.85)] ring-1 ring-[color-mix(in_srgb,var(--color-ink)_8%,transparent)]"
              />
            </ArtworkButton>
          ) : (
            <div className="aspect-[2/3] w-full rounded-[var(--studio-radius-md)] bg-elevated" />
          )}
        </div>
        <div className="flex min-w-0 flex-1 flex-col gap-2.5">
          <StudioTitleLogo title={title} logo={logo} loading={loading} />
          {originalTitle && originalTitle !== title && (
            <p className="text-[16.5px] font-normal text-ink/80">
              <bdi>{originalTitle}</bdi>
            </p>
          )}
          {shownFacts.length > 0 && (
            <p className="flex flex-wrap items-center gap-x-1.5 text-[13px] text-ink-muted">
              {shownFacts.map((fact, i) => (
                <span key={`${i}:${fact}`} className="flex items-center gap-1.5">
                  {i > 0 && <span aria-hidden>·</span>}
                  <bdi>{fact}</bdi>
                </span>
              ))}
            </p>
          )}
          <div className="relative flex flex-wrap items-center gap-2 text-[12.5px] font-medium text-ink-muted">
            {pills}
          </div>
          {aside && <div className="flex flex-wrap items-center gap-3">{aside}</div>}
          {below}
          {progress}
          <div className="mt-2">{actions}</div>
        </div>
      </div>
      {(tagline || overview) && (
        <div className="relative mt-5 px-7">
          <div className="max-w-[680px]">
            {tagline && (
              <p className="mb-1.5 text-[12px] font-medium uppercase tracking-[0.14em] text-ink-subtle">
                {tagline}
              </p>
            )}
            {overview && (
              <button
                type="button"
                aria-expanded={expanded}
                onClick={() => setExpanded((v) => !v)}
                className={`block text-start text-[13.5px] leading-[1.6] text-ink-muted transition-colors hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ink/40 ${
                  expanded ? "" : "line-clamp-3"
                }`}
              >
                {overview}
              </button>
            )}
          </div>
        </div>
      )}
      {menuAt && <StudioContextMenu at={menuAt} entries={menu} onClose={() => setMenuAt(null)} />}
    </section>
  );
}

/** The primary play button with its source menu, Studio style. */
export function StudioPlayButton({
  label,
  onPlay,
  onChooseSource,
  menu,
  triggerProps,
}: {
  label: string;
  onPlay: () => void;
  onChooseSource: () => void;
  menu: StudioMenuEntry[];
  triggerProps?: HTMLAttributes<HTMLButtonElement>;
}) {
  const t = useT();
  const [open, setOpen] = useState(false);
  const wrap = useRef<HTMLDivElement>(null);
  return (
    <div ref={wrap} className="inline-flex items-stretch">
      <button
        {...triggerProps}
        type="button"
        data-tv-initial-focus
        onClick={onPlay}
        onContextMenu={(e) => {
          e.preventDefault();
          e.stopPropagation();
          onChooseSource();
        }}
        className={`${buttonClass("primary", "lg")} rounded-e-none pe-4 ps-5`}
      >
        <Play size={16} fill="currentColor" aria-hidden />
        <span key={label} className="studio-anim-fade-in">
          {label}
        </span>
      </button>
      <button
        type="button"
        aria-label={t("More options")}
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
        className={`${buttonClass("primary", "lg")} w-10 rounded-s-none border-s border-[color-mix(in_srgb,var(--studio-primary-ink)_18%,transparent)] !px-0`}
      >
        <ChevronDown
          size={16}
          strokeWidth={2}
          aria-hidden
          className={`transition-transform duration-200 ${open ? "rotate-180" : ""}`}
        />
      </button>
      <Popover anchorRef={wrap} open={open} onClose={() => setOpen(false)} width={250}>
        <MenuEntries entries={menu} close={() => setOpen(false)} />
      </Popover>
    </div>
  );
}

/** A Studio menu opened at the pointer. Closes on Escape, an outside press, scroll and resize. */
export function StudioContextMenu({
  at,
  entries,
  onClose,
}: {
  at: { x: number; y: number };
  entries: StudioMenuEntry[];
  onClose: () => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState(at);

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const r = el.getBoundingClientRect();
    const x = Math.max(8, Math.min(at.x, window.innerWidth - r.width - 8));
    const y = Math.max(8, Math.min(at.y, window.innerHeight - r.height - 8));
    setPos({ x, y });
    el.querySelector<HTMLElement>("[role^='menuitem']:not(:disabled)")?.focus({
      preventScroll: true,
    });
  }, [at]);

  useEffect(() => {
    const onDown = (e: PointerEvent) => {
      if (!ref.current?.contains(e.target as Node)) onClose();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        onClose();
        return;
      }
      if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
      const items = [
        ...(ref.current?.querySelectorAll<HTMLElement>("[role^='menuitem']:not(:disabled)") ?? []),
      ];
      if (items.length === 0) return;
      e.preventDefault();
      const at = items.indexOf(document.activeElement as HTMLElement);
      const next = e.key === "ArrowDown" ? at + 1 : at - 1;
      items[(next + items.length) % items.length].focus();
    };
    const close = () => onClose();
    // Back and Escape are for this menu alone; a full screen title would close with it.
    const removeBack = pushBackHandler(() => {
      onClose();
      return true;
    });
    document.addEventListener("pointerdown", onDown, true);
    document.addEventListener("keydown", onKey, true);
    window.addEventListener("resize", close);
    window.addEventListener("blur", close);
    document.addEventListener("scroll", close, true);
    return () => {
      removeBack();
      document.removeEventListener("pointerdown", onDown, true);
      document.removeEventListener("keydown", onKey, true);
      window.removeEventListener("resize", close);
      window.removeEventListener("blur", close);
      document.removeEventListener("scroll", close, true);
    };
  }, [onClose]);

  return createPortal(
    <div
      ref={ref}
      role="menu"
      data-popover-menu=""
      style={{ left: pos.x, top: pos.y }}
      className={`studio-anim-pop fixed z-[320] flex w-[260px] flex-col p-1 ${surfaceClass}`}
    >
      <MenuEntries entries={entries} close={onClose} />
    </div>,
    document.body,
  );
}
