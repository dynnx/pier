import "./bp-first-pages.css";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useWindowSize, useStill } from "@/components/first-run/welcome/page-size";
import { loadWelcomeFont, lineWidth, wordShape } from "@/components/first-run/welcome/word";
import { useLanguageName } from "@/components/first-run/still";
import { HarborMark } from "@/components/icons/harbor-mark";
import {
  dayWordSize,
  languageOption,
  nightLayout,
  startLanguage,
  stepLanguage,
  timeOfDay,
  WELCOME_LANGUAGES,
} from "@/lib/first-run/welcome";
import { getUiLanguage, isRtl, setUiLanguage, type UiLanguage } from "@/lib/i18n";
import { ensureUiLocale } from "@/lib/i18n/load-locale";
import { useOnboarding } from "@/lib/onboarding";
import { useSettings } from "@/lib/settings";
import { SFX } from "@/lib/sfx";
import { sublingLanguageName } from "@/lib/subling/tv/config";
import type { BpDir } from "../../bp-focus-core";
import { useBpT } from "../../bp-i18n";
import { setBpOnboardKeyHandler } from "../bp-onboard-key";
import { parkBpOnboardRing } from "../bp-onboard-ring";
import { BpDayScene, BpNightScene } from "./bp-first-scene";
import { BpLanguageList } from "./bp-language-list";
import { BpNameRow } from "./bp-name-row";
import type { BpWatchChoice } from "./use-bp-watch-choice";

const NAMES = WELCOME_LANGUAGES.map((code) => ({ code, name: languageOption(code).nativeLabel }));
/** The whole app changes language, which a stick does not do for every name someone passes. */
const SETTLE_MS = 200;

type Props = {
  page: "language" | "watch";
  watch: BpWatchChoice;
  /** The question whether to leave lies over the page and has the keys. */
  covered: boolean;
  onLeave: () => void;
  onNext: () => void;
  onBack: () => void;
};

/**
 * The first two pages of setup on a TV: hello and the language, then "How do you want to watch?"
 * on the same picture. They look like the computer app's (components/first-run/welcome), with the
 * water standing still and everything within reach of a remote.
 */
export function BpFirstPages(props: Props) {
  const { settings, update } = useSettings();
  const { languagePicked } = useOnboarding();
  const [time] = useState(() => timeOfDay(new Date()));
  const [first] = useState(() =>
    startLanguage({ saved: getUiLanguage(), picked: languagePicked, system: navigator.language }),
  );
  const [ready, setReady] = useState(false);
  const save = useRef<(code: UiLanguage) => void>(() => {});
  save.current = (code) => {
    setUiLanguage(code);
    if (settings.uiLanguage !== code) update({ uiLanguage: code });
  };
  useEffect(() => {
    let off = false;
    void Promise.all([ensureUiLocale(first), loadWelcomeFont()]).then(() => {
      if (off) return;
      save.current(first);
      setReady(true);
    });
    return () => {
      off = true;
    };
  }, [first]);

  return (
    <div className="bpf" data-time={time} data-bp-first-page={props.page}>
      {ready && (
        <Pages {...props} night={time === "night"} first={first} save={(to) => save.current(to)} />
      )}
    </div>
  );
}

