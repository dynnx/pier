import { useLayoutEffect, useState } from "react";

export type TvMessagePlace = {
  /** For the card: just under the top bar, or null without one. */
  top: number | null;
  /** From the bottom of the screen: just above the key hints. */
  bottom: number | null;
  /** Over a film the message is at the top instead, away from the subtitles and the controls. */
  filmTop: number | null;
};

const GAP = 0.016;
/** The top edge of the reminder card over a film. */
const CARD_TOP = 0.05;
const MEASURE_MS = 250;
const NOWHERE: TvMessagePlace = { top: null, bottom: null, filmTop: null };

export function tvMessagePlace(screen: {
  height: number;
  barBottom: number | null;
  hintTop: number | null;
  playing: boolean;
  /** Where the player's own short notes at the top center end, or null without one. */
  noteBottom: number | null;
}): TvMessagePlace {
  const { height, barBottom, hintTop, playing, noteBottom } = screen;
  const gap = Math.round(height * GAP);
  if (playing) {
    const edge = Math.round(height * CARD_TOP);
    const filmTop = noteBottom === null ? edge : Math.max(edge, Math.round(noteBottom) + gap);
    return { top: null, bottom: null, filmTop };
  }
  return {
    top: barBottom === null ? null : Math.round(barBottom) + gap,
    bottom: hintTop === null ? null : Math.round(height - hintTop) + gap,
    filmTop: null,
  };
}

/** The player keeps its notes on the page and fades them out, some on the card inside. */
function faded(el: Element): boolean {
  if (getComputedStyle(el).opacity === "0") return true;
  return el.childElementCount === 1 && faded(el.firstElementChild!);
}

function boxes(selector: string): DOMRect[] {
  return [...document.querySelectorAll<HTMLElement>(selector)]
    .filter((el) => !el.closest('[aria-hidden="true"]') && !faded(el))
    .map((el) => el.getBoundingClientRect())
    .filter((box) => box.width > 0 && box.height > 0);
}

/** The player's volume, speed and similar notes: small, centered, close to the top. */
function noteBottom(height: number): number | null {
  const middle = window.innerWidth / 2;
  const notes = boxes("[data-player-note], .absolute.left-1\\/2").filter(
    (box) =>
      box.top < height * 0.12 &&
      box.bottom < height * 0.25 &&
      Math.abs((box.left + box.right) / 2 - middle) < middle * 0.05,
  );
  return notes.length ? Math.max(...notes.map((box) => box.bottom)) : null;
}

function measure(): TvMessagePlace {
  const height = window.innerHeight;
  // A menu at the side carries the same name as the bar, and is no bar to stay under.
  const bars = boxes("[data-bp-top-bar]").filter((box) => box.width > box.height);
  const hints = boxes("[data-bp-hint-bar]");
  const playing = document.querySelector("[data-bp-player-surface]") !== null;
  return tvMessagePlace({
    height,
    barBottom: bars.length ? Math.max(...bars.map((box) => box.bottom)) : null,
    hintTop: hints.length ? Math.min(...hints.map((box) => box.top)) : null,
    playing,
    noteBottom: playing ? noteBottom(height) : null,
  });
}

/** Where a message over the TV view goes, so it covers neither the bar, the hints nor a film's controls. */
export function useTvMessagePlace(shown: boolean): TvMessagePlace {
  const [place, setPlace] = useState<TvMessagePlace>(NOWHERE);
  useLayoutEffect(() => {
    if (!shown) return;
    const read = (first: boolean) =>
      setPlace((now) => {
        const next = measure();
        // Moves down for a note once, and doesn't go back up while it is being read.
        if (!first && now.filmTop !== null && next.filmTop !== null)
          next.filmTop = Math.max(now.filmTop, next.filmTop);
        return now.top === next.top && now.bottom === next.bottom && now.filmTop === next.filmTop
          ? now
          : next;
      });
    read(true);
    const timer = window.setInterval(() => read(false), MEASURE_MS);
    return () => window.clearInterval(timer);
  }, [shown]);
  return place;
}
