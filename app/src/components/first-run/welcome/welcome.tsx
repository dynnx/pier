import "./welcome.css";
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
} from "react";
import { flushSync } from "react-dom";
import { HarborMark } from "@/components/icons/harbor-mark";
import {
  findLanguage,
  dayWordSize,
  languageOption,
  nightLayout,
  startLanguage,
  stepLanguage,
  WELCOME_LANGUAGES,
  type TimeOfDay,
} from "@/lib/first-run/welcome";
import { getUiLanguage, isRtl, setUiLanguage, useT, type UiLanguage } from "@/lib/i18n";
import { ensureUiLocale } from "@/lib/i18n/load-locale";
import { useOnboarding } from "@/lib/onboarding";
import { useSettings } from "@/lib/settings";
import { boatShift, DayScene } from "./day-scene";
import { runScene, type Scene, type SceneNow } from "./engine";
import { LanguageList } from "./language-list";
import { LanguageRow, type LanguageRowHandle } from "./language-row";
import { NightScene } from "./night-scene";
import { useStill, useWindowSize } from "./page-size";
import { Question, type Asking } from "./question";
import { loadWelcomeFont, wordShape } from "./word";

const TYPING_MS = 900;
const NAMES = WELCOME_LANGUAGES.map((code) => ({ code, name: languageOption(code).nativeLabel }));

type WelcomeProps = {
  /** Chosen once when setup opens, and kept when someone comes back here. */
  time: TimeOfDay;
  /** Someone comes back from a later step: everything is there at once. */
  quick: boolean;
  /** The next step opens over this page. */
  leaving: boolean;
  /** The question after the language, in place of the word and the languages. */
  asking: Asking | null;
  onStart: (code: UiLanguage) => void;
  onSkip: (code: UiLanguage) => void;
};

/**
 * The first page of setup: hello, in the computer's own language, and the others to choose from.
 * By day the pier from above, by night the word over the dark water. A choice counts at once, so
 * an app closed halfway starts here again in the same language.
 */
export function Welcome(props: WelcomeProps) {
  const { settings, update } = useSettings();
  const { languagePicked } = useOnboarding();
  // The page may still be there, on its way out, when it counts as seen.
  const [quick] = useState(props.quick);
  const [first] = useState(() =>
    startLanguage({
      saved: getUiLanguage(),
      picked: languagePicked,
      system: typeof navigator === "undefined" ? undefined : navigator.language,
    }),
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
    <div
      className="pw"
      data-time={props.time}
      data-leaving={props.leaving || undefined}
      // Its own arrow keys, also while Pier is steered with a remote or the keyboard.
      data-local-keyboard=""
      inert={props.leaving}
    >
      {ready && <Page {...props} quick={quick} first={first} save={(code) => save.current(code)} />}
    </div>
  );
}

