import { ChevronLeft, ChevronRight } from "lucide-react";
import { useEffect, useRef, useState, type MouseEvent, type ReactNode } from "react";
import { useT } from "@/lib/i18n";
import { still } from "./window";

type PickProps = {
  on?: boolean;
  onClick: (e: MouseEvent) => void;
  children: ReactNode;
  className?: string;
  role?: "radio" | "switch";
  disabled?: boolean;
  /** Where the focus goes when its question comes up. */
  first?: boolean;
  /** The question's own answer: Enter on it, once chosen, goes on. */
  answer?: boolean;
  /** Tried while it is pointed at or focused. */
  peek?: (on: boolean) => void;
  title?: string;
  lang?: string;
  "aria-label"?: string;
  [data: `data-${string}`]: string | number | undefined;
};

export function Pick({ on, first, answer, peek, role, children, className = "su-pick", ...rest }: PickProps) {
  return (
    <button
      type="button"
      {...rest}
      role={role}
      {...(role ? { "aria-checked": !!on } : { "aria-pressed": !!on })}
      data-on={on || undefined}
      data-first={first || undefined}
      data-answer={answer || undefined}
      className={className}
      onPointerEnter={() => peek?.(true)}
      onPointerLeave={() => peek?.(false)}
      onFocus={() => peek?.(true)}
      onBlur={() => peek?.(false)}
    >
      {children}
    </button>
  );
}

export const Switch = ({ children, className = "su-switch", ...rest }: PickProps) => (
  <Pick {...rest} role="switch" className={className}>
    <i />
    {children}
  </Pick>
);

/** Posters on a line that goes on: it fades where there is more, and the arrows bring it. */
export function Shelf({ children }: { children: ReactNode }) {
  const t = useT();
  const ref = useRef<HTMLDivElement | null>(null);
  const [ends, setEnds] = useState([true, false]);
  const look = () => {
    const el = ref.current!;
    const x = Math.abs(el.scrollLeft);
    setEnds([x < 8, x > el.scrollWidth - el.clientWidth - 8]);
  };
  useEffect(look, []);
  const move = (by: number) => {
    const el = ref.current!;
    const way = getComputedStyle(el).direction === "rtl" ? -1 : 1;
    el.scrollBy({ left: by * way * el.clientWidth * 0.8, behavior: still() ? "auto" : "smooth" });
  };
  const arrow = (by: number, className: string, name: string, Icon: typeof ChevronLeft) => (
    <button type="button" tabIndex={-1} className={className} aria-label={name} onClick={() => move(by)}>
      <Icon size={20} className="rtl:-scale-x-100" />
    </button>
  );
  return (
    <div className="su-shelf-box" data-start={ends[0] || undefined} data-end={ends[1] || undefined}>
      <div className="su-shelf" ref={ref} onScroll={look}>{children}</div>
      {!ends[0] && arrow(-1, "su-arrow su-arrow-back", t("Previous"), ChevronLeft)}
      {!ends[1] && arrow(1, "su-arrow", t("Next"), ChevronRight)}
    </div>
  );
}
