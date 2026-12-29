import { useLayoutEffect, useRef, type RefObject } from "react";
import { rowPlace } from "@/lib/first-run/welcome";

/** How far out a name is still there, so none is cut in half at the edge of the screen. */
const FADES = { center: [4, 5, 6], start: [9, 10, 11] };

function strength(away: number, align: "center" | "start") {
  const [soft, weak, last] = FADES[align];
  return away < soft ? 1 : away === soft ? 0.7 : away === weak ? 0.4 : away === last ? 0.12 : 0;
}

/**
 * The names in a line, with the picked one in the middle or first. Only that one takes the ring:
 * left and right bring the next name to it.
 */
export function BpNameRow({
  label,
  names,
  picked,
  align,
  still,
  button,
  own,
  onPick,
  onNext,
}: {
  label: string;
  names: { code: string; name: string }[];
  picked: string;
  align: "center" | "start";
  still: boolean;
  button: RefObject<HTMLButtonElement | null>;
  /** Every name is written in its own language. */
  own?: boolean;
  onPick: (code: string) => void;
  onNext: () => void;
}) {
  const codes = names.map((n) => n.code);
  const line = [...names].sort(
    (a, b) => rowPlace(a.code, picked, align, codes) - rowPlace(b.code, picked, align, codes),
  );
  const at = line.findIndex((n) => n.code === picked);
  const box = useRef<HTMLDivElement | null>(null);

  // The names slide to their new place: where the picked one was a moment ago is where it starts.
  const places = useRef(new Map<string, number>());
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    const was = places.current.get(picked);
    const now = new Map<string, number>();
    for (const name of el.querySelectorAll<HTMLElement>("[data-code]")) {
      const { left, width } = name.getBoundingClientRect();
      now.set(name.dataset.code!, left + width / 2);
    }
    places.current = now;
    const by = was === undefined ? 0 : was - now.get(picked)!;
    if (still || !by || Math.abs(by) > window.innerWidth / 3 || !el.animate) return;
    el.animate([{ transform: `translateX(${by}px)` }, { transform: "none" }], {
      duration: 180,
      easing: "cubic-bezier(0.2, 0.8, 0.3, 1)",
    });
  }, [picked, still]);

  const beside = (from: number, to: number) =>
    line.slice(from, to).map(({ code, name }, i) => (
      <span
        key={code}
        data-code={code}
        lang={own ? code : undefined}
        style={{ opacity: strength(Math.abs(from + i - at), align) }}
        // For a mouse, in Big Picture on a computer. The remote uses left and right.
        onClick={() => onPick(code)}
      >
        {name}
      </span>
    ));

  return (
    <div className="bpf-row" role="group" aria-label={label} data-bp-first-names="">
      <div ref={box} className="bpf-line">
        {align === "center" && <div className="bpf-before">{beside(0, at)}</div>}
        <button
          ref={button}
          type="button"
          data-bp-focusable
          data-code={picked}
          lang={own ? picked : undefined}
          aria-live="polite"
          className="bpf-name"
          onClick={onNext}
        >
          {line[at]?.name}
        </button>
        <div className="bpf-after">{beside(at + 1, line.length)}</div>
      </div>
    </div>
  );
}
