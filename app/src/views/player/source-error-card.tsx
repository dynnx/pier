import { ListVideo, RotateCcw, ServerCrash, WifiOff } from "lucide-react";
import { useIsStudio } from "@/chrome/studio/use-studio";
import { isAndroidTv } from "@/lib/platform";
import { Button } from "@/components/studio";
import { useT } from "@/lib/i18n";
import type { SourceError } from "./hooks/use-auto-retry";
import { describeSourceError, STATUS_TEXT } from "./source-error-text";

export function SourceErrorCard({
  error,
  onlySource = false,
  reason,
  child = false,
  onChoose,
  onRetry,
}: {
  error: SourceError;
  /** A site video or a file on the viewer's own server: there is nothing else to pick from. */
  onlySource?: boolean;
  /** What the player itself said, when it knows better than the status. */
  reason?: string | null;
  /** A child is told to ask, without the reason. */
  child?: boolean;
  onChoose: () => void;
  onRetry: () => void;
}) {
  const t = useT();
  // PARITY-DRIFT: the Google TV app never had the Studio version of this screen.
  const studio = useIsStudio() && !isAndroidTv();
  const info = describeSourceError(error, reason, child);
  // Nothing was asked of the source itself.
  const quiet = error.exhausted || error.home;
  const codeLabel = error.status === 0 ? t("No response") : `HTTP ${error.status}`;
  const statusName = STATUS_TEXT[error.status];

  if (studio)
    return (
      <div className="animate-fade-in absolute inset-0 z-[90] flex items-center justify-center bg-black/70 p-6">
        <div className="flex w-[min(94vw,480px)] flex-col gap-5 rounded-[var(--studio-radius-lg)] border border-edge bg-surface p-6">
          <div className="flex flex-col gap-2">
            <h2 className="text-[20px] font-semibold leading-7 text-ink">{t(info.title)}</h2>
            {info.detail && (
              <p className="text-[16px] leading-6 text-ink-muted">{t(info.detail)}</p>
            )}
          </div>
          {!child && !reason && (!quiet || !!error.host) && (
            <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-5 text-[15px] leading-6">
              <dt className="text-ink-subtle">
                {quiet ? t("Last source tried") : t("Source said")}
              </dt>
              <dd className="min-w-0 text-ink">
                {!quiet && (
                  <div>
                    {codeLabel}
                    {statusName ? ` ${statusName}` : ""}
                  </div>
                )}
                {error.host && (
                  <div className="truncate text-ink-muted" title={error.host}>
                    {error.host}
                  </div>
                )}
              </dd>
            </dl>
          )}
          <div className="flex flex-wrap justify-end gap-2.5">
            <Button size="lg" onClick={onRetry}>
              {child ? t("Try again") : t("Retry")}
            </Button>
            <Button size="lg" variant="primary" onClick={onChoose}>
              {onlySource ? t("Back") : t("Choose another source")}
            </Button>
          </div>
        </div>
      </div>
    );

  return (
    <div className="animate-fade-in absolute inset-0 z-[90] flex items-center justify-center bg-canvas/85 p-6 backdrop-blur-md">
      <div className="animate-modal-in flex w-[min(94vw,440px)] flex-col items-center gap-5 rounded-2xl border border-edge-soft bg-elevated/95 px-7 py-8 text-center shadow-[0_30px_90px_-25px_rgba(0,0,0,0.7)]">
        <div className="flex h-14 w-14 items-center justify-center rounded-full bg-rose-500/12 text-rose-300">
          {info.offline ? (
            <WifiOff size={26} strokeWidth={2} />
          ) : (
            <ServerCrash size={26} strokeWidth={2} />
          )}
        </div>
        <div className="flex flex-col gap-2">
          <h2 className="font-display text-[20px] font-medium text-ink">{t(info.title)}</h2>
          {info.detail && (
            <p className="text-[13.5px] leading-relaxed text-ink-muted">{t(info.detail)}</p>
          )}
        </div>
        {!child && !reason && (!quiet || !!error.host) && (
          <div className="flex w-full flex-col gap-1 rounded-xl border border-edge-soft bg-canvas/50 px-4 py-3">
            <div className="flex items-center justify-between gap-3">
              <span className="text-[11px] font-semibold uppercase tracking-[0.16em] text-ink-subtle">
                {quiet ? t("Last source tried") : t("Source said")}
              </span>
              {!quiet && (
                <span className="font-mono text-[13px] font-semibold text-rose-300">
                  {codeLabel}
                  {statusName ? ` ${statusName}` : ""}
                </span>
              )}
            </div>
            {error.host && (
              <div className="truncate text-start font-mono text-[11.5px] text-ink-subtle">
                {error.host}
              </div>
            )}
          </div>
        )}
        <div className="flex w-full items-center gap-2.5">
          <button
            type="button"
            onClick={onRetry}
            className="flex h-11 flex-1 items-center justify-center gap-2 rounded-xl border border-edge-soft text-[14px] font-semibold text-ink-muted transition-colors hover:border-edge hover:text-ink"
          >
            <RotateCcw size={16} strokeWidth={2.2} />
            {child ? t("Try again") : t("Retry")}
          </button>
          <button
            type="button"
            onClick={onChoose}
            className="flex h-11 flex-[1.4] items-center justify-center gap-2 rounded-xl bg-accent text-[14px] font-semibold text-canvas transition-opacity hover:opacity-90"
          >
            {!onlySource && <ListVideo size={17} strokeWidth={2.2} />}
            {onlySource ? t("Back") : t("Choose another source")}
          </button>
        </div>
      </div>
    </div>
  );
}
