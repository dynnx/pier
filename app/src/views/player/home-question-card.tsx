import { useIsStudio } from "@/chrome/studio/use-studio";
import { Button } from "@/components/studio";
import { useT } from "@/lib/i18n";
import { isAndroidTv } from "@/lib/platform";
import type { HomeQuestion } from "./hooks/use-auto-retry";

export const HOME_QUESTION =
  "This video comes from a device in your home ({address}). Is it yours?";

export function homeWait(t: ReturnType<typeof useT>, seconds: number): string {
  return seconds === 1
    ? t("Without an answer, Pier tries another source in 1 second.")
    : t("Without an answer, Pier tries another source in {seconds} seconds.", { seconds });
}

/** Two like buttons: only the one with the focus is white, so just one looks chosen. */
const WHITE = "focus:bg-ink focus:text-canvas";
const CLASSIC = `flex h-11 items-center justify-center rounded-xl bg-raised text-[14px] font-semibold text-ink outline-none transition-colors ${WHITE}`;

/**
 * Asked before a video from outside opens a device in the home. Focus starts on "No", so a key
 * pressed a moment too late allows nothing. The TV's is in bp-source-error.
 */
export function HomeQuestionCard({ address, leftSec, onYes, onNo }: HomeQuestion) {
  const t = useT();
  const studio = useIsStudio() && !isAndroidTv();
  const question = t(HOME_QUESTION, { address });
  const wait = leftSec != null && homeWait(t, leftSec);

  if (studio)
    return (
      <div className="animate-fade-in absolute inset-0 z-[90] flex items-center justify-center bg-black/70 p-6">
        <div
          role="alertdialog"
          aria-label={question}
          className="flex w-[min(94vw,480px)] flex-col gap-5 rounded-[var(--studio-radius-lg)] border border-edge bg-surface p-6"
        >
          <div className="flex flex-col gap-2">
            <h2 className="break-words text-[20px] font-semibold leading-7 text-ink">{question}</h2>
            {wait && <p className="text-[16px] leading-6 text-ink-muted">{wait}</p>}
          </div>
          <div className="flex flex-wrap justify-end gap-2.5">
            <Button size="lg" autoFocus className={WHITE} onClick={onNo}>
              {t("No")}
            </Button>
            <Button size="lg" className={WHITE} onClick={onYes}>
              {t("Yes, play it")}
            </Button>
          </div>
        </div>
      </div>
    );

  return (
    <div className="animate-fade-in absolute inset-0 z-[90] flex items-center justify-center bg-canvas/85 p-6 backdrop-blur-md">
      <div
        role="alertdialog"
        aria-label={question}
        className="animate-modal-in flex w-[min(94vw,440px)] flex-col items-center gap-6 rounded-2xl border border-edge-soft bg-elevated/95 px-7 py-8 text-center shadow-[0_30px_90px_-25px_rgba(0,0,0,0.7)]"
      >
        <div className="flex flex-col gap-2">
          <h2 className="break-words font-display text-[20px] font-medium text-ink">{question}</h2>
          {wait && <p className="text-[13.5px] leading-relaxed text-ink-muted">{wait}</p>}
        </div>
        <div className="flex w-full items-center gap-2.5">
          <button
            type="button"
            autoFocus
            onClick={onNo}
            className={`${CLASSIC} flex-1`}
          >
            {t("No")}
          </button>
          <button
            type="button"
            onClick={onYes}
            className={`${CLASSIC} flex-[1.4]`}
          >
            {t("Yes, play it")}
          </button>
        </div>
      </div>
    </div>
  );
}
