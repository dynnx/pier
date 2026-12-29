import { useEffect, useRef, type RefObject } from "react";
import { ReadingSoundDesk } from "./desk";
import { ReadingSoundPlayer } from "./player";
import { useReadingSoundPrefs } from "./prefs";
import { somethingPlays, watchSomethingPlays } from "./something-plays";

const desk = new ReadingSoundDesk(new ReadingSoundPlayer());

/**
 * Plays the picked sound for as long as the reader that calls this is open and in sight, except
 * while a video or a voice is to be heard.
 */
export function useReadingSound({
  readingAloud = false,
  reader,
  through = desk,
}: {
  readingAloud?: boolean;
  /** The reader, which Pier keeps in a hidden layer when another page is opened. */
  reader?: RefObject<HTMLElement | null>;
  through?: ReadingSoundDesk;
}): void {
  const { sound, volume } = useReadingSoundPrefs();
  const me = useRef({}).current;
  useEffect(() => {
    if (!sound) return;
    const look = () =>
      through.set(me, {
        sound,
        volume: volume / 100,
        away: document.hidden || !!reader?.current?.closest("[data-layer-inactive]"),
        voice: readingAloud || somethingPlays(),
      });
    look();
    return watchSomethingPlays(look);
  }, [sound, volume, readingAloud, reader, through, me]);

  const on = !!sound;
  useEffect(() => {
    if (!on) return;
    const touched = () => through.touched();
    window.addEventListener("pointerdown", touched, true);
    window.addEventListener("keydown", touched, true);
    return () => {
      window.removeEventListener("pointerdown", touched, true);
      window.removeEventListener("keydown", touched, true);
      through.leave(me);
    };
  }, [on, through, me]);
}
