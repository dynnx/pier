import { useRef } from "react";
import { useBpT } from "../bp-i18n";
import { useBpPlayerOptional } from "./bp-player-context";
import { S_PILL_MAIN, S_PILL_QUIET, S_TEXT } from "./bp-player-studio";
import { BP_STAGE_BOTTOM, blockSpaceActivate, useBpStageRing } from "./bp-up-next";

/** The film plays without its sound. It stands above the title, across from the skip button. */
export function BpNoAudio({
  onSwitch,
  onDismiss,
}: {
  onSwitch?: () => void;
  onDismiss: () => void;
}) {
  const t = useBpT();
  const rootRef = useRef<HTMLDivElement | null>(null);
  const focusable = useBpPlayerOptional()?.chromeUp ?? true;
  useBpStageRing(rootRef, focusable);
  const action = {
    type: "button" as const,
    "data-bp-focusable": focusable ? "" : undefined,
    "data-bp-chip": true,
    onKeyDown: blockSpaceActivate,
  };
  return (
    <div
      ref={rootRef}
      role="status"
      className="pointer-events-auto absolute start-[var(--bp-gutter)] flex max-w-[min(46vw,760px)] flex-col gap-[clamp(10px,1.4vh,18px)] rounded-[var(--bp-r-md)] bg-elevated/95 p-[clamp(14px,2vh,26px)] transition-[bottom] duration-[var(--bp-dur)] ease-[var(--bp-ease)] motion-reduce:transition-none"
      style={{ bottom: BP_STAGE_BOTTOM }}
    >
      <p className={S_TEXT} style={{ color: "var(--color-ink)" }}>
        {t("No sound: this player can't play this video's audio format.")}
      </p>
      <div className="flex items-center gap-[clamp(9px,0.9vw,16px)]">
        {onSwitch && (
          <button {...action} onClick={onSwitch} className={S_PILL_MAIN}>
            {t("Switch player")}
          </button>
        )}
        <button {...action} onClick={onDismiss} className={S_PILL_QUIET}>
          {t("Dismiss")}
        </button>
      </div>
    </div>
  );
}
