import { useEffect, useSyncExternalStore } from "react";
import { useActiveKid } from "@/lib/profiles";
import { useT } from "@/lib/i18n";
import type { SourceReason } from "@/lib/source-reason";
import { FixButton } from "./reason-line";

type Trailer = { of: string; play: () => void } | null;
let trailer: Trailer = null;
const listeners = new Set<() => void>();
const listen = (on: () => void) => {
  listeners.add(on);
  return () => void listeners.delete(on);
};
/** The page says how its trailer is played, for where there is nothing else to watch. */
export function useOffersTrailer(of: string, play: (() => void) | null) {
  useEffect(() => {
    if (!play) return;
    const mine = { of, play };
    trailer = mine;
    listeners.forEach((l) => l());
    return () => {
      if (trailer !== mine) return;
      trailer = null;
      listeners.forEach((l) => l());
    };
  }, [of, play]);
}

export type Nothing = SourceReason & {
  /** Asking again can bring something. */
  again?: boolean;
};

/** Nothing to play: said once, where the sources are, with everything that can be done now. */
export function NothingHere({
  of,
  what,
  reason,
  onAgain,
}: {
  /** The title, whose trailer may be there. */
  of: string;
  /** The episode it is about. */
  what?: string;
  reason: Nothing;
  onAgain?: () => void;
}) {
  const t = useT();
  const kid = useActiveKid();
  const offered = useSyncExternalStore(listen, () => trailer);
  const action =
    "rounded-sm font-medium text-ink underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ink";
  return (
    <div
      role="status"
      data-no-provider=""
      className="calm-in flex min-w-0 flex-wrap items-baseline gap-x-6 gap-y-1 text-[14px]"
    >
      <p className="text-ink-muted">
        {what && <span className="me-2 text-ink">{what}</span>}
        {t(reason.words)}
      </p>
      <div className="flex flex-wrap items-center gap-x-6 gap-y-1">
        {reason.fix && !kid && <FixButton fix={reason.fix} />}
        {reason.again !== false && onAgain && (
          <button type="button" data-again="" onClick={onAgain} className={action}>
            {t("Try again")}
          </button>
        )}
        {offered?.of === of && (
          <button type="button" data-trailer="" onClick={offered.play} className={action}>
            {t("Play trailer")}
          </button>
        )}
      </div>
    </div>
  );
}
