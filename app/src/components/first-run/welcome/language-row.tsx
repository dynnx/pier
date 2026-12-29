import { useCallback, useImperativeHandle, useLayoutEffect, useRef, type Ref } from "react";
import { rowPlace } from "@/lib/first-run/welcome";

export type LanguageRowHandle = {
  /** Notes where every name stands, just before another one is picked. */
  note: () => void;
  focus: () => void;
};

/**
 * The languages in one endless line. The picked one stands in the middle, or first with
 * `align="start"`, and the others slide along when it changes.
 */
export function LanguageRow<Code extends string>({
  label,
  names,
  native = false,
  picked,
  align,
  width,
  still,
  onPick,
  ref,
}: {
  label: string;
  names: { code: Code; name: string }[];
  /** Every name is written in its own language. */
  native?: boolean;
  picked: Code;
  align: "center" | "start";
  /** The window's width: the line is laid out again when it changes. */
  width: number;
  still: boolean;
  onPick: (code: Code) => void;
  ref: Ref<LanguageRowHandle>;
}) {
  const codes = names.map((n) => n.code);
  const track = useRef<HTMLDivElement | null>(null);
  const was = useRef<{ rtl: boolean; at: Map<string | undefined, number> } | null>(null);
  const items = useCallback(
    () => [...(track.current?.querySelectorAll<HTMLElement>("button") ?? [])],
    [],
  );
  const pickedItem = useCallback(
    () => track.current?.querySelector<HTMLElement>("[aria-checked='true']"),
    [],
  );
  const rtl = () => document.documentElement.dir === "rtl";

  useImperativeHandle(
    ref,
    () => ({
      note() {
        was.current = {
          rtl: rtl(),
          at: new Map(items().map((el) => [el.dataset.code, el.getBoundingClientRect().left])),
        };
      },
      focus: () => pickedItem()?.focus({ preventScroll: true }),
    }),
    [items, pickedItem],
  );

  useLayoutEffect(() => {
    const line = track.current;
    const on = pickedItem();
    if (!line || !on) return;
    // From the middle of the row, wherever that is while the row grows.
    if (align === "center")
      line.style.transform = `translateX(${-Math.round(on.offsetLeft + on.offsetWidth / 2)}px)`;
    const before = was.current;
    was.current = null;
    if (!before || still || !line.animate) return;
    if (before.rtl !== rtl()) {
      line.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 300, easing: "ease" });
      return;
    }
    for (const el of items()) {
      for (const running of el.getAnimations()) running.cancel();
      const by = (before.at.get(el.dataset.code) ?? 0) - el.getBoundingClientRect().left;
      if (Math.abs(by) < 1) continue;
      // A name that goes round the end fades in there. It does not fly across the window.
      const round = Math.abs(by) > line.offsetWidth / 2;
      el.animate(
        round
          ? [{ opacity: 0 }, { opacity: 1 }]
          : [{ transform: `translateX(${by}px)` }, { transform: "none" }],
        { duration: 450, easing: "cubic-bezier(.2,.8,.2,1)" },
      );
    }
  }, [picked, align, width, still, items, pickedItem]);

  return (
    <div
      role="radiogroup"
      aria-label={label}
      className="pw-row"
      data-align={align}
    >
      <div ref={track}>
        {names.map(({ code, name }) => (
          <button
            key={code}
            type="button"
            role="radio"
            lang={native ? code : undefined}
            data-code={code}
            aria-checked={code === picked}
            tabIndex={code === picked ? 0 : -1}
            style={{ order: rowPlace(code, picked, align, codes) }}
            onClick={() => onPick(code)}
          >
            {name}
          </button>
        ))}
      </div>
    </div>
  );
}
