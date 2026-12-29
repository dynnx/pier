import { useT } from "@/lib/i18n";

export function NewBadge() {
  const t = useT();
  return (
    <span className="inline-flex shrink-0 items-center rounded-sm bg-accent/10 px-1.5 py-[1px] text-[9px] font-bold uppercase tracking-[0.14em] text-accent ring-1 ring-accent/25">
      {t("New")}
    </span>
  );
}

export function UpcomingBadge() {
  const t = useT();
  return (
    <span className="inline-flex shrink-0 items-center rounded-sm bg-white/[0.06] px-1.5 py-[1px] text-[9px] font-medium uppercase tracking-[0.14em] text-ink-subtle">
      {t("Upcoming")}
    </span>
  );
}

/** One warm amber for filler: light on a dark theme, deep on a light one, after the theme's text. */
export const FILLER_TONE = "oklch(from var(--color-ink) clamp(0.45, l, 0.8) 0.14 70)";
/** The same on what is chosen, where text and ground have changed places. */
export const FILLER_TONE_CHOSEN = "oklch(from var(--color-canvas) clamp(0.45, l, 0.8) 0.14 70)";
/** The same on a picture or on what is dark in every theme. */
const FILLER_TONE_DARK = "oklch(0.8 0.14 70)";

/** Filler: a full dot. Partly filler: a ring, half full. Told apart by shape, not by colour. */
export function FillerDot({
  mixed,
  chosen,
  onDark,
  className = "",
}: {
  mixed?: boolean;
  chosen?: boolean;
  onDark?: boolean;
  className?: string;
}) {
  return (
    <span
      aria-hidden
      data-filler-dot={mixed ? "mixed" : "filler"}
      className={`inline-block size-[7px] shrink-0 rounded-full border border-current ${mixed ? "" : "bg-current"} ${className}`}
      style={{
        color: onDark ? FILLER_TONE_DARK : chosen ? FILLER_TONE_CHOSEN : FILLER_TONE,
        ...(mixed && {
          backgroundImage: "linear-gradient(to right, currentColor 50%, transparent 50%)",
        }),
      }}
    />
  );
}

/** `onDark`: over a picture, or in the parts of the player that are dark in every theme. */
export function FillerBadge({ mixed, onDark }: { mixed?: boolean; onDark?: boolean }) {
  const t = useT();
  return (
    <span
      data-filler-badge
      className={`inline-flex shrink-0 items-center gap-1 rounded-sm px-1.5 py-[1px] text-[9px] font-medium uppercase tracking-[0.14em] ${
        onDark ? "bg-black/70 text-white/90" : "bg-ink/[0.07] text-ink-muted"
      }`}
    >
      <FillerDot mixed={mixed} onDark={onDark} className="!size-[6px]" />
      {mixed ? t("Partly filler") : t("Filler")}
    </span>
  );
}
