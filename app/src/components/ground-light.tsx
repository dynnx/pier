import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { lightFrom, litBy, subscribeLitBy } from "@/lib/page-light";
import { lendGround, type ThemeGround } from "@/lib/theme-ground";
import "./ground-light.css";

const FADE_MS = 900;
/** A picture that takes longer than this leaves the theme's light to stand until it is there. */
const PATIENCE_MS = 1000;

/** The same two cases as in the stylesheet. */
const fades = () =>
  !document.documentElement.hasAttribute("data-in-browser") &&
  !window.matchMedia("(prefers-reduced-motion: reduce)").matches;

type Light = { id: number; background: string };

/** The theme's own light, or that of the title in front; the next one comes up softly over it. */
export function GroundLight({ ground }: { ground: ThemeGround }) {
  const art = useSyncExternalStore(subscribeLitBy, litBy, litBy);
  const count = useRef(0);
  // Outlives a change of title: what the page already shows, the menu and the bars still have to follow.
  const half = useRef(0);
  const [lights, setLights] = useState<Light[]>([{ id: 0, background: ground.page }]);

  useEffect(() => {
    let alive = true;
    const show = (url: string | null) => {
      if (!alive) return;
      const background = url ? `url(${url}) 0 0 / 100% 100% no-repeat` : ground.page;
      // The menu and the bars can't fade, so they change halfway, where the step is smallest.
      window.clearTimeout(half.current);
      half.current = window.setTimeout(lendGround, fades() ? FADE_MS / 2 : 0, document.documentElement, url ? background : null);
      setLights((now) =>
        now.at(-1)?.background === background
          ? now
          : [...now.slice(-1), { id: ++count.current, background }],
      );
    };
    // Between two titles nothing is lent for a moment; that is no reason to go dark and back.
    const timer = window.setTimeout(show, art ? PATIENCE_MS : 60, null);
    if (art)
      void lightFrom(art, ground).then((url) => {
        window.clearTimeout(timer);
        show(url);
      });
    return () => {
      alive = false;
      window.clearTimeout(timer);
    };
  }, [art, ground]);

  useEffect(
    () => () => {
      window.clearTimeout(half.current);
      lendGround(document.documentElement, null);
    },
    [],
  );

  // What is covered is taken away, so only one picture is ever kept.
  useEffect(() => {
    if (lights.length < 2) return;
    const timer = window.setTimeout(() => setLights((now) => now.slice(-1)), FADE_MS + 100);
    return () => window.clearTimeout(timer);
  }, [lights]);

  return (
    <div className="ground-light" aria-hidden>
      {lights.map(({ id, background }) => (
        <div key={id} data-first={id === 0 || undefined} style={{ background }} />
      ))}
      <i />
    </div>
  );
}
