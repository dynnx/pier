import { useMemo, useRef, useState, type KeyboardEvent } from "react";
import { flushSync } from "react-dom";
import type { FilmLanguage } from "@/lib/first-run/films";
import { languagesToLearn } from "@/lib/first-run/watch";
import { questionSize, type TimeOfDay } from "@/lib/first-run/welcome";
import { isRtl, useT, type UiLanguage } from "@/lib/i18n";
import { sublingLanguageName } from "@/lib/subling/tv/config";
import { useLanguageName } from "../still";
import { LanguageRow, type LanguageRowHandle } from "./language-row";
import { lineWidth } from "./word";

/**
 * The second half of a double click does not count: the question, or what the button says, only
 * just came.
 */
const DOUBLE_MS = 350;

export type Asking = {
  picked: FilmLanguage;
  /** A language already learned with Subling that is not in the row, while it is the picked one. */
  elsewhere: { code: string; picked: boolean } | null;
  learning: boolean;
  onLearning: () => void;
  onPick: (code: FilmLanguage) => void;
  onNext: (learning: boolean) => void;
  onBack: () => void;
};

/**
 * "How do you want to watch?", on the welcome page's own picture and in its place. The languages
 * come once somebody says they are learning one.
 */
export function Question({
  ui,
  time,
  size,
  still,
  fresh,
  picked,
  elsewhere,
  learning,
  onLearning,
  onPick,
  onNext,
  onBack,
}: Asking & {
  ui: UiLanguage;
  time: TimeOfDay;
  size: { w: number; h: number };
  still: boolean;
  /** It takes the place of the languages now, and not for someone who comes back to it. */
  fresh: boolean;
}) {
  const t = useT();
  const nameOf = useLanguageName();
  const night = time === "night";
  const row = useRef<LanguageRowHandle | null>(null);
  const just = useRef<HTMLButtonElement | null>(null);
  const learn = useRef<HTMLButtonElement | null>(null);
  const back = useRef<HTMLButtonElement | null>(null);
  const [came] = useState(() => (fresh ? performance.now() : -DOUBLE_MS));
  const turned = useRef(came);
  const tooSoon = (since = turned.current) => performance.now() - since < DOUBLE_MS;

  const question = t("firstRun.watch.question");
  const wide = useMemo(() => lineWidth(question, ui), [question, ui]);

  const codes: string[] = languagesToLearn(ui);
  if (elsewhere) codes.unshift(elsewhere.code);
  const code: string = elsewhere?.picked ? elsewhere.code : picked;
  const inSentence = (c: string) => {
    const name = sublingLanguageName(c, ui);
    return ui === "vi" ? name.charAt(0).toLowerCase() + name.slice(1) : name;
  };
  const choose = (next: string) => {
    if (next === code || tooSoon(came)) return;
    const inRow = !!document.activeElement?.closest(".pw-row");
    row.current?.note();
    flushSync(() => onPick(next as FilmLanguage));
    if (inRow) row.current?.focus();
  };

  const onKeyDown = (e: KeyboardEvent) => {
    // Held down, perhaps since the page before: only a new press answers.
    if (e.key === "Enter" && e.repeat) {
      e.preventDefault();
      e.stopPropagation();
      return;
    }
    if (e.nativeEvent.isComposing || e.ctrlKey || e.metaKey || e.altKey) return;
    const active = document.activeElement;
    const inRow = !!active?.closest(".pw-row");
    const along = e.key === "ArrowRight" ? 1 : e.key === "ArrowLeft" ? -1 : 0;
    const step = isRtl(ui) ? -along : along;
    if (step && inRow) {
      choose(codes[(codes.indexOf(code) + step + codes.length) % codes.length]);
    } else if (step) {
      (step > 0 ? learn : just).current?.focus();
    } else if (e.key === "ArrowDown") {
      (active === back.current || inRow || !learning ? back : row).current?.focus();
    } else if (e.key === "ArrowUp" && (inRow || active === back.current)) {
      (inRow || !learning ? (learning ? learn : just) : row).current?.focus();
    } else if (e.key === "Enter" && inRow) {
      if (!tooSoon(came)) onNext(true);
    } else return;
    e.preventDefault();
    e.stopPropagation();
  };

  return (
    <div className="pw-low pw-ask" lang={ui} onKeyDown={onKeyDown}>
      <h1
        className="pw-line"
        lang={ui}
        style={{ fontSize: questionSize(size.w, size.h, wide, time) }}
      >
        {question}
      </h1>
      <div className="pw-choices">
        <button
          ref={just}
          type="button"
          className="pw-start"
          data-first-run-just=""
          data-first-run-start={learning ? undefined : ""}
          onClick={() => !tooSoon() && onNext(false)}
        >
          {t("firstRun.watch.just")}
        </button>
        <button
          ref={learn}
          type="button"
          className="pw-start"
          data-first-run-learning=""
          data-first-run-start={learning ? "" : undefined}
          onClick={() => {
            if (tooSoon()) return;
            if (learning) return onNext(true);
            turned.current = performance.now();
            onLearning();
          }}
        >
          {learning
            ? t("firstRun.watch.continueWith", { language: inSentence(code) })
            : t("firstRun.watch.learn")}
        </button>
      </div>
      {learning ? (
        <LanguageRow
          ref={row}
          label={t("firstRun.watch.languages")}
          names={codes.map((c) => ({
            code: c,
            name: c === elsewhere?.code ? sublingLanguageName(c, ui) : nameOf(c),
          }))}
          picked={code}
          align={night ? "center" : "start"}
          width={size.w}
          still={still}
          onPick={choose}
        />
      ) : (
        // The languages' room, so nothing moves when they come.
        <div className="pw-row" />
      )}
      <button
        ref={back}
        type="button"
        className="pw-all"
        data-first-run-back=""
        // Escape and the remote's Back press this one.
        data-tv-modal-close=""
        onClick={onBack}
      >
        {t("Back")}
      </button>
    </div>
  );
}
