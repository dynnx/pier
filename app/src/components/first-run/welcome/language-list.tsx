import { useEffect, useRef } from "react";
import { findLanguage, gridStep, languageOption, WELCOME_LANGUAGES } from "@/lib/first-run/welcome";
import { isRtl, useT, type UiLanguage } from "@/lib/i18n";

/** Every language, large. Arrows and letters only move about; Enter or a click picks. */
export function LanguageList({
  picked,
  typed,
  onPick,
  onClose,
}: {
  picked: UiLanguage;
  /** Adds a letter to what is being typed. */
  typed: (key: string) => string[];
  onPick: (code: UiLanguage) => void;
  onClose: () => void;
}) {
  const t = useT();
  const grid = useRef<HTMLDivElement | null>(null);
  const items = () => [...(grid.current?.querySelectorAll<HTMLElement>("[role='radio']") ?? [])];
  useEffect(() => {
    grid.current
      ?.querySelector<HTMLElement>("[aria-checked='true']")
      ?.focus({ preventScroll: true });
  }, []);

  return (
    <div
      ref={grid}
      role="radiogroup"
      aria-label={t("firstRun.greeting.group")}
      className="pw-list"
      // Escape and the remote's Back press the list itself, which closes it.
      data-tv-modal-close=""
      onClick={(e) => e.target === e.currentTarget && onClose()}
      onKeyDown={(e) => {
        if (e.nativeEvent.isComposing || e.ctrlKey || e.metaKey || e.altKey) return;
        const all = items();
        const at = Math.max(0, all.indexOf(document.activeElement as HTMLElement));
        let to: number | null = null;
        if (e.key === "Escape") onClose();
        else if (e.key.length === 1 && e.key !== " ") {
          const hit = typed(e.key).map(findLanguage).find(Boolean);
          to = hit ? WELCOME_LANGUAGES.indexOf(hit) : at;
        } else {
          const cols = grid.current
            ? getComputedStyle(grid.current).gridTemplateColumns.split(" ").length
            : 1;
          to = gridStep(at, e.key, cols, isRtl(picked));
          if (to === null) return;
        }
        e.preventDefault();
        e.stopPropagation();
        if (to !== null) all[to]?.focus();
      }}
    >
      {WELCOME_LANGUAGES.map((code) => {
        const { nativeLabel, label } = languageOption(code);
        return (
          <button
            key={code}
            type="button"
            role="radio"
            lang={code}
            aria-checked={code === picked}
            tabIndex={code === picked ? 0 : -1}
            onClick={() => onPick(code)}
          >
            {nativeLabel}
            <small lang="en">{label === nativeLabel ? "\u00a0" : label}</small>
          </button>
        );
      })}
      {/* A remote's Back button presses this one. */}
      <button type="button" data-tv-modal-close="" className="sr-only" onClick={onClose}>
        {t("Close")}
      </button>
    </div>
  );
}
