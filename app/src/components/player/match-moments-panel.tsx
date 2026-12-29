import { X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useT } from "@/lib/i18n";
import { watchOutsideMouseDown } from "@/lib/player/overlay-dismiss";
import { usePlaybackPositionGated } from "@/lib/player/playback-clock";
import { isStart, type MatchMoment } from "@/lib/sports/match-moments";
import { secondOf } from "@/lib/sports/match-video";
import { MomentMark } from "@/views/sports/moment-mark";
import { useMomentName, useMomentNote } from "@/views/sports/moment-names";
import type { MatchMomentsControl } from "@/views/player/hooks/use-match-moments";
import type { MatchTour } from "@/views/player/hooks/use-match-tour";
import { fmtTime } from "./transport/transport-utils";

/** The key moments of the match in this video, behind one small button above the controls. */
export function MatchMomentsPanel({
  control,
  visible,
  loading = false,
  onOpenChange,
}: {
  control: MatchMomentsControl;
  visible: boolean;
  loading?: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const t = useT();
  const [open, setOpen] = useState(false);
  const wrap = useRef<HTMLDivElement>(null);
  const opener = useRef<HTMLButtonElement>(null);
  const told = useRef(onOpenChange);
  told.current = onOpenChange;
  useEffect(() => {
    if (!open) return;
    told.current(true);
    const stopWatching = watchOutsideMouseDown((event) => {
      if (!wrap.current?.contains(event.target as Node)) setOpen(false);
    });
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      // Only this list closes, not the video under it.
      event.preventDefault();
      event.stopImmediatePropagation();
      setOpen(false);
      opener.current?.focus();
    };
    window.addEventListener("keydown", onKey, true);
    return () => {
      told.current(false);
      stopWatching();
      window.removeEventListener("keydown", onKey, true);
    };
  }, [open]);

  const { tour } = control;
  const fresh = useJustChanged(tour?.moment?.id);
  if (loading && !tour) return null;
  return (
    <div
      ref={wrap}
      className={`pointer-events-none absolute start-7 bottom-44 z-30 flex flex-col items-start gap-2 transition-opacity duration-200 ${
        visible || open || (tour && (loading || fresh || tour.waiting))
          ? "opacity-100"
          : "invisible opacity-0"
      }`}
    >
      {open && <MomentList control={control} onClose={() => setOpen(false)} />}
      <div className="flex flex-wrap items-center gap-2">
        <button
          ref={opener}
          type="button"
          data-match-moments
          aria-expanded={open}
          onClick={() => setOpen((value) => !value)}
          className={PILL}
        >
          {t("Key moments")}
        </button>
        {tour && (
          <>
            <button type="button" onClick={tour.next} className={PILL}>
              {t("Next moment")}
            </button>
            <button type="button" onClick={tour.live} className={PILL}>
              {t("Go to live")}
            </button>
            <TourStep control={control} tour={tour} />
          </>
        )}
      </div>
    </div>
  );
}

const PILL =
  "pointer-events-auto inline-flex h-[42px] items-center rounded-full border border-white/10 bg-canvas/80 px-5 text-[14px] font-semibold text-ink backdrop-blur-md transition-colors hover:bg-canvas/95";

/** True for a few seconds after `value` became another one. */
function useJustChanged(value: string | undefined): boolean {
  const [fresh, setFresh] = useState(false);
  useEffect(() => {
    if (!value) return setFresh(false);
    setFresh(true);
    const timer = setTimeout(() => setFresh(false), 6000);
    return () => clearTimeout(timer);
  }, [value]);
  return fresh;
}

/** Which moment is on. Not with covered scores: even how many there are would tell something. */
function TourStep({ control, tour }: { control: MatchMomentsControl; tour: MatchTour }) {
  const t = useT();
  const name = useMomentName();
  const note = useMomentNote();
  const { moment } = tour;
  if (control.covered) return null;
  const told = moment ? [name(moment), note(moment)].filter(Boolean) : [];
  return (
    <p
      aria-live="polite"
      className="max-w-[520px] truncate px-2 text-[14px] text-ink [text-shadow:0_1px_6px_rgba(0,0,0,0.85)]"
    >
      {[...told, t("{n} of {total}", { n: tour.step, total: tour.total })].join(" · ")}
    </p>
  );
}

