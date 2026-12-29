import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { artColors, backgroundTone, cardArt, pageArt, subscribePageArt } from "@/lib/living-color";
import { artworkPalette } from "@/lib/music/appearance";
import "./living-color.css";

/** Long enough that crossing a row of posters does not set the page flickering. */
const SETTLE_MS = 260;
const RETURN_MS = 1400;
const MELT_MS = 1400;

/** The poster under the pointer, or the page's own artwork once the pointer has left. */
function useArt(): string | undefined {
  const page = useSyncExternalStore(subscribePageArt, pageArt, pageArt);
  const [pointed, setPointed] = useState<string>();
  useEffect(() => {
    let timer = 0;
    let waiting: string | undefined;
    const look = (event: Event) => {
      const next = cardArt(event.target);
      if (next === waiting && timer) return;
      window.clearTimeout(timer);
      waiting = next;
      timer = window.setTimeout(() => setPointed(next), next ? SETTLE_MS : RETURN_MS);
    };
    document.addEventListener("pointerover", look, { passive: true });
    document.addEventListener("focusin", look);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener("pointerover", look);
      document.removeEventListener("focusin", look);
    };
  }, []);
  return pointed ?? page;
}

type Blend = { id: number; colors: string[] };

/** A soft blend of the artwork's own colors behind the page, melting into the next one. */
export function LivingColor({
  season,
  art: own,
}: {
  season?: readonly string[];
  /** The picture to take the colors of, where the page itself knows. */
  art?: string;
}) {
  const found = useArt();
  const art = own ?? found;
  const [blends, setBlends] = useState<Blend[]>([]);
  const count = useRef(0);
  const rest = season?.join("|") ?? "";

  useEffect(() => {
    let alive = true;
    const show = (palette: readonly string[]) => {
      if (!alive) return;
      const seasonal = rest ? rest.split("|") : [];
      // The season keeps one corner; with no artwork it has them all.
      const mixed = palette.length ? palette.slice(0, 4) : [...seasonal];
      if (palette.length && seasonal.length) mixed[3] = seasonal[0];
      const colors = mixed
        .map((color) => backgroundTone(color))
        .filter((color): color is string => !!color);
      if (!colors.length) return;
      setBlends((now) =>
        now.at(-1)?.colors.join() === colors.join()
          ? now
          : [...now.slice(-1), { id: ++count.current, colors }],
      );
    };
    const lent = artColors(art);
    if (lent) {
      show(lent);
      // A game's colors belong to its page alone, not to what is opened after it.
      return () => {
        alive = false;
        if (!pageArt()) setBlends([]);
      };
    }
    if (art) void artworkPalette(art, 4).then(show);
    else show([]);
    return () => {
      alive = false;
    };
  }, [art, rest]);

  // The colors of the page, for a bar that has to be solid in front of them (living-color.css). A
  // window with a picture of its own keeps them to itself.
  const top = blends.at(-1)?.colors;
  const place = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const host = own
      ? place.current?.closest<HTMLElement>("[data-living-host]")
      : document.documentElement;
    if (!top || !host) return;
    const { style } = host;
    style.setProperty("--living-top-start", top[3 % top.length]);
    style.setProperty("--living-top-end", top[2 % top.length]);
    const behind = own ? [] : [0, 1, 2, 3];
    for (const i of behind) style.setProperty(`--behind-${i + 1}`, top[i % top.length]);
    return () => {
      for (const i of behind) style.removeProperty(`--behind-${i + 1}`);
      style.removeProperty("--living-top-start");
      style.removeProperty("--living-top-end");
    };
  }, [top, own]);

  // Once the new blend covers the old one, the old one is only work for the graphics chip.
  const newest = blends.at(-1)?.id;
  useEffect(() => {
    const timer = window.setTimeout(() => setBlends((now) => now.slice(-1)), MELT_MS + 100);
    return () => window.clearTimeout(timer);
  }, [newest]);

  return (
    <div ref={place} className="living-color" aria-hidden="true">
      {blends.map(({ id, colors }) => (
        <div
          key={id}
          className="living-color-blend"
          style={Object.fromEntries(
            [0, 1, 2, 3].map((i) => [`--living-${i + 1}`, colors[i % colors.length]]),
          )}
        />
      ))}
      <div className="living-color-grain" />
    </div>
  );
}