function Page({
  time,
  quick,
  leaving,
  asking,
  first,
  save,
  onStart,
  onSkip,
}: WelcomeProps & { first: UiLanguage; save: (code: UiLanguage) => void }) {
  const t = useT();
  const { markLanguagePicked } = useOnboarding();
  const [box, size] = useWindowSize();
  const still = useStill();
  const [code, setCode] = useState(first);
  /** The word on the picture. It changes a moment later, once the old one has gone out. */
  const [shown, setShown] = useState(first);
  const [open, setOpen] = useState(false);
  const [begun, setBegun] = useState(quick);
  const [live, setLive] = useState(false);
  const [keys, setKeys] = useState(false);

  const mirrored = isRtl(code);
  const shape = useMemo(() => wordShape(shown), [shown]);
  const layout = useMemo(
    () => nightLayout(size.w, size.h, shape.wide, shape.tallScript),
    [size, shape],
  );

  const scene = useRef<Scene | null>(null);
  const canvas = useRef<HTMLCanvasElement | null>(null);
  const word = useRef<HTMLHeadingElement | null>(null);
  const rim = useRef<SVGRectElement | null>(null);
  const echo = useRef<HTMLDivElement | null>(null);
  const boat = useRef<HTMLImageElement | null>(null);
  const now = useRef<SceneNow>(null as unknown as SceneNow);
  const row = useRef<LanguageRowHandle | null>(null);
  const start = useRef<HTMLButtonElement | null>(null);
  const skip = useRef<HTMLButtonElement | null>(null);
  const all = useRef<HTMLButtonElement | null>(null);

  useLayoutEffect(() => {
    now.current = { w: size.w, h: size.h, shape, layout, mirrored };
    scene.current?.fit();
  }, [size, shape, layout, mirrored]);

  useEffect(() => {
    const el = canvas.current;
    if (!el) return;
    let lit = -1;
    const run = runScene({
      canvas: el,
      time,
      reduced: still,
      quick,
      now: () => now.current,
      paint(to, at) {
        if (boat.current && !still) boat.current.style.transform = boatShift(at, now.current.h);
        if (to === lit) return;
        lit = to;
        const opacity = to.toFixed(3);
        if (word.current) word.current.style.opacity = opacity;
        if (rim.current) rim.current.style.opacity = opacity;
        if (echo.current) echo.current.style.opacity = opacity;
      },
      show(to) {
        flushSync(() => setShown(to));
        run.fit();
      },
      begin: () => setBegun(true),
      water: setLive,
    });
    scene.current = run;
    if (import.meta.env?.DEV) (window as unknown as { __pierWelcome?: Scene }).__pierWelcome = run;
    return () => {
      scene.current = null;
      run.stop();
      setLive(false);
    };
  }, [time, still, quick]);

  // The light on the water goes out with the word, and comes on again for someone who turns back.
  const [left, setLeft] = useState(false);
  const dark = leaving || !!asking;
  const firstButton = () =>
    box.current?.querySelector<HTMLElement>(
      asking ? ".pw-ask [data-first-run-start]" : "[data-first-run-start]",
    );
  const came = useRef(false);
  useEffect(() => {
    // Straight into the question, the word was never there.
    scene.current?.light(dark ? 0 : 1, came.current || !dark ? 0.35 : 0.01);
    came.current = true;
  }, [dark, time, still, quick]);
  useEffect(() => {
    if (dark) setLeft(true);
    // Also for someone who turns back while the next step is still opening.
    if (!leaving) firstButton()?.focus({ preventScroll: true });
  }, [dark, leaving]);

  // What was asked for last. The page follows as soon as that language's texts are there.
  const want = useRef(first);
  const coming = useRef<Promise<void>>(Promise.resolve());
  const choose = (to: UiLanguage) => {
    markLanguagePicked();
    if (to === want.current) return;
    want.current = to;
    coming.current = ensureUiLocale(to).then(() => {
      if (want.current !== to) return;
      const inRow = !!document.activeElement?.closest(".pw-row");
      row.current?.note();
      flushSync(() => {
        save(to);
        setCode(to);
      });
      if (inRow) row.current?.focus();
      scene.current?.say(to);
    });
  };
  const go = (then: (code: UiLanguage) => void) => {
    markLanguagePicked();
    void coming.current.then(() => then(want.current));
  };

  const started = useRef(false);
  const begin = () => {
    started.current = true;
    go(onStart);
  };

  const openList = () => {
    setOpen(true);
    scene.current?.light(0, 0.25);
  };
  const closeList = (to?: UiLanguage) => {
    flushSync(() => setOpen(false));
    if (to) pick(to);
    scene.current?.light(1, 0.35);
    (to ? start : all).current?.focus({ preventScroll: true });
  };

  const buffer = useRef({ text: "", at: 0 });
  /** What was typed: with the letters just before it, and on its own. */
  const typed = useCallback((key: string) => {
    const b = buffer.current;
    const time = performance.now();
    const text = time - b.at < TYPING_MS ? b.text + key : key;
    buffer.current = { text: findLanguage(text) ? text : key, at: time };
    return [text, key];
  }, []);

  /**
   * The arrow that goes on along the line: the one that points along it when someone starts. It
   * stays that one while the page turns round for Arabic, or two languages would lead to each other.
   */
  const onward = useRef(isRtl(first) ? "ArrowLeft" : "ArrowRight");
  const pick = (to: UiLanguage) => {
    onward.current = isRtl(to) ? "ArrowLeft" : "ArrowRight";
    choose(to);
  };

  const onKeyDown = (e: KeyboardEvent) => {
    setKeys(true);
    if (open || e.nativeEvent.isComposing || e.ctrlKey || e.metaKey || e.altKey) return;
    const active = document.activeElement;
    if (asking) {
      // From "Skip setup"; the question has keys of its own.
      if (e.key !== "ArrowDown" && e.key !== "ArrowLeft") return;
      firstButton()?.focus();
      e.preventDefault();
      e.stopPropagation();
      return;
    }
    const inRow = !!active?.closest(".pw-row");
    if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
      choose(stepLanguage(want.current, e.key === onward.current ? 1 : -1));
    } else if (e.key === "ArrowUp" || e.key === "ArrowDown") {
      const stops = [skip.current, start.current, row.current, all.current];
      const at = inRow ? 2 : Math.max(0, stops.indexOf(active as HTMLButtonElement));
      stops[Math.min(3, Math.max(0, at + (e.key === "ArrowDown" ? 1 : -1)))]?.focus();
    } else if (e.key === "Enter" && inRow) {
      begin();
    } else if (e.key.length === 1 && e.key !== " ") {
      const hit = typed(e.key).map(findLanguage).find(Boolean);
      if (!hit) return;
      pick(hit);
    } else return;
    e.preventDefault();
    e.stopPropagation();
  };

  const greeting = languageOption(shown).greeting;
  const night = time === "night";
  return (
    <div
      ref={box}
      className="pw-page"
      data-begun={begun || undefined}
      data-quick={quick || left || undefined}
      data-live={live || undefined}
      data-open={open || undefined}
      data-keys={keys || undefined}
      onKeyDown={onKeyDown}
      onPointerDown={() => setKeys(false)}
    >
      {night ? (
        <NightScene
          key={String(still)}
          width={size.w}
          height={size.h}
          layout={layout}
          shape={shape}
          greeting={greeting}
          mirrored={mirrored}
          canvas={canvas}
          rim={rim}
          echo={echo}
        />
      ) : (
        <DayScene
          key={String(still)}
          height={size.h}
          mirrored={mirrored}
          canvas={canvas}
          boat={boat}
        />
      )}
      <div data-tauri-drag-region className="pw-drag" />
      <div className="pw-brand">
        <HarborMark />
        Pier
      </div>
      <button ref={skip} type="button" lang={code} className="pw-skip" onClick={() => go(onSkip)}>
        {t("Skip setup")}
      </button>
      {night && (
        <h1
          ref={word}
          lang={shown}
          aria-hidden={!!asking || undefined}
          className="pw-word"
          style={{
            opacity: 0,
            fontSize: layout.font,
            left: size.w / 2 - (shape.start + shape.wide / 2) * layout.font,
            top: layout.baseline - (shape.drop + 0.5) * layout.font,
          }}
        >
          {greeting}
        </h1>
      )}
      <div className="pw-low" inert={!!asking} data-out={!!asking || undefined}>
        {!night && (
          <h1
            ref={word}
            lang={shown}
            className="pw-word"
            // The old word does not jump to the other side on its way out.
            style={{
              visibility: isRtl(shown) === mirrored ? undefined : "hidden",
              fontSize: `min(196px, 13vw, 30vh, ${dayWordSize(size.w, size.h, shape.wide)}px)`,
            }}
          >
            {greeting}
          </h1>
        )}
        <button
          ref={start}
          type="button"
          lang={code}
          data-first-run-start=""
          className="pw-start"
          onClick={begin}
        >
          {t("firstRun.greeting.continue")}
        </button>
        <LanguageRow
          ref={row}
          label={t("firstRun.greeting.group")}
          names={NAMES}
          native
          picked={code}
          align={night ? "center" : "start"}
          width={size.w}
          still={still}
          onPick={pick}
        />
        <button ref={all} type="button" lang={code} className="pw-all" onClick={openList}>
          {t("All languages")}
        </button>
      </div>
      {asking && (
        <Question
          ui={code}
          time={time}
          size={size}
          still={still}
          fresh={started.current}
          {...asking}
        />
      )}
      {open && (
        <LanguageList
          picked={code}
          typed={typed}
          onPick={(to) => closeList(to)}
          onClose={() => closeList()}
        />
      )}
    </div>
  );
}