function MomentList({ control, onClose }: { control: MatchMomentsControl; onClose: () => void }) {
  const t = useT();
  const name = useMomentName();
  const { clock, moments, covered } = control;
  // Which start a press would set follows the picture.
  usePlaybackPositionGated(!clock.exact);
  const start = control.nextStart();
  const near = control.startIsNear();
  const toFind = near ? null : moments.find((one) => isStart(one) && control.reachable(one));
  return (
    <div
      role="dialog"
      aria-label={t("Key moments")}
      className="pointer-events-auto flex max-h-[min(560px,calc(100vh-330px))] w-[380px] max-w-[calc(100vw-56px)] flex-col overflow-hidden rounded-xl bg-elevated shadow-[0_18px_50px_-18px_rgba(0,0,0,0.75)]"
    >
      <header className="flex shrink-0 items-center gap-3 px-4 pt-3 pb-1">
        <h2 className="min-w-0 flex-1 truncate text-[17px] font-medium text-ink">
          {t("Key moments")}
        </h2>
        <button
          type="button"
          onClick={() => control.setCovered(!covered)}
          className="rounded-full px-2 py-1 text-[12.5px] text-ink-muted transition-colors hover:text-ink"
        >
          {t(covered ? "Show the score" : "Hide scores")}
        </button>
        <button
          type="button"
          aria-label={t("Close")}
          onClick={onClose}
          className="flex h-7 w-7 items-center justify-center rounded-full text-ink-muted transition-colors hover:bg-raised hover:text-ink"
        >
          <X size={14} />
        </button>
      </header>
      {!clock.exact && start && (near || toFind) && (
        <div className="shrink-0 px-4 pt-1 pb-3">
          <p className="text-[12.5px] leading-snug text-ink-muted">
            {t(
              clock.zeroMs === null
                ? "Pier does not know yet where the game starts in this video."
                : "The times are a guess until you set where the game starts.",
            )}
          </p>
          <button
            type="button"
            onClick={() => (toFind ? control.jump(toFind) : control.setStart())}
            className="mt-2.5 h-9 rounded-full bg-ink px-4 text-[13px] font-semibold text-canvas transition-opacity hover:opacity-90"
          >
            {toFind
              ? t("Find the start of the game")
              : t("{moment} is right now", { moment: name(start) })}
          </button>
        </div>
      )}
      <ul className="min-h-0 flex-1 overflow-y-auto px-2 pb-2">
        {moments.map((moment) => (
          <MomentRow key={moment.id} moment={moment} control={control} />
        ))}
      </ul>
      {clock.exact && (
        <button
          type="button"
          onClick={control.forgetStart}
          className="shrink-0 px-4 py-3 text-start text-[12.5px] text-ink-muted transition-colors hover:text-ink"
        >
          {t("Set the start again")}
        </button>
      )}
    </div>
  );
}

function MomentRow({ moment, control }: { moment: MatchMoment; control: MatchMomentsControl }) {
  const t = useT();
  const name = useMomentName();
  const note = useMomentNote();
  const { clock, game } = control;
  const at = secondOf(moment, clock);
  const reachable = control.reachable(moment);
  const small = note(moment);
  const inVideo = at !== null && at >= -5 && at < control.durationSec;
  return (
    <li>
      <button
        type="button"
        disabled={!reachable}
        onClick={() => control.jump(moment)}
        className="flex w-full items-center gap-3 rounded-lg px-2 py-2 text-start transition-colors enabled:hover:bg-raised disabled:opacity-55"
      >
        <span className="flex w-6 shrink-0 justify-center">
          <MomentMark moment={moment} game={game} />
        </span>
        <span className="min-w-0 flex-1">
          <span
            className={`line-clamp-2 text-[13px] leading-snug ${isStart(moment) ? "text-ink-muted" : "text-ink"}`}
          >
            {name(moment)}
          </span>
          {small && <span className="block text-[11.5px] text-ink-subtle">{small}</span>}
        </span>
        {inVideo && (
          <span className="shrink-0 text-[11.5px] tabular-nums text-ink-subtle">
            {clock.exact
              ? fmtTime(Math.max(0, at))
              : t("about {time}", { time: fmtTime(Math.max(0, Math.round(at / 60) * 60)) })}
          </span>
        )}
      </button>
    </li>
  );
}
