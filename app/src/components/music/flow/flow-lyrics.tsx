import { memo, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useT } from "@/lib/i18n";
import { getMusicState } from "@/lib/music/player";
import { useMusicPlayback } from "@/lib/music/use-music-playback";
import type { LyricLine } from "@/lib/music/lyrics";
import {
  AT,
  FREE_MS,
  GLIDE_MS,
  STAGGER_MS,
  flowCharAt,
  flowCues,
  flowKnots,
  flowPause,
  flowRtl,
  flowSpring,
  flowStanding,
  flowUnits,
  type FlowCue,
  type FlowKnots,
  type FlowPause,
} from "@/lib/music/flow-lyrics";
import { createFlowClock } from "./flow-clock";
import "./flow-lyrics.css";

export type FlowWord = { word: string; line: string; rect: DOMRect };
type Glide = { d: number; v: number; t0: number; run: Animation };
type Row = {
  el: HTMLElement;
  index: number;
  units: { el: HTMLElement; from: number; to: number; f: number }[] | null;
  knots: FlowKnots | null;
  glide?: Glide | null;
};

const Line = memo(function Line({
  index,
  text,
  translation,
  label,
}: {
  index: number;
  text: string;
  translation: string;
  label?: string;
}) {
  const units = useMemo(() => flowUnits(text), [text]);
  return (
    <div
      className="flow-row"
      data-n={index}
      dir={flowRtl(text) ? "rtl" : "ltr"}
      role={label ? "button" : undefined}
      tabIndex={label ? -1 : undefined}
    >
      <div className="flow-line">
        {units.map((unit) =>
          unit.text.trim() ? (
            <span
              key={unit.from}
              className="flow-u"
              data-from={unit.from}
              data-to={unit.to}
              data-word={unit.word ? unit.text : undefined}
            >
              <span>{unit.text}</span>
            </span>
          ) : (
            unit.text
          ),
        )}
      </div>
      <div className="flow-tr" dir="auto">
        {translation}
      </div>
    </div>
  );
});

/**
 * The whole song in big type: the line being sung is bright and fills word by word, each has its
 * translation, and they glide up on a spring. React draws the lines once; the clock moves them.
 */
