import { useBpT } from "./bp-i18n";
import { BpsBadge, useBpStudio } from "./studio";

/** Filler on the big screen, in the look that is chosen. It takes the size of the line it is in. */
export function BpFillerBadge({ mixed }: { mixed: boolean }) {
  const t = useBpT();
  const studio = useBpStudio();
  const word = mixed ? t("Partly filler") : t("Filler");
  if (studio) return <BpsBadge tone="neutral">{word}</BpsBadge>;
  return (
    <span className="shrink-0 rounded-full bg-[color-mix(in_oklab,var(--bp-void)_82%,transparent)] px-[6px] py-[1px] uppercase tracking-[0.1em] text-ink">
      {word}
    </span>
  );
}
