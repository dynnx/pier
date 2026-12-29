import "./setup.css";
import "@/views/home/mixed/mixed.css";
import "@/views/home/studio/studio-home.css";
import { Check } from "lucide-react";
import {
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent as Keys,
  type MouseEvent,
  type ReactNode,
} from "react";
import { useAvailableNavItems, type NavItemId } from "@/chrome/nav-items";
import { railIcon } from "@/chrome/studio/rail-icons";
import { useCaptionRoom } from "@/chrome/windows-caption";
import { DiscordIcon } from "@/components/discord-icon";
import { TASTE_MAX } from "@/components/onboarding/taste-step";
import { topMovies } from "@/lib/cinemeta";
import { useCloudState } from "@/lib/cloud/use-github-account";
import type { FilmLanguage } from "@/lib/first-run/films";
import { INTERESTS, interestsOf, navWithInterests } from "@/lib/first-run/interests";
import { savedLearning } from "@/lib/first-run/learning";
import { LAST_STEP, type SetupExtras } from "@/lib/first-run/progress";
import {
  addTitles,
  KNOWN_TITLES,
  popularTitles,
  type TasteTitle,
} from "@/lib/first-run/taste-titles";
import { voteTaste } from "@/lib/first-run/taste-votes";
import {
  sourceFields,
  sourcesAsked,
  sourcesChosen,
  sourcesNow,
  sourcesPatch,
  type Source,
  type SourceAnswer,
} from "@/lib/first-run/sources";
import { guessLearning, languagesToLearn, learnedElsewhere } from "@/lib/first-run/watch";
import { languageOption, WELCOME_LANGUAGES } from "@/lib/first-run/welcome";
import { useT } from "@/lib/i18n";
import { useOnboarding } from "@/lib/onboarding";
import { pageCovered, usePageCovered } from "@/lib/page-cover";
import { useProfiles } from "@/lib/profiles";
import { tmdbTrending } from "@/lib/providers/tmdb";
import { useSettings } from "@/lib/settings";
import { pierWithoutSubling } from "@/lib/settings/subling-wait";
import { chooseSublingLanguages } from "@/lib/subling/host";
import { useTransparency } from "@/lib/transparency";
import { isTauri } from "@/views/settings/player-panel/internals";
import { cover } from "./art";
import { useFirstLanguage } from "./first-language";
import { Pick, Shelf, Switch } from "./pick";
import { useLanguageName } from "./still";
import { SourcesBody } from "./sources";
import { useAdded, useConnectedNames, useThings } from "./things";
import { AppWindow, Layers, OnlyAPicture, Pic, pictureOf, still, type Menu, type Shown } from "./window";
import { menuOf, topLook, YoursPage } from "./yours";

const STEPS = ["welcome", "into", "watch", "sources", "taste", "yours", "things"] as const;
const [WELCOME, INTO, WATCH, SOURCES, TASTE] = [0, 1, 2, 3, 4];

/** The names in "What are you into?", short as in the menu. */
const NAME: Partial<Record<NavItemId, string>> = {
  anime: "Anime",
  movies: "Movies",
  shows: "TV",
  manga: "Manga",
  ebook: "Books",
  live: "Live TV",
  sports: "Sports",
  games: "Games",
  music: "Music",
};

/** The three sizes of "Subtitle size", for Pier's subtitles and for Subling's. */
const SIZES = [
  { a: 13, font: 25, subling: "small" },
  { a: 16, font: 32, subling: "medium" },
  { a: 20, font: 42, subling: "large" },
] as const;
const sizeOf = (font: number) =>
  SIZES.reduce((best, s, n) => (Math.abs(s.font - font) < Math.abs(SIZES[best].font - font) ? n : best), 0);

/** The window grows, then melts into the app behind it (setup.css). */
const GROW_MS = 560;

function useSize() {
  const [size, setSize] = useState(() => [window.innerWidth, window.innerHeight] as const);
  useEffect(() => {
    const look = () => setSize([window.innerWidth, window.innerHeight]);
    window.addEventListener("resize", look);
    return () => window.removeEventListener("resize", look);
  }, []);
  return size;
}

function useOffered(): NavItemId[] {
  const items = useAvailableNavItems();
  return useMemo(() => INTERESTS.filter((id) => items.some((item) => item.id === id)), [items]);
}