export function FlowLyrics({
  lines,
  offset = 0,
  translations,
  size,
  one = false,
  onSeek,
  onWord,
  className = "",
}: {
  lines: readonly LyricLine[];
  offset?: number;
  translations?: readonly (string | null)[] | null;
  size: number;
  one?: boolean;
  onSeek?: (index: number) => void;
  onWord?: (word: FlowWord) => void;
  className?: string;
}) {
  const t = useT();
  const box = useRef<HTMLDivElement>(null);
  const inner = useRef<HTMLDivElement>(null);
  const dots = useRef<HTMLDivElement>(null);
  const [away, setAway] = useState(false);
  const back = useRef<() => void>(() => {});
  const playing = useMusicPlayback().phase === "playing";
  const wake = useRef<() => void>(() => {});
  const plain = lines[0]?.unsynced === true;
  const cues = useMemo<FlowCue[]>(() => flowCues(lines, offset), [lines, offset]);

  useLayoutEffect(() => {
    const host = box.current;
    const list = inner.current;
    const pauseEl = dots.current;
    if (!host || !list || !pauseEl || plain) return;
    const clock = createFlowClock();
    const less = window.matchMedia("(prefers-reduced-motion: reduce)");
    const rows: Row[] = [...list.querySelectorAll<HTMLElement>(".flow-row")].map((el) => ({
      el,
      index: Number(el.dataset.n),
      units: null,
      knots: null,
    }));
    const pauseRow: Row = { el: pauseEl, index: -1, units: null, knots: null };
    let at = -2;
    let shift = 0;
    let gap: FlowPause | null = null;
    let lit: Row | null = null;
    let freeUntil = 0;
    let freeTimer = 0;
    let frame = 0;
    let told = 0;

    const parts = () => (pauseEl.hidden ? rows : [...rows, pauseRow]);
    const calm = () => less.matches;
    const moving = (row: Row, now: number): [number, number] | null => {
      const g = row.glide;
      if (!g || now > g.t0 + GLIDE_MS) return null;
      return now < g.t0 ? [g.d, g.v] : flowSpring(g.d, g.v, now - g.t0);
    };
    const places = () => {
      const now = performance.now();
      return new Map(
        parts().map((row) => {
          const m = moving(row, now);
          return [row, { y: shift + row.el.offsetTop + (m?.[0] ?? 0), v: m?.[1] ?? 0, m: !!m }];
        }),
      );
    };
    const glide = (from: ReturnType<typeof places>, n: number) => {
      const now = performance.now();
      const h = host.clientHeight;
      const lead = rows[n] && from.get(rows[n]);
      const up = !lead || lead.y >= shift + rows[n].el.offsetTop;
      for (const row of parts()) {
        const was = from.get(row);
        const y = shift + row.el.offsetTop;
        row.glide?.run.cancel();
        row.glide = null;
        if (!was) continue;
        const d = Math.max(-h, Math.min(h, was.y - y));
        if (Math.abs(d) < 0.5 && Math.abs(was.v) < 5) continue;
        const tall = row.el.offsetHeight;
        if (Math.max(y, y + d) + tall < -20 || Math.min(y, y + d) > h + 20) continue;
        const m = row === pauseRow ? n - 0.5 : rows.indexOf(row);
        const wait = was.m ? 0 : Math.max(0, Math.min(8, (up ? m - n : n - m) + 1)) * STAGGER_MS;
        const frames: Keyframe[] = [];
        for (let ms = 0; ms <= GLIDE_MS; ms += 30)
          frames.push({
            translate: `0 ${ms === GLIDE_MS ? 0 : flowSpring(d, was.v, ms)[0].toFixed(2)}px`,
          });
        row.glide = {
          d,
          v: was.v,
          t0: now + wait,
          run: row.el.animate(frames, { duration: GLIDE_MS, delay: wait, fill: "backwards" }),
        };
      }
    };
    const leader = () =>
      Math.max(
        0,
        rows.findIndex((row) => row.index >= Math.max(at, 0)),
      );
    const place = (jump: boolean, from = places()) => {
      const n = leader();
      const row = rows[n];
      if (!row) return;
      const el = gap ? pauseEl : row.el;
      const h = host.clientHeight;
      const top = Math.max(h * AT - el.offsetHeight / 2, h * 0.11 - size * 0.35);
      shift = top - el.offsetTop;
      list.style.transform = `translateY(${shift.toFixed(1)}px)`;
      if (jump || calm()) {
        for (const part of parts()) {
          part.glide?.run.cancel();
          part.glide = null;
        }
      } else glide(from, n);
    };

    const stand = (time: number, jump = false) => {
      const k = flowStanding(cues, time);
      const rest = flowPause(cues, time);
      if (k === at && rest?.next === gap?.next && !jump) return;
      const from = places();
      at = k;
      gap = rest;
      pauseEl.hidden = !gap;
      if (gap) {
        const next = rows.find((row) => row.index >= gap!.next);
        if (next && next.el.previousElementSibling !== pauseEl) list.insertBefore(pauseEl, next.el);
      }
      const n = leader();
      lit = rows.find((row) => row.index === k) ?? null;
      rows.forEach((row, m) => {
        const on = row === lit;
        const cut = !on && row.el.classList.contains("fill");
        row.el.classList.toggle("cut", cut);
        if (cut) row.el.classList.remove("fill");
        row.el.classList.toggle("cur", on);
        row.el.classList.toggle("over", on && !!gap);
        row.el.classList.toggle("soft", Math.abs(m - n) > 1 && Math.abs(m - n) < 15);
        if (on) row.el.setAttribute("aria-current", "true");
        else row.el.removeAttribute("aria-current");
        if (row.el.role === "button") row.el.tabIndex = m === n ? 0 : -1;
        row.el.style.setProperty("--far", String(Math.min(4, Math.abs(m - n))));
      });
      if (!freeUntil) place(jump, from);
    };

    const paint = (time: number) => {
      if (lit) {
        if (!lit.units) {
          lit.units = [...lit.el.querySelectorAll<HTMLElement>(".flow-u")].map((el) => ({
            el,
            from: Number(el.dataset.from),
            to: Number(el.dataset.to),
            f: -1,
          }));
          lit.knots = flowKnots(cues[lit.index]);
        }
        const c = flowCharAt(lit.knots ?? [], time);
        let whole = true;
        for (const unit of lit.units) {
          const f = Math.max(0, Math.min(1, (c - unit.from) / (unit.to - unit.from)));
          if (f < 1) whole = false;
          if (f === unit.f) continue;
          unit.f = f;
          unit.el.style.setProperty("--f", f.toFixed(3));
        }
        lit.el.classList.toggle("fill", !whole);
      }
      if (gap) {
        const g = Math.max(0, Math.min(1, (time - gap.from) / 0.5, (gap.to - time) / 0.4));
        const part = (time - gap.from) / (gap.to - gap.from);
        pauseEl.style.opacity = g.toFixed(3);
        pauseEl.style.transform = calm()
          ? ""
          : `scale(${(0.6 + 0.4 * g + 0.05 * Math.sin((time - gap.from) * 2.6)).toFixed(3)})`;
        [...pauseEl.children].forEach((dot, i) => {
          (dot as HTMLElement).style.opacity = (
            0.35 +
            0.65 * Math.max(0, Math.min(1, part * 3 - i))
          ).toFixed(3);
        });
      }
    };

    const tick = () => {
      frame = 0;
      const time = clock();
      const jumped = Math.abs(time - told) > 8;
      told = time;
      stand(time, at === -2 || (jumped && calm()));
      paint(time);
      if (getMusicState().phase === "playing" && document.visibilityState !== "hidden")
        frame = requestAnimationFrame(tick);
    };
    const start = () => {
      if (!frame) frame = requestAnimationFrame(tick);
    };
    const follow = () => {
      window.clearTimeout(freeTimer);
      freeUntil = 0;
      host.classList.remove("free");
      setAway(false);
      place(false);
    };
    back.current = follow;
    wake.current = start;
    // A seek while paused moves no frame of its own, so the clock is looked at now and then too.
    const idle = window.setInterval(start, 250);

    const wheel = (event: WheelEvent) => {
      if (!rows.length || Math.abs(event.deltaY) < Math.abs(event.deltaX)) return;
      event.preventDefault();
      const h = host.clientHeight;
      const step = event.deltaMode === 1 ? event.deltaY * 18 : event.deltaY;
      shift = Math.max(h * AT - list.offsetHeight, Math.min(h * AT, shift - step));
      list.style.transform = `translateY(${shift.toFixed(1)}px)`;
      host.classList.add("free");
      freeUntil = 1;
      setAway(true);
      window.clearTimeout(freeTimer);
      freeTimer = window.setTimeout(follow, FREE_MS);
    };
    host.addEventListener("wheel", wheel, { passive: false });
    document.addEventListener("visibilitychange", start);
    const resized = new ResizeObserver(() => {
      if (at !== -2 && !freeUntil) place(true);
    });
    resized.observe(host);
    host.classList.toggle("calm", calm());
    tick();
    return () => {
      cancelAnimationFrame(frame);
      window.clearInterval(idle);
      window.clearTimeout(freeTimer);
      resized.disconnect();
      host.removeEventListener("wheel", wheel);
      document.removeEventListener("visibilitychange", start);
      for (const part of parts()) part.glide?.run.cancel();
      host.classList.remove("free");
    };
  }, [cues, plain, size, one, translations]);

  useEffect(() => wake.current(), [playing]);

  const press = (target: EventTarget, keyboard: boolean) => {
    const el = target as HTMLElement;
    const row = el.closest<HTMLElement>(".flow-row");
    if (!row) return;
    const index = Number(row.dataset.n);
    const unit = keyboard ? null : el.closest<HTMLElement>("[data-word]");
    if (unit && onWord) {
      onWord({
        word: unit.dataset.word!,
        line: lines[index]?.text ?? "",
        rect: unit.getBoundingClientRect(),
      });
      return;
    }
    if (plain || !onSeek) return;
    back.current();
    onSeek(index);
  };

  return (
    <div
      ref={box}
      className={`flow ${one ? "one" : ""} ${plain ? "plain" : ""} ${className}`}
      style={{ "--flow-size": `${size}px` } as React.CSSProperties}
    >
      <div
        ref={inner}
        className="flow-in"
        onClick={(event) => press(event.target, false)}
        onKeyDown={(event) => {
          if (event.key !== "Enter" && event.key !== " ") return;
          event.preventDefault();
          press(event.target, true);
        }}
      >
        <div ref={dots} className="flow-dots" hidden aria-hidden="true">
          <i />
          <i />
          <i />
        </div>
        {lines.map((line, index) =>
          line.text.trim() ? (
            <Line
              key={index}
              index={index}
              text={line.text}
              translation={translations?.[index] ?? ""}
              label={onSeek && !plain ? "seek" : undefined}
            />
          ) : null,
        )}
      </div>
      {away && (
        <button type="button" className="flow-back" onClick={() => back.current()}>
          {t("studio.music.backToLine")}
        </button>
      )}
    </div>
  );
}
