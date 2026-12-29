import type { ReactNode } from "react";
import { useT } from "@/lib/i18n";
import type { LiveStatus } from "@/lib/subling/player-link";

/** Over live TV with subtitles from the sound, while the controls are there: how far behind live
 * it plays, the way back, and off (or on again) for this channel. */
export function LiveSubsChip({
  status,
  onBackToLive,
  onSwitch,
  top,
}: {
  status: LiveStatus;
  onBackToLive: () => void;
  onSwitch: (on: boolean) => void;
  /** In a tile of Multiview, whose own top bar is lower. */
  top?: number;
}) {
  const t = useT();
  const { making, holding, behind } = status;
  return (
    <div
      style={{ top }}
      className="pointer-events-none absolute inset-x-0 top-[84px] z-[6] flex justify-center px-4"
    >
      <div
        className={`pointer-events-auto flex max-w-full flex-wrap items-center justify-center gap-y-1 rounded-[10px] bg-black/70 text-white ${
          top === undefined ? "gap-x-4 px-4 py-2 text-[14px]" : "gap-x-3 px-3 py-1.5 text-[12px]"
        }`}
      >
        {holding && <span role="status">{t("Falling a few seconds behind live for the subtitles…")}</span>}
        {!holding && behind > 0 && (
          <>
            <span>{t("{n} s behind live", { n: behind })}</span>
            <Press onClick={onBackToLive}>{t("Back to live")}</Press>
          </>
        )}
        <Press onClick={() => onSwitch(!making)}>
          {making ? t("Subtitles off for this channel") : t("Make subtitles from the sound")}
        </Press>
      </div>
    </div>
  );
}

function Press({ onClick, children }: { onClick: () => void; children: ReactNode }) {
  return (
    <button type="button" onClick={onClick} className="underline-offset-4 hover:underline">
      {children}
    </button>
  );
}
