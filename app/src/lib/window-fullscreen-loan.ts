import { useEffect } from "react";
import { isAndroidTv, isMacDesktop } from "@/lib/platform";
import {
  enterWindowFullscreen,
  exitWindowFullscreen,
  fullscreenMode,
  getWindowFullscreen,
  isAnyFullscreen,
  isBorderlessFullscreen,
  onLoan,
  setWindowFullscreen,
  windowLeftFullscreen,
} from "./fullscreen-state";
import { externalMpvEnabled } from "./player/external-mpv";
import { loadStoredSettings } from "./settings/load";

/** Full screen for as long as something plays, or is looked for to play. */
export function useFilmFullscreen(on: boolean): void {
  useEffect(() => {
    // On a TV everything is the whole screen already.
    if (!on || isAndroidTv()) return;
    // mpv in a window of its own brings its own full screen; Pier stays as it is, loading too.
    if (externalMpvEnabled(loadStoredSettings())) return;
    const back = borrowWindowFullscreen({ film: true });
    const stop = followSystemFullscreen();
    return () => {
      stop();
      back();
    };
  }, [on]);
}

const isTauri = () => "__TAURI__" in window || "__TAURI_INTERNALS__" in window;

async function nativeWindow() {
  const { getCurrentWindow } = await import("@tauri-apps/api/window");
  return getCurrentWindow();
}

type Loan = { film: boolean };
/** Everybody who needs the whole screen now; the window is given back after the last one. */
const loans = new Set<Loan>();
let given = false;
/** Whether the window was made full screen here, so only that is taken back. */
let ours = false;
/** A film plays, or played last: then "leave full screen with the player" counts too. */
let film = false;
let busy = false;
/** Set while the window is the small picture-in-picture one: how it was, and that nobody makes it full. */
let small: { full: boolean; ours: boolean } | null = null;

/** How long the screen waits for who comes next: the player after its search, the next episode. */
const HAND_OVER_MS = 250;

onLoan(() => film && (loans.size > 0 || given));

async function alreadyFull(whole: boolean): Promise<boolean> {
  if (await isAnyFullscreen()) return true;
  if (whole || !isTauri() || fullscreenMode() !== "maximized") return false;
  return (await nativeWindow()).isMaximized().catch(() => false);
}

async function giveBack(): Promise<void> {
  const leaves = film && loadStoredSettings().keepFullscreenOnExit === false;
  if (!ours && !leaves) return;
  ours = false;
  // Already left with F11 or by the system: the window is as it should be.
  if (!getWindowFullscreen() && (film || fullscreenMode() !== "maximized")) return;
  await exitWindowFullscreen();
  // One way out can be held back while the next one is asked for; nobody came.
  if (film && getWindowFullscreen()) await exitWindowFullscreen();
}

// One change at a time: a second press while the window still moves only changes what is wanted.
async function settle(): Promise<void> {
  if (busy || small) return;
  busy = true;
  try {
    while (!small && loans.size > 0 !== given) {
      given = loans.size > 0;
      if (given) {
        ours = !(await alreadyFull(film));
        if (ours) await enterWindowFullscreen(film);
      } else await giveBack();
    }
  } finally {
    busy = false;
  }
}

/** Whether the window is the small picture-in-picture one, or on its way there. */
export const windowIsSmall = (): boolean => small !== null;

/** Leaves full screen for the small window, whoever asked for it. True when there was any to leave. */
export async function fullscreenAside(): Promise<boolean> {
  while (busy) await new Promise((done) => window.setTimeout(done, 40));
  if (small) return false;
  const full = await isAnyFullscreen();
  small = { full, ours };
  if (!full) return false;
  await exitWindowFullscreen();
  if (getWindowFullscreen()) await exitWindowFullscreen();
  return true;
}

/**
 * The small window is gone: full screen again if it was, and if what plays is still there. Closing,
 * it waits for who comes next, like a loan does.
 */
export async function fullscreenAgain({ closing = false } = {}): Promise<void> {
  if (closing) await new Promise((done) => window.setTimeout(done, HAND_OVER_MS + 100));
  const was = small;
  if (!was) return;
  busy = true;
  try {
    small = null;
    given = loans.size > 0;
    ours = given && was.ours;
    const stays = given || (!was.ours && loadStoredSettings().keepFullscreenOnExit !== false);
    if (was.full && stays) await enterWindowFullscreen(true);
  } finally {
    busy = false;
  }
  void settle();
}

/**
 * Makes the window full screen until the returned function is called, which puts it back as it was.
 * With `film` it is the whole screen, also where full screen is a maximized window, and the next
 * one can take it over without the window moving in between.
 */
export function borrowWindowFullscreen({ film: isFilm = false } = {}): () => void {
  const loan = { film: isFilm };
  film = isFilm || (film && (given || loans.size > 0));
  loans.add(loan);
  void settle();
  let returned = false;
  return () => {
    if (returned) return;
    returned = true;
    if (!isFilm) {
      loans.delete(loan);
      void settle();
      return;
    }
    window.setTimeout(() => {
      loans.delete(loan);
      void settle();
    }, HAND_OVER_MS);
  };
}

/**
 * What plays has the whole screen, so one way back is enough: the window is then as it was before,
 * also when Pier was full screen already.
 */
export const fullscreenIsLent = (): boolean =>
  (ours || (film && loans.size > 0)) && getWindowFullscreen();

/**
 * Escape is Pier's while something plays. An Escape the page leaves unused goes on to macOS, which
 * then leaves full screen too, behind a question or a menu that only wanted to close.
 */
function keepEscape(): () => void {
  if (!isMacDesktop()) return () => {};
  const keep = (event: KeyboardEvent) => {
    if (event.key !== "Escape" || !getWindowFullscreen()) return;
    // Used only at the very end, so nobody in Pier takes it for a key somebody else had already.
    for (const name of ["stopPropagation", "stopImmediatePropagation"] as const) {
      const stop = event[name].bind(event);
      event[name] = () => {
        event.preventDefault();
        stop();
      };
    }
    window.addEventListener("keydown", () => event.preventDefault(), { once: true });
  };
  window.addEventListener("keydown", keep, true);
  return () => window.removeEventListener("keydown", keep, true);
}

/**
 * Notices a way out of full screen that is not Pier's own: Escape in a browser, the green button or
 * a swipe on a Mac.
 */
export function followSystemFullscreen(): () => void {
  if (!isTauri()) {
    const onChange = () => {
      if (!document.fullscreenElement) setWindowFullscreen(false);
    };
    document.addEventListener("fullscreenchange", onChange);
    return () => document.removeEventListener("fullscreenchange", onChange);
  }
  let timer: number | undefined;
  let again = false;
  const look = async () => {
    timer = undefined;
    if (!getWindowFullscreen() || isBorderlessFullscreen()) return;
    const still = await (await nativeWindow()).isFullscreen().catch(() => true);
    if (!still && !busy) await windowLeftFullscreen(isMacDesktop());
    else if (again) onResize();
  };
  // The window's own animation has to end first. The player says "resize" itself, many times a
  // second, so this never waits for silence: it looks, and once more if there was another one.
  const onResize = () => {
    again = timer !== undefined;
    timer ??= window.setTimeout(() => void look(), 800);
  };
  const stopKeeping = keepEscape();
  window.addEventListener("resize", onResize);
  return () => {
    stopKeeping();
    window.clearTimeout(timer);
    window.removeEventListener("resize", onResize);
  };
}
