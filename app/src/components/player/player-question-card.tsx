import { X } from "lucide-react";
import { useEffect, useRef, useSyncExternalStore } from "react";
import { useIsStudio } from "@/chrome/studio/use-studio";
import { isTypingTarget } from "@/lib/hotkeys";
import { useT } from "@/lib/i18n";
import { getLeaveConfirm, subscribeLeaveConfirm } from "@/lib/player/leave-confirm";
import {
  playerQuestion,
  showPlayerQuestions,
  subscribePlayerQuestion,
} from "@/lib/player/player-question";

/** Only the button with the focus is white, so just one looks chosen (home-question-card.tsx). */
const BUTTON =
  "h-9 shrink-0 rounded-full text-[13.5px] font-semibold text-ink outline-none transition-colors focus:bg-ink focus:text-canvas";

/**
 * Over a part of the picture only: the film goes on, and the window's own buttons stay free. Focus
 * starts on "Not now", so a key pressed a moment too late allows nothing.
 */
export function PlayerQuestionCard({
  channel,
  child,
  hidden,
  top,
}: {
  channel: string;
  child: boolean;
  /** Another question of the player is there. */
  hidden: boolean;
  /** In a tile of Multiview, whose own top bar is lower. */
  top?: number;
}) {
  const t = useT();
  const studio = useIsStudio();
  const question = useSyncExternalStore(subscribePlayerQuestion, playerQuestion);
  const leaving = useSyncExternalStore(subscribeLeaveConfirm, getLeaveConfirm).open;
  const cardRef = useRef<HTMLDivElement>(null);
  const shown = !hidden && !leaving ? question : null;

  // Gone with the channel, and with who watches.
  useEffect(() => showPlayerQuestions(), [channel, child]);

  useEffect(() => {
    const card = cardRef.current;
    if (!shown || !card) return;
    const active = document.activeElement;
    const typing = active?.matches("input, textarea, select, iframe, [contenteditable=true]");
    if (!typing) card.querySelector<HTMLElement>("[data-tv-modal-close]")?.focus();
    // Before the player: these would pause, seek and close it. A controller's come from nowhere.
    const onKey = (event: KeyboardEvent) => {
      // The remote's own navigation has moved the focus already (keyboard-navigation.ts).
      if (event.defaultPrevented) return;
      if (event.altKey || event.ctrlKey || event.metaKey || isTypingTarget(event)) return;
      const focused = document.activeElement;
      const inside = focused instanceof HTMLElement && card.contains(focused) ? focused : null;
      const step = event.key === "ArrowLeft" ? -1 : event.key === "ArrowRight" ? 1 : 0;
      const press = event.key === "Enter" || event.key === " ";
      if (event.key !== "Escape" && !(inside && (step || press))) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      if (event.repeat) return;
      if (event.key === "Escape") return shown.answer(null);
      if (press) return inside?.click();
      const buttons = [...card.querySelectorAll("button")];
      const right = getComputedStyle(card).direction === "rtl" ? -step : step;
      buttons[buttons.indexOf(inside as HTMLButtonElement) + right]?.focus();
    };
    window.addEventListener("keydown", onKey, true);
    return () => {
      window.removeEventListener("keydown", onKey, true);
      if (card.contains(document.activeElement)) (document.activeElement as HTMLElement).blur();
    };
  }, [shown]);

  if (!shown) return null;
  // The question itself, and then what comes with it.
  const [, ask, more] = /^(.*?[?？؟])\s*(.+)$/s.exec(shown.text) ?? [null, shown.text, ""];
  return (
    <div
      style={{ top }}
      className={`pointer-events-none absolute inset-x-0 top-[84px] z-[70] flex justify-center ${top === undefined ? "px-6" : "px-3"}`}
    >
      <div
        ref={cardRef}
        role="dialog"
        aria-label={ask}
        data-player-question=""
        data-tv-focus-scope=""
        onClick={(event) => event.stopPropagation()}
        onDoubleClick={(event) => event.stopPropagation()}
        className={`pointer-events-auto flex w-[min(100%,520px)] flex-col gap-3 border border-edge p-4 animate-popover-in ${
          studio ? "rounded-[var(--studio-radius-lg)] bg-surface" : "rounded-2xl bg-elevated/95"
        }`}
      >
        <div className="flex flex-col gap-1">
          <p className="text-[15.5px] font-semibold leading-6 text-ink">{ask}</p>
          {more && <p className="text-[13.5px] leading-5 text-ink-muted">{more}</p>}
        </div>
        <div className="flex flex-wrap items-center justify-end gap-2">
          <button
            type="button"
            onClick={() => shown.answer(true)}
            className={`${BUTTON} bg-raised px-4 hover:bg-ink hover:text-canvas`}
          >
            {shown.yes}
          </button>
          {shown.no && (
            <button
              type="button"
              onClick={() => shown.answer(false)}
              className={`${BUTTON} bg-raised px-4 hover:bg-ink hover:text-canvas`}
            >
              {shown.no}
            </button>
          )}
          <button
            type="button"
            data-tv-modal-close=""
            onClick={() => shown.answer(null)}
            aria-label={t("Not now")}
            title={t("Not now")}
            className={`${BUTTON} flex w-9 items-center justify-center hover:bg-raised`}
          >
            <X size={16} strokeWidth={2.2} aria-hidden />
          </button>
        </div>
      </div>
    </div>
  );
}