/**
 * Pier's first run: Pier itself in a window that stays and changes with every answer, and a slim
 * bar under it with seven questions. Each answer is one of Pier's own settings, saved as it is
 * given, and where somebody is as well, so Pier closed halfway goes on there. At the end the
 * window grows into the app; skipping does the same.
 */
export function FirstRun({ onDone }: { onDone: () => void }) {
  const t = useT();
  const { code: ui, ready, pick: speak, keep: keepLanguage } = useFirstLanguage();
  const { settings, update } = useSettings();
  const { setup, saveSetup, again } = useOnboarding();
  const { activeProfile } = useProfiles();
  // Where somebody else on this device stopped is nothing to go on with, nor are their picks.
  const [who] = useState(activeProfile?.id);
  const [was] = useState(() => (setup?.profile && who && setup.profile !== who ? null : setup));
  const [at, setAt] = useState(was?.at ?? 0);
  const [seen, setSeen] = useState(was?.seen ?? 0);

  // ── What are you into? ──
  const offered = useOffered();
  const nav = settings.navCustomization;
  const [into, setInto] = useState<NavItemId[]>(
    () => was?.into ?? interestsOf(nav, offered, again || !!was),
  );
  const [last, setLast] = useState<NavItemId>();
  /** What was changed on these questions and is not saved yet. */
  const [tried, setTried] = useState({
    into: !!was?.tried?.into,
    // The version before kept no such note.
    watch:
      was?.tried?.watch ??
      (was?.at === WATCH && !was.answered && was.learning && !settings.sublingTv.on),
    from: !!was?.tried?.from,
  });
  const answer = (what: "into" | "watch" | "from", on = true) =>
    setTried((x) => ({ ...x, [what]: on }));
  // A menu that signing in brings along is the answer.
  const hidden = nav.hidden.join();
  const knownNav = useRef(hidden);
  useEffect(() => {
    if (knownNav.current === hidden) return;
    knownNav.current = hidden;
    answer("into", false);
    setInto(offered.filter((id) => !hidden.split(",").includes(id)));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hidden]);
  const saveInto = (ids: NavItemId[]) => {
    const next = navWithInterests(nav, offered, ids);
    knownNav.current = next.hidden.join();
    update({ navCustomization: next });
    answer("into", false);
  };
  const toggleInto = (id: NavItemId) => {
    const on = !into.includes(id);
    answer("into");
    setLast(on ? id : undefined);
    setInto(on ? [...into, id] : into.filter((x) => x !== id));
  };
  /** Something was just put into this page, so it belongs in the menu. */
  const wanted = (id: NavItemId) => {
    if (!nav.hidden.includes(id)) return;
    const next = { ...nav, hidden: nav.hidden.filter((x) => x !== id) };
    knownNav.current = next.hidden.join();
    setInto((ids) => (ids.includes(id) ? ids : [...ids, id]));
    update({ navCustomization: next });
  };

  // ── How do you watch? ──
  // An install that already learns a language with Subling starts from that.
  const [before, setBefore] = useState(was?.before ?? settings.sublingTv);
  const [startedWithout, setStartedWithout] = useState(() => was?.without ?? pierWithoutSubling(settings));
  const [film, setFilm] = useState<FilmLanguage>(() => was?.film ?? guessLearning(ui, before));
  const [picked, setPicked] = useState(!!was?.picked);
  const [learning, setLearning] = useState(() => was?.learning ?? settings.sublingTv.on);
  /** Whether the question was answered; "I already use Pier" leads past it. */
  const [answered, setAnswered] = useState(!!was?.answered);
  // Signing in may bring other settings along at any time. What came is then the answer, and what
  // counts as learned before; otherwise going back and on would undo it on every device.
  const { on: learns, learning: learned } = settings.sublingTv;
  const known = useRef(`${learns} ${learned}`);
  useEffect(() => {
    const now = `${learns} ${learned}`;
    if (known.current === now) return;
    known.current = now;
    answer("watch", false);
    setLearning(learns);
    if (!learns) return;
    setBefore(settings.sublingTv);
    setStartedWithout(pierWithoutSubling(settings));
    setFilm(guessLearning(ui, settings.sublingTv));
    setPicked(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [learns, learned]);

  // ── Where should Pier play from? ──
  // Nothing is chosen until somebody chooses, so going on without an answer changes nothing.
  const [from, setFrom] = useState<SourceAnswer>(
    () => was?.from ?? (again || sourcesChosen(settings) ? sourcesNow(settings) : { kinds: [] }),
  );
  const fromNow = JSON.stringify(sourceFields(settings));
  const [fromBefore, setFromBefore] = useState(() => was?.fromBefore ?? sourceFields(settings));
  const knownFrom = useRef(fromNow);
  // Here too, what signing in brings along is the answer.
  useEffect(() => {
    if (knownFrom.current === fromNow) return;
    knownFrom.current = fromNow;
    answer("from", false);
    setFrom(sourcesNow(settings));
    setFromBefore(sourceFields(settings));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fromNow]);
  const chooseFrom = (next: SourceAnswer) => {
    setFrom(next);
    answer("from");
  };
  const toggleSource = (id: Source) =>
    chooseFrom({
      ...from,
      kinds: sourcesAsked().filter((x) =>
        x === id ? !from.kinds.includes(id) : from.kinds.includes(x),
      ),
    });
  const saveFrom = () => {
    // With every choice taken back, it is as if nothing had been asked.
    const patch = from.kinds.length ? sourcesPatch(settings, from) : fromBefore;
    knownFrom.current = JSON.stringify(sourceFields({ ...settings, ...patch }));
    update(patch);
    answer("from", false);
  };

  // ── Pick a few you like, Make it yours, Bring your things ──
  const [picks, setPicks] = useState<TasteTitle[]>((was?.picks ?? []) as TasteTitle[]);
  const voted = useRef(was?.voted ?? []);
  const [titles, setTitles] = useState(() => addTitles(KNOWN_TITLES, picks));
  const [top, setTop] = useState<TasteTitle[]>([]);
  const [preview, setPreview] = useState<Menu | "">("");
  const [extras, setExtras] = useState<SetupExtras>(was?.extras ?? {});
  const { kid } = useAdded(extras);
  const things = useThings({ extras, setExtras, onWanted: wanted });
  const sources = useConnectedNames();
  const signed = !!useCloudState().user;

  const [closing, setClosing] = useState(false);
  const langName = useLanguageName();
  const captionRoom = useCaptionRoom();
  const glow = useTransparency().on;
  const root = useRef<HTMLDivElement | null>(null);
  /** When the last step was taken. */
  const stepped = useRef(-Infinity);
  /** When Enter or Space last came, until it is let go. */
  const pressed = useRef(-Infinity);
  useEffect(() => {
    const free = () => void (pressed.current = -Infinity);
    window.addEventListener("keyup", free, true);
    window.addEventListener("blur", free);
    return () => {
      window.removeEventListener("keyup", free, true);
      window.removeEventListener("blur", free);
    };
  }, []);

  // The app focuses its own chrome while it starts; focus that lands outside setup comes back in.
  useEffect(() => {
    const keep = (e: FocusEvent) => {
      const el = root.current;
      const target = e.target as Node | null;
      if (!el || !target || el.contains(target) || pageCovered()) return;
      // Pop-ups this setup opens (sign-in, connect) sit outside it and keep their focus.
      if ((target as Element).closest?.("[role='dialog'], [role='alertdialog']")) return;
      firstControl(el)?.focus({ preventScroll: true });
    };
    // Focus can also fall to the page itself; the first key then lands inside setup.
    const lost = (e: KeyboardEvent) => {
      const el = root.current;
      const active = document.activeElement;
      if (!el || pageCovered() || (active && active !== document.body && active !== document.documentElement))
        return;
      e.preventDefault();
      e.stopPropagation();
      firstControl(el)?.focus({ preventScroll: true });
    };
    // Starting up can take focus a moment after the first frame, so look again shortly after.
    const timers = [250, 900].map((ms) =>
      window.setTimeout(() => {
        const el = root.current;
        const active = document.activeElement;
        if (el && !pageCovered() && (!active || active === document.body))
          firstControl(el)?.focus({ preventScroll: true });
      }, ms),
    );
    document.addEventListener("focusin", keep);
    document.addEventListener("keydown", lost, true);
    return () => {
      document.removeEventListener("focusin", keep);
      document.removeEventListener("keydown", lost, true);
      timers.forEach((id) => window.clearTimeout(id));
    };
  }, []);

  useEffect(() => {
    let off = false;
    const { tmdbKey } = settings;
    void popularTitles(tmdbKey).then(
      (list) => !off && setTitles((known) => addTitles(known, list)),
      () => {},
    );
    void (tmdbKey ? tmdbTrending(tmdbKey, "movie", "week") : topMovies()).then(
      (list) =>
        !off &&
        setTop(list.filter((m) => m.poster).slice(0, 9).map((m) => ({ ...m, kind: "movie" }))),
      () => {},
    );
    return () => {
      off = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [settings.tmdbKey]);

  useEffect(() => {
    if (seen > 0)
      saveSetup({
        flow: 3,
        at,
        seen,
        film,
        picked,
        learning,
        answered,
        into,
        from,
        fromBefore,
        tried,
        before,
        without: startedWithout,
        picks,
        voted: voted.current,
        extras,
        profile: who,
      });
  }, [
    at,
    seen,
    film,
    picked,
    learning,
    answered,
    into,
    from,
    fromBefore,
    tried,
    before,
    startedWithout,
    picks,
    extras,
    who,
    saveSetup,
  ]);

  useEffect(() => {
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = "";
    };
  }, []);

  // A new question starts at its first choice, so a keyboard or a remote never gets lost.
  useEffect(() => {
    if (!ready) return;
    const id = window.setTimeout(() => {
      if (root.current && !pageCovered()) firstControl(root.current)?.focus({ preventScroll: true });
    }, 30);
    return () => window.clearTimeout(id);
  }, [at, ready]);

  // Behind the app lock or the profile picker nothing here can be used. Afterwards it goes on.
  const covered = usePageCovered();
  const wasCovered = useRef(covered);
  useEffect(() => {
    const before = wasCovered.current;
    wasCovered.current = covered;
    if (covered || !before) return;
    const id = window.setTimeout(() => {
      const el = root.current;
      const on = document.activeElement;
      if (el && !el.contains(on) && !on?.closest("[role='dialog'], [role='alertdialog']"))
        firstControl(el)?.focus({ preventScroll: true });
    });
    return () => window.clearTimeout(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [covered]);

  const saveLearning = (learning: boolean) => {
    const choice = { native: ui, film, learning, picked };
    const { patch, pair } = savedLearning(settings, before, choice, startedWithout);
    const saved = patch.sublingTv ?? settings.sublingTv;
    known.current = `${saved.on} ${saved.learning}`;
    update(patch);
    if (pair) void chooseSublingLanguages(pair);
    answer("watch", false);
    setAnswered(true);
  };
  const learn = (on: boolean) => {
    setLearning(on);
    answer("watch");
  };

  const go = (n: number) => {
    if (closing) return;
    if (at === WELCOME) {
      keepLanguage();
      if (!picked || film === ui) setFilm(guessLearning(ui, before));
    }
    // Going on from a question answers it, and so does a change there, whichever way they leave.
    if (n > INTO && (at === INTO || tried.into)) saveInto(into);
    if (n > WATCH && (at === WATCH || tried.watch)) saveLearning(learning);
    if (n > SOURCES && tried.from) saveFrom();
    if (at === TASTE) voted.current = voteTaste(picks, voted.current);
    stepped.current = performance.now();
    setPreview("");
    setAt(n);
    setSeen((s) => Math.max(s, n));
  };
  /** Past the questions: what was only tried out there does not count, and Pier stays as it is. */
  const alreadyKnown = () => {
    if (closing) return;
    keepLanguage();
    setTried({ into: false, watch: false, from: false });
    setFrom(sourcesNow(settings));
    setInto(offered.filter((id) => !nav.hidden.includes(id)));
    setLearning(learns);
    stepped.current = performance.now();
    setAt(LAST_STEP);
    setSeen(LAST_STEP);
  };

  const pickLanguage = (code: string) => {
    // Back to the language they came with: nothing about it changes.
    if (code === elsewhere) return setPicked(false);
    setFilm(code as FilmLanguage);
    setPicked(true);
  };

  const finish = () => {
    if (closing) return;
    if (at === WELCOME) keepLanguage();
    // What was chosen before skipping was an answer.
    if (tried.into) saveInto(into);
    if (tried.watch) saveLearning(learning);
    if (tried.from) saveFrom();
    if (at === TASTE) voteTaste(picks, voted.current);
    setPreview("");
    setClosing(true);
    window.setTimeout(onDone, GROW_MS);
  };
  const next = () => (at === LAST_STEP ? finish() : go(at + 1));

  const elsewhere = learnedElsewhere(ui, before);
  // A key that is held down, perhaps since the step before, does not press again. Not every remote
  // says that it is a repeat, so a press lasts until the key is let go.
  const freshOnly = (e: Keys) => {
    if (e.key !== "Enter" && e.key !== " ") return;
    if (e.key === " " && (e.target as Element).matches("input, textarea")) return;
    const now = performance.now();
    const held = e.repeat || now - pressed.current < 700;
    pressed.current = now;
    if (!held || !root.current?.contains(e.target as Node)) return;
    e.preventDefault();
    e.stopPropagation();
  };

  // The second click of a double click can land on what the first one brought: the next step, or
  // another button in the place of the one that was pressed.
  const clicked = useRef<Element | null>(null);
  const firstClick = (e: MouseEvent) => {
    const on = (e.target as Element).closest("button");
    const same = on === clicked.current;
    if (e.detail < 2) clicked.current = on;
    if (e.detail < 2 || (same && performance.now() - stepped.current > 600)) return;
    e.preventDefault();
    e.stopPropagation();
  };

  // The keyboard's own way around the bar; a controller has the app's.
  const keys = (e: Keys) => {
    if (e.defaultPrevented || e.metaKey || e.ctrlKey || e.altKey) return;
    const on = e.target as HTMLElement;
    if (e.key === "Escape") {
      if (!at) return;
      go(at - 1);
    } else if (e.key === "Enter") {
      // An answer that is chosen already: on to the next question.
      if (!on.matches("[data-answer][aria-checked='true']")) return;
      next();
    } else if (!moveFocus(e.key, on, e.currentTarget as HTMLElement)) return;
    e.preventDefault();
    e.stopPropagation();
  };

  // ── The window ──
  const [W, H] = useSize();
  const dock = useRef<HTMLDivElement | null>(null);
  const [dockH, setDockH] = useState(212);
  useLayoutEffect(() => {
    const el = dock.current;
    if (!el) return;
    const sizes = new ResizeObserver(() => el.offsetHeight && setDockH(el.offsetHeight));
    sizes.observe(el);
    return () => sizes.disconnect();
  }, []);
  // Below the window's own buttons.
  const above = Math.max(18, captionRoom + 6);
  const k = Math.max(0.1, Math.min((H - dockH - above - 16) / H, (W - 48) / W));
  const side = (W - W * k) / 2;

  const menu = menuOf(settings);
  useTriedMenu(preview || menu, topLook(settings.theme));
  const asking = at <= INTO && !closing;
  const inMenu = offered.filter((id) => (asking ? into.includes(id) : !nav.hidden.includes(id)));
  const order = [...into.filter((id) => inMenu.includes(id)), ...inMenu.filter((id) => !into.includes(id))];
  const shown: Shown = {
    step: STEPS[at],
    done: closing,
    into: last && order.includes(last) ? [last, ...order.filter((id) => id !== last)] : order,
    last,
    nav: asking ? navWithInterests(nav, offered, into) : nav,
    learning,
    from: from.kinds,
    film,
    size: sizeOf(settings.subFontSize),
    both: settings.sublingTv.translation,
    picks,
    titles,
    top,
    menu: preview || (menu ?? "classic"),
    look: topLook(settings.theme),
    glow,
    sources,
    synced: signed,
    me: activeProfile,
    kid,
  };

  const shelf = useMemo(() => {
    const page = { anime: "anime", movie: "movies", series: "shows" } as const;
    const first = (l: TasteTitle[]) => [
      ...l.filter((m) => order.includes(page[m.kind])),
      ...l.filter((m) => !order.includes(page[m.kind])),
    ];
    // What comes in later goes to the end, so nothing moves under the pointer.
    return [...first(titles.slice(0, KNOWN_TITLES.length)), ...first(titles.slice(KNOWN_TITLES.length))];
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [titles, order.join()]);
  const toggle = (m: TasteTitle) =>
    setPicks((p) =>
      p.some((x) => x.id === m.id)
        ? p.filter((x) => x.id !== m.id)
        : p.length < TASTE_MAX
          ? [...p, m]
          : p,
    );

  const hello = languageOption(ui).greeting;
  const pages: { title: string; text: string; body: ReactNode }[] = [
    {
      title: hello + (/[ぁ-ん一-龯]/.test(hello) ? "。" : "."),
      text: t("Everything you watch, read and listen to, in one app."),
      body: (
        <div className="su-langs" role="radiogroup" aria-label={t("Language")}>
          {WELCOME_LANGUAGES.map((code) => (
            <Pick
              key={code}
              role="radio"
              answer
              className="su-lang"
              on={code === ui}
              data-language={code}
              lang={code}
              onClick={() => speak(code)}
            >
              {languageOption(code).nativeLabel}
            </Pick>
          ))}
        </div>
      ),
    },
    {
      title: t("What are you into?"),
      text: t("Each one gets its place in the menu."),
      body: (
        <div className="su-picks">
          {offered.map((id, n) => (
            <Pick key={id} first={!n} on={into.includes(id)} data-into={id} onClick={() => toggleInto(id)}>
              {railIcon(id, false, 18)}
              {t(NAME[id]!)}
            </Pick>
          ))}
        </div>
      ),
    },
    {
      title: t("How do you watch?"),
      text: learning
        ? t("Both lines show, and words get their meaning.")
        : t("Pick a language and the subtitles teach it."),
      body: (
        <div className="su-stack">
          <div className="su-line">
            <div className="su-seg" role="radiogroup" aria-label={t("How do you watch?")}>
              <Pick role="radio" answer first={!learning} className="su-seg-item" on={!learning} data-first-run-just="" onClick={() => learn(false)}>
                {t("Just watch")}
              </Pick>
              <Pick role="radio" answer first={learning} className="su-seg-item" on={learning} data-first-run-learning="" onClick={() => learn(true)}>
                {t("Learn a language")}
              </Pick>
            </div>
            <span className="su-gap" />
            <div className="su-seg" role="radiogroup" aria-label={t("Subtitle size")}>
              {SIZES.map((s, n) => (
                <Pick
                  key={n}
                  role="radio"
                  className="su-seg-item su-seg-a"
                  on={shown.size === n}
                  data-size={n}
                  aria-label={`${t("Subtitle size")} ${n + 1}`}
                  onClick={() =>
                    update((now) => ({
                      subFontSize: s.font,
                      sublingTv: { ...now.sublingTv, size: s.subling },
                    }))
                  }
                >
                  <span style={{ fontSize: s.a }}>A</span>
                </Pick>
              ))}
            </div>
            {learning && (
              <Switch
                on={shown.both}
                data-both=""
                onClick={() =>
                  update((now) => ({
                    sublingTv: { ...now.sublingTv, translation: !now.sublingTv.translation },
                  }))
                }
              >
                {t("Both languages")}
              </Switch>
            )}
          </div>
          <div className="su-line su-learn-line" role="radiogroup" aria-label={t("Learn a language")}>
            {[...(elsewhere ? [elsewhere] : []), ...languagesToLearn(ui)].map((code) => (
              <Pick
                key={code}
                role="radio"
                answer
                className="su-pick su-small-pick"
                on={learning && (elsewhere && !picked ? code === elsewhere : code === film)}
                data-code={code}
                onClick={() => {
                  pickLanguage(code);
                  learn(true);
                }}
              >
                {langName(code)}
              </Pick>
            ))}
          </div>
        </div>
      ),
    },
    {
      title: t("Where should Pier play from?"),
      text: from.kinds.length
        ? t("Pier plays from these first. You can change it in Settings.")
        : t("Choose as many as you like."),
      body: (
        <SourcesBody
          value={from}
          onToggle={toggleSource}
          onHow={(how) => chooseFrom({ ...from, how })}
        />
      ),
    },
    {
      title: t("Pick a few you like"),
      text: picks.length
        ? t("{n} of 5", { n: picks.length })
        : t("Up to five. Home starts from these."),
      body: (
        <Shelf>
          {shelf.map((m, n) => {
            const on = picks.some((x) => x.id === m.id);
            return (
              <Pick
                key={m.id}
                first={!n}
                className="su-poster"
                on={on}
                data-first-run-taste={m.id}
                aria-label={m.name}
                title={m.name}
                onClick={() => toggle(m)}
              >
                <span className="su-poster-art" data-full={(!on && picks.length >= TASTE_MAX) || undefined}>
                  <Pic src={m.poster ?? ""} name={m.name} lazy />
                </span>
                {on && <span className="su-poster-check"><Check size={13} strokeWidth={3} /></span>}
              </Pick>
            );
          })}
        </Shelf>
      ),
    },
    {
      title: t("Make it yours"),
      text: t("Where the menu goes, and the colors."),
      body: <YoursPage onTry={setPreview} />,
    },
    {
      title: t("Bring your things"),
      text: things.hint || t("Connect what you use, or do it later in Settings."),
      body: things.body,
    },
  ];
  const page = pages[at];
  const quiet = "su-quiet";

  return (
    <div
      ref={root}
      inert={covered}
      onClickCapture={firstClick}
      onKeyDownCapture={freshOnly}
      role="dialog"
      aria-modal="true"
      aria-label={t("Pier setup")}
      data-first-run={STEPS[at]}
      data-done={closing || undefined}
      className="su-stage fixed inset-0 z-[110]"
    >
      <div className="su-ground" aria-hidden>
        <Layers id={pictureOf(shown)} />
        <i />
      </div>
      <div data-tauri-drag-region className="absolute inset-x-0 top-0 z-[4] h-8" />
      <div
        data-pier-window=""
        inert
        aria-hidden
        className="su-win"
        data-done={closing || undefined}
        style={{
          width: W,
          height: H,
          transform: closing ? "translate(0px, 0px) scale(1)" : `translate(${side}px, ${above}px) scale(${k})`,
          borderRadius: closing ? 0 : 14 / k,
        }}
      >
        <OnlyAPicture>
          <AppWindow {...shown} />
        </OnlyAPicture>
      </div>
      {isTauri && side > 196 && (
        <DiscordCard
          on={at === LAST_STEP && !closing && settings.discordRichPresence}
          style={{ left: side + W * k + 16, top: above + H * k - 62 }}
        />
      )}
      <div
        ref={dock}
        className="su-dock"
        inert={closing || things.open}
        data-step={at}
        data-wait={!ready || undefined}
        // Its own arrow keys, also while Pier is steered with the keyboard.
        data-local-keyboard=""
        onKeyDown={keys}
      >
        <div className="su-bars" role="group" aria-label={t("Steps")}>
          {pages.map((p, n) => (
            <button
              key={n}
              type="button"
              tabIndex={-1}
              disabled={n > seen}
              aria-current={n === at ? "step" : undefined}
              aria-label={`${n + 1} / ${pages.length}: ${p.title}`}
              data-step-bar={n}
              data-on={n <= at || undefined}
              onClick={() => n !== at && go(n)}
            />
          ))}
        </div>
        <div className="su-dock-in">
          <div className="su-say" data-first-run-say="" key={`${at}${ui}`} aria-live="polite">
            <div role="heading" aria-level={1} className="su-title">{page.title}</div>
            <p>{page.text}</p>
          </div>
          <div className="su-body" data-first-run-body="" key={at}>{page.body}</div>
          <div className="su-acts">
            <button
              type="button"
              className="su-next"
              data-first-run-next=""
              data-first-run-start={at === WELCOME ? "" : undefined}
              onClick={next}
            >
              {t(at === WELCOME ? "Get started" : at === LAST_STEP ? "Open Pier" : "Continue")}
            </button>
            <div className="su-small">
              {at === WELCOME ? (
                <button type="button" className={quiet} data-known="" onClick={alreadyKnown}>
                  {t("I already use Pier")}
                </button>
              ) : (
                // The app's own Back presses it, unless something is open over it.
                <button
                  type="button"
                  className={quiet}
                  data-first-run-back=""
                  data-tv-modal-close={things.open ? undefined : ""}
                  onClick={() => go(at - 1)}
                >
                  {t("Back")}
                </button>
              )}
              {at < LAST_STEP && (
                <button type="button" className={quiet} data-first-run-skip="" onClick={finish}>
                  {t(at === WELCOME ? "Just start" : "Skip setup")}
                </button>
              )}
            </div>
          </div>
        </div>
      </div>
      {things.over}
    </div>
  );
}

/** What friends on Discord see, beside the window. */
function DiscordCard({ on, style }: { on: boolean; style: CSSProperties }) {
  const t = useT();
  return (
    <div className="su-discord" style={style} data-on={on || undefined} aria-hidden>
      <span className="su-discord-art"><Pic src={cover("tt9335498")} name="Pier" /></span>
      <span className="min-w-0">
        <span className="flex items-center gap-1.5 text-[11.5px] text-white/60">
          <DiscordIcon size={13} />
          {t("Watching Pier")}
        </span>
        <span className="mt-0.5 block truncate text-[13.5px] font-medium text-white">Demon Slayer</span>
        <span className="block truncate text-[12px] text-white/60">S1 E5</span>
      </span>
    </div>
  );
}

/**
 * Pier's pages take the room their menu needs from the root element, where the real menu writes it
 * (chrome/studio/rail-open.tsx). A menu that is only tried writes there too, and gives it back.
 */
function useTriedMenu(menu: Menu | null, look: string) {
  const { settings } = useSettings();
  const real = useRef<Menu | null>(null);
  real.current = menuOf(settings);
  const set = (m: Menu | null) => {
    const { dataset } = document.documentElement;
    delete dataset.studioTop;
    delete dataset.studioPanel;
    delete dataset.studioMenu;
    delete dataset.classicSide;
    if (m === "classic") dataset.classicSide = "open";
    if (m === "icons" && settings.studioMenuStyle !== "floating" && settings.studioMenuStyle !== "panel") dataset.classicSide = "icons";
    if (m === "top") dataset.studioTop = look;
    if (m === "classic" || m === "floating") {
      dataset.studioPanel = "shown";
      dataset.studioMenu = m;
    }
  };
  const latest = useRef(set);
  latest.current = set;
  useLayoutEffect(() => {
    if (menu) latest.current(menu);
  }, [menu, look]);
  useLayoutEffect(
    () => () => {
      if (real.current) latest.current(real.current);
    },
    [],
  );
}

/** The nearest control that way, as on a remote. False when the key is not an arrow. */
function moveFocus(key: string, me: HTMLElement, dock: HTMLElement): boolean {
  const dir = { ArrowUp: [0, -1], ArrowDown: [0, 1], ArrowLeft: [-1, 0], ArrowRight: [1, 0] }[key];
  if (!dir) return false;
  const a = me.getBoundingClientRect();
  let best: HTMLElement | null = null;
  let least = Infinity;
  for (const el of dock.querySelectorAll<HTMLElement>("button:not([disabled])")) {
    if (el === me || el.tabIndex < 0 || !el.getClientRects().length) continue;
    const b = el.getBoundingClientRect();
    const across = dir[0]
      ? Math.max(0, b.top - a.bottom, a.top - b.bottom) + Math.abs(b.y + b.height / 2 - a.y - a.height / 2) * 0.4
      : Math.max(0, b.left - a.right, a.left - b.right) + Math.abs(b.x - a.x) * 0.05;
    const along =
      dir[0] > 0 ? b.left - a.right : dir[0] < 0 ? a.left - b.right : dir[1] > 0 ? b.top - a.bottom : a.top - b.bottom;
    if (along < -6 || (dir[0] && across > 60)) continue;
    const cost = along + across * 3;
    if (cost < least) {
      least = cost;
      best = el;
    }
  }
  // Coming over from the choices, a remote lands on Continue.
  if (best?.closest(".su-acts") && !me.closest(".su-acts"))
    best = dock.querySelector<HTMLElement>("[data-first-run-next]");
  best?.focus({ preventScroll: true });
  best?.scrollIntoView({ block: "nearest", inline: "center", behavior: still() ? "auto" : "smooth" });
  return true;
}

/** Where a remote should land: the question's first choice, else the way forward. */
function firstControl(el: HTMLElement): HTMLElement | null {
  for (const sel of [
    "[data-setup-dialog] button",
    "[data-first-run-start]",
    "[data-first]",
    "[data-first-run-next]",
  ]) {
    // Out of reach is what stands behind a dialog.
    const hit = [...el.querySelectorAll<HTMLElement>(sel)].find((b) => !b.closest("[inert]"));
    if (hit) return hit;
  }
  return null;
}
