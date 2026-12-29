import { pushBackHandler } from "@/lib/back-intercept";
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { SlidersHorizontal } from "lucide-react";
import { FillerBadge } from "../badges";
import { SPOILER_TEXT_CLASS, type SpoilerMask } from "@/lib/spoilers";
import { useT } from "@/lib/i18n";
import { useFullTitle } from "./full-title";

/** The next episode to watch, on its picture. */
export function UpNext() {
  const t = useT();
  return <span className="studio-full-next">{t("Up next")}</span>;
}

/**
 * The line under an episode's picture in full screen: number and name, and its length. The buttons
 * take the length's place under the pointer, with the keyboard, and where nothing can hover.
 */
export function FullEpisodeLine({
  number,
  title,
  runtime,
  filler,
  fillerMixed,
  spoiler,
  onPlay,
  children,
}: {
  number: number;
  title: string;
  runtime?: number | string | null;
  filler?: boolean;
  fillerMixed?: boolean;
  spoiler?: SpoilerMask;
  /** Absent where the whole card already is the button. */
  onPlay?: () => void;
  children?: ReactNode;
}) {
  const t = useT();
  const name = (
    <>
      <bdi className="tabular-nums">{number}.</bdi>{" "}
      <bdi className={spoiler?.title ? SPOILER_TEXT_CLASS : undefined}>{title}</bdi>
    </>
  );
  // An add-on may send "24 min" instead of 24.
  const minutes = typeof runtime === "string" ? parseInt(runtime, 10) : runtime;
  return (
    <div className="studio-full-line">
      {onPlay ? (
        <button
          type="button"
          onClick={onPlay}
          className="studio-full-name"
          title={spoiler?.title ? undefined : title}
        >
          {name}
        </button>
      ) : (
        <span className="studio-full-name">{name}</span>
      )}
      {(filler || fillerMixed) && <FillerBadge mixed={!filler} />}
      {!!minutes && <span className="studio-full-time">{t("{n} min", { n: minutes })}</span>}
      {children && <span className="studio-full-tools">{children}</span>}
    </div>
  );
}

/**
 * The tools of an episode list. In full screen one small button beside the season holds them, so
 * the line over the cards stays as quiet as the picture above it.
 */
export function EpisodeTools({ children }: { children: ReactNode }) {
  const t = useT();
  const full = useFullTitle();
  const [open, setOpen] = useState(false);
  // Back and Escape put the open tools away first, before they leave the title.
  useEffect(() => {
    if (!full || !open) return;
    return pushBackHandler(() => {
      setOpen(false);
      return true;
    });
  }, [full, open]);
  if (!full) return <>{children}</>;
  const label = t("Episode tools");
  return (
    <>
      {open && <div className="studio-full-toolrow">{children}</div>}
      <button
        type="button"
        data-episode-tools=""
        aria-label={label}
        title={label}
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
        className="studio-full-toolbtn"
      >
        <SlidersHorizontal size={17} strokeWidth={2} aria-hidden />
      </button>
    </>
  );
}

/**
 * Holds the preview of an episode in full screen. Its row stands at the foot of the window and cuts
 * off what is taller, so the preview lies over the page, moved up as far as it needs to show whole.
 */
export function FullPreview({
  card,
  onClose,
  children,
}: {
  card: HTMLElement | null;
  onClose: () => void;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const box = ref.current;
    const inner = box?.firstElementChild as HTMLElement | null;
    if (!box || !card || !inner) return;
    // The preview stands 8 px out of its box on every side, and 8 px off the window's edges.
    const at = card.getBoundingClientRect();
    const top = Math.min(at.top, window.innerHeight - inner.offsetHeight);
    const left = Math.min(at.left, window.innerWidth - at.width - 16);
    box.style.top = `${Math.max(16, top)}px`;
    box.style.left = `${Math.max(16, left)}px`;
    box.style.width = `${at.width}px`;
  }, [card]);
  const close = useRef(onClose);
  close.current = onClose;
  useEffect(() => {
    const go = (e: Event) => {
      if (!(e.target instanceof Node && ref.current?.contains(e.target))) close.current();
    };
    window.addEventListener("scroll", go, true);
    window.addEventListener("resize", go);
    return () => {
      window.removeEventListener("scroll", go, true);
      window.removeEventListener("resize", go);
    };
  }, []);
  return createPortal(
    <div ref={ref} data-full-preview="" className="fixed z-[100]">
      {children}
    </div>,
    document.body,
  );
}