function Pages({
  page,
  watch,
  covered,
  onLeave,
  onNext,
  onBack,
  night,
  first,
  save,
}: Props & { night: boolean; first: UiLanguage; save: (code: UiLanguage) => void }) {
  const t = useBpT();
  const nameOf = useLanguageName();
  const { markLanguagePicked } = useOnboarding();
  const [box, { w, h }] = useWindowSize();
  const still = useStill();
  /** The name that is lit, and the language the page is in, which follows a moment later. */
  const [lit, setLit] = useState(first);
  const [code, setCode] = useState(first);
  const [open, setOpen] = useState(false);
  const asking = page === "watch";
  const align = night ? "center" : "start";

  const skip = useRef<HTMLButtonElement | null>(null);
  const start = useRef<HTMLButtonElement | null>(null);
  const learn = useRef<HTMLButtonElement | null>(null);
  const row = useRef<HTMLButtonElement | null>(null);
  const low = useRef<HTMLButtonElement | null>(null);
  const word = useRef<HTMLHeadingElement | null>(null);

  const want = useRef(first);
  const timer = useRef(0);
  const settle = async () => {
    window.clearTimeout(timer.current);
    const to = want.current;
    if (to === getUiLanguage()) return setCode(to);
    await ensureUiLocale(to);
    if (want.current !== to) return;
    save(to);
    setCode(to);
  };
  const latest = useRef(settle);
  latest.current = settle;
  // Leaving within that moment still keeps the language.
  useEffect(
    () => () => {
      window.clearTimeout(timer.current);
      if (want.current !== getUiLanguage()) void latest.current();
    },
    [],
  );
  const choose = (to: UiLanguage) => {
    markLanguagePicked();
    want.current = to;
    setLit(to);
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => void latest.current(), SETTLE_MS);
  };
  /**
   * The arrow that goes on along the line stays that one while the page turns round for Arabic, or
   * two languages would lead to each other.
   */
  const onward = useRef<BpDir>(isRtl(first) ? "left" : "right");
  const pick = (to: UiLanguage) => {
    onward.current = isRtl(to) ? "left" : "right";
    choose(to);
  };

  const going = useRef(false);
  const goOn = async () => {
    if (going.current) return;
    going.current = true;
    SFX.click();
    markLanguagePicked();
    await settle();
    going.current = false;
    watch.speak(want.current);
    onNext();
  };
  const answer = (learns: boolean) => {
    SFX.click();
    if (learns && !watch.learning) return watch.setLearning(true);
    watch.save(learns);
    onNext();
  };

  const ringTo = (el: HTMLElement | null, dir?: BpDir) => {
    if (el && box.current) parkBpOnboardRing(box.current, el, { silent: !dir, dir });
  };
  const listWas = useRef(false);
  useLayoutEffect(() => {
    if (open) {
      listWas.current = true;
      return;
    }
    ringTo(listWas.current ? low.current : asking && watch.learning ? learn.current : start.current);
    listWas.current = false;
    // Only a page that opens, or a list that closes, places the ring itself.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [asking, open]);

  const onKey = (dir: BpDir): boolean => {
    const on = document.activeElement;
    const across = dir === "left" || dir === "right";
    if (asking) {
      const step = dir === (isRtl(code) ? "left" : "right") ? 1 : -1;
      const inRow = on === row.current && !!row.current;
      if (across && inRow) {
        const { codes } = watch;
        SFX.navigate(dir, "movie");
        watch.pick(codes[(codes.indexOf(watch.code) + step + codes.length) % codes.length]);
      } else if (across && (on === start.current || on === learn.current)) {
        ringTo(step > 0 ? learn.current : start.current, dir);
      } else if (!across) {
        const middle = watch.learning ? learn.current : start.current;
        const stops = [skip.current, middle, watch.learning ? row.current : null, low.current].filter(
          (el): el is HTMLButtonElement => !!el,
        );
        const at = on === start.current || on === learn.current ? 1 : stops.indexOf(on as never);
        ringTo(stops[Math.max(0, Math.min(stops.length - 1, at + (dir === "down" ? 1 : -1)))], dir);
      }
      return true;
    }
    if (across) {
      SFX.navigate(dir, "movie");
      choose(stepLanguage(want.current, dir === onward.current ? 1 : -1));
      return true;
    }
    const stops = [skip.current, start.current, row.current, low.current];
    const at = Math.max(0, stops.indexOf(on as HTMLButtonElement));
    ringTo(stops[Math.max(0, Math.min(3, at + (dir === "down" ? 1 : -1)))], dir);
    return true;
  };
  const key = useRef(onKey);
  key.current = onKey;
  // The big list and the question over the page have the keys while they are there.
  useEffect(() => {
    if (open || covered) return;
    setBpOnboardKeyHandler((dir) => key.current(dir));
    return () => setBpOnboardKeyHandler(null);
  }, [open, covered]);

  const mirrored = isRtl(code);
  const shape = useMemo(() => wordShape(code), [code]);
  const layout = useMemo(() => nightLayout(w, h, shape.wide, shape.tallScript), [w, h, shape]);
  const question = t("firstRun.watch.question");
  const lineSize = useMemo(() => {
    const wide = lineWidth(question, code);
    const fits = night ? (w * 0.8) / wide : Math.min((w * 0.8) / wide, dayWordSize(w, h, wide));
    return Math.max(20, Math.min(h * 0.09, fits));
  }, [question, code, night, w, h]);
  const { greeting } = languageOption(code);

  const inSentence = (c: string) => {
    const name = sublingLanguageName(c, code);
    return code === "vi" ? name.charAt(0).toLowerCase() + name.slice(1) : name;
  };

  return (
    <div ref={box} className="bpf-page">
      {night ? (
        <BpNightScene
          w={w}
          h={h}
          mirrored={mirrored}
          layout={layout}
          word={word}
          lit={asking || open ? null : code}
        />
      ) : (
        <BpDayScene w={w} h={h} mirrored={mirrored} />
      )}
      <div className="bpf-brand">
        <HarborMark />
        Pier
      </div>
      {!open && (
        <button
          ref={skip}
          type="button"
          lang={code}
          data-bp-focusable
          className="bpf-skip"
          onClick={onLeave}
        >
          {t("Skip setup")}
        </button>
      )}
      {night && !asking && !open && (
        <h1
          key={code}
          ref={word}
          lang={code}
          className="bpf-word"
          style={{
            fontSize: layout.font,
            left: w / 2 - (shape.start + shape.wide / 2) * layout.font,
            top: layout.baseline - (shape.drop + 0.5) * layout.font,
          }}
        >
          {greeting}
        </h1>
      )}
      {!open && !asking && (
        <div className="bpf-low" key="language">
          {!night && (
            <h1
              key={code}
              lang={code}
              className="bpf-word"
              style={{ fontSize: `min(13vw, 30vh, ${dayWordSize(w, h, shape.wide)}px)` }}
            >
              {greeting}
            </h1>
          )}
          <button
            ref={start}
            type="button"
            lang={code}
            data-bp-focusable
            className="bpf-start"
            onClick={() => void goOn()}
          >
            {t("firstRun.greeting.continue")}
          </button>
          <BpNameRow
            label={t("firstRun.greeting.group")}
            names={NAMES}
            own
            picked={lit}
            align={align}
            still={still}
            button={row}
            onPick={(to) => pick(to as UiLanguage)}
            onNext={() => void goOn()}
          />
          <button
            ref={low}
            type="button"
            lang={code}
            data-bp-focusable
            className="bpf-all"
            onClick={() => {
              SFX.click();
              void settle();
              setOpen(true);
            }}
          >
            {t("All languages")}
          </button>
        </div>
      )}
      {asking && (
        <div className="bpf-low" key="watch" lang={code}>
          <h1 className="bpf-question" lang={code} style={{ fontSize: lineSize }}>
            {question}
          </h1>
          <div className="bpf-choices">
            <button
              ref={start}
              type="button"
              data-bp-focusable
              className="bpf-start"
              data-dim={watch.learning ? "" : undefined}
              onClick={() => answer(false)}
            >
              {t("firstRun.watch.just")}
            </button>
            <button
              ref={learn}
              type="button"
              data-bp-focusable
              className="bpf-start"
              data-dim={watch.learning ? undefined : ""}
              onClick={() => answer(true)}
            >
              {watch.learning
                ? t("firstRun.watch.continueWith", { language: inSentence(watch.code) })
                : t("firstRun.watch.learn")}
            </button>
          </div>
          {watch.learning ? (
            <BpNameRow
              label={t("firstRun.watch.languages")}
              names={watch.codes.map((c) => ({
                code: c,
                name: c === watch.elsewhere ? sublingLanguageName(c, code) : nameOf(c),
              }))}
              picked={watch.code}
              align={align}
              still={still}
              button={row}
              onPick={watch.pick}
              onNext={() => answer(true)}
            />
          ) : (
            // The languages' room, so nothing moves when they come.
            <div className="bpf-row" />
          )}
          <button ref={low} type="button" data-bp-focusable className="bpf-all" onClick={onBack}>
            {t("Back")}
          </button>
        </div>
      )}
      {open && (
        <BpLanguageList
          label={t("All languages")}
          ui={code}
          picked={lit}
          onPick={(to) => {
            SFX.click();
            pick(to);
            listWas.current = false;
            setOpen(false);
          }}
          onClose={() => setOpen(false)}
        />
      )}
    </div>
  );
}
