import { useLayoutEffect, useState, type CSSProperties } from "react";
import { useT, useUiLanguage } from "@/lib/i18n";
import { CALENDAR_SOURCE, calendarEvent } from "@/lib/sports/calendar-sports";
import type { SportsGame } from "@/lib/sports/espn-types";
import { isLiveNow } from "@/lib/sports/front-page";
import { gameKey } from "@/lib/sports/hub-cache";
import { localDay } from "@/lib/sports/sports-page";
import { dayWindow, daysBetween, gameSpan, placeLabels, until } from "@/lib/sports/today-page";
import { SportsReminderButton } from "../reminder-button";
import { channelOf, clock } from "../page/game-text";
import { leagueName, standing, titleOf } from "./names";

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const LABEL = 236;
const LANE = 46;
const WEEKS = 4;
const ROWS = 9;
const LANES = 8;

function useWidth() {
  // The line can appear later than the part around it, so the node itself is watched for.
  const [node, ref] = useState<HTMLDivElement | null>(null);
  const [width, setWidth] = useState(0);
  useLayoutEffect(() => {
    if (!node) return;
    const read = () => setWidth(node.clientWidth);
    read();
    const watch = new ResizeObserver(read);
    watch.observe(node);
    return () => watch.disconnect();
  }, [node]);
  return { ref, width };
}

/** What is on and what is coming, on one line of time: today by the hour, or the next weeks by the day. */
export function TimeLine({
  today,
  ahead,
  next,
  now,
  onOpen,
  onSchedule,
}: {
  /** Today's events that have a start time. */
  today: SportsGame[];
  ahead: SportsGame[];
  next?: SportsGame;
  now: number;
  onOpen: (game: SportsGame) => void;
  onSchedule: () => void;
}) {
  const t = useT();
  const [picked, setPicked] = useState<"day" | "weeks">();
  const mode = picked ?? (today.length ? "day" : "weeks");
  return (
    <section className="sn-time" aria-label={t("Schedule")}>
      <header>
        <div role="group" aria-label={t("Schedule")}>
          <button type="button" aria-pressed={mode === "day"} onClick={() => setPicked("day")}>
            {t("Today")}
          </button>
          <button type="button" aria-pressed={mode === "weeks"} onClick={() => setPicked("weeks")}>
            {t("Next {n} weeks", { n: WEEKS })}
          </button>
        </div>
        <button type="button" onClick={onSchedule}>
          {t("Full schedule")}
        </button>
      </header>
      {mode === "day" ? (
        <DayLine {...{ games: today, next, now, onOpen }} />
      ) : (
        <WeekLines {...{ games: ahead, now, onOpen }} />
      )}
    </section>
  );
}

function DayLine({
  games,
  next,
  now,
  onOpen,
}: {
  games: SportsGame[];
  next?: SportsGame;
  now: number;
  onOpen: (game: SportsGame) => void;
}) {
  const t = useT();
  const locale = useUiLanguage();
  const [all, setAll] = useState(false);
  const { ref, width } = useWidth();
  const { from, to } = dayWindow(games, now);
  const at = (ms: number) => ((ms - from) / (to - from)) * width;
  const hours = Math.round((to - from) / HOUR);
  const every = width / hours < 62 ? 2 : 1;
  const place = (list: SportsGame[]) => placeLabels(
    list.map((item) => {
      const sub = `${clock(item.startMs, locale)} · ${standing(item, t) ?? leagueName(item, t)}`;
      const width = 24 + Math.max(titleOf(item, t).length * 8, sub.length * 7.2);
      return { item, x: at(Math.max(item.startMs, from)), width: Math.min(LABEL, width) };
    }),
    width,
  );
  const full = place(games);
  const long = full.some((label) => label.lane >= LANES);
  // A long day first drops what is over, then what does not fit.
  const placed =
    long && !all
      ? place(games.filter((item) => item.state !== "post")).filter((label) => label.lane < LANES)
      : full;
  const lanes = Math.max(1, ...placed.map((label) => label.lane + 1));
  const hour = new Intl.DateTimeFormat(locale, { hour: "numeric" });
  return (
    <div className="sn-day">
      <div className="sn-next">
        {next ? (
          <>
            <small>{standing(next, t) ?? t("Next, {when}", { when: until(next.startMs, now, locale) })}</small>
            <button type="button" onClick={() => onOpen(next)}>
              {titleOf(next, t)}
            </button>
            <p>
              {[clock(next.startMs, locale), leagueName(next, t), channelOf(next)].filter(Boolean).join(" · ")}
            </p>
            <SportsReminderButton game={next} />
          </>
        ) : (
          <>
            <small>{t("Today")}</small>
            <p>{t(games.length ? "Nothing else starts today." : "Nothing with a start time today.")}</p>
          </>
        )}
      </div>
      {/* Time runs from left to right, in every language. */}
      <div className="sn-ruler" dir="ltr" ref={ref} style={{ "--lanes": lanes, "--lane": `${LANE}px` } as CSSProperties}>
        {width > 0 && (
          <>
            {Array.from({ length: hours }, (_, i) => i)
              .filter((i) => i % every === 0)
              .map((i) => (
                <span key={i} className="sn-hour" style={{ left: at(from + i * HOUR) }}>
                  {hour.format(from + i * HOUR)}
                </span>
              ))}
            <span className="sn-gone" style={{ width: at(now) }} aria-hidden="true" />
            {placed.map(({ item, x, lane }) => {
              const start = at(Math.max(item.startMs, from));
              const live = isLiveNow(item);
              return (
                <button
                  key={gameKey(item)}
                  type="button"
                  className="sn-spot"
                  data-state={live ? "live" : item.state}
                  style={{ left: x, "--at": lane, "--run": `${Math.max(0, at(now) - start)}px` } as CSSProperties}
                  onClick={() => onOpen(item)}
                >
                  <i aria-hidden="true" />
                  <strong>{titleOf(item, t)}</strong>
                  <small>
                    {clock(item.startMs, locale)} · {standing(item, t) ?? leagueName(item, t)}
                  </small>
                </button>
              );
            })}
            <span className="sn-now" style={{ left: at(now) }}>
              <time dateTime={new Date(now).toISOString()}>{clock(now, locale)}</time>
            </span>
          </>
        )}
      </div>
      {long && (
        <button type="button" className="sn-more" aria-expanded={all} onClick={() => setAll(!all)}>
          {all ? t("Show less") : t("Show all {n}", { n: games.length })}
        </button>
      )}
    </div>
  );
}

export function WeekLines({
  games,
  now,
  onOpen,
}: {
  games: SportsGame[];
  now: number;
  onOpen: (game: SportsGame) => void;
}) {
  const t = useT();
  const locale = useUiLanguage();
  const [all, setAll] = useState(false);
  const { ref, width } = useWidth();
  const first = localDay(now);
  const days = WEEKS * 7;
  const col = width / days;
  const rows = new Map<string, SportsGame[]>();
  for (const game of [...games].sort((a, b) => a.startMs - b.startMs)) {
    const { start, end } = gameSpan(game);
    if (daysBetween(first, start) >= days || end < first) continue;
    const key = leagueName(game, t);
    rows.set(key, [...(rows.get(key) ?? []), game]);
  }
  const shown = [...rows].slice(0, all ? undefined : ROWS);
  const date = (i: number) => new Date(Date.parse(`${first}T12:00:00Z`) + i * DAY);
  if (!rows.size)
    return <p className="sn-empty">{t("Nothing is scheduled in the next {n} weeks.", { n: WEEKS })}</p>;
  return (
    <div className="sn-weeks" style={{ "--col": `${col}px` } as CSSProperties}>
      <div className="sn-week-days">
        <span />
        <div ref={ref} dir="ltr">
          {Array.from({ length: days }, (_, i) => {
            const day = date(i);
            const weekend = [0, 6].includes(day.getUTCDay());
            return (
              <span key={i} data-weekend={weekend || undefined} data-today={i === 0 || undefined}>
                {(i === 0 || day.getUTCDate() === 1) && (
                  <small>{day.toLocaleDateString(locale, { month: "short", timeZone: "UTC" })}</small>
                )}
                {day.getUTCDate()}
              </span>
            );
          })}
        </div>
      </div>
      {width > 0 &&
        shown.map(([name, list]) => (
          <WeekRow key={name} name={name} games={list} first={first} col={col} days={days} onOpen={onOpen} />
        ))}
      {rows.size > shown.length && (
        <button type="button" className="sn-more" onClick={() => setAll(true)}>
          {t("Show all {n}", { n: rows.size })}
        </button>
      )}
    </div>
  );
}

function WeekRow({
  name,
  games,
  first,
  col,
  days,
  onOpen,
}: {
  name: string;
  games: SportsGame[];
  first: string;
  col: number;
  days: number;
  onOpen: (game: SportsGame) => void;
}) {
  const t = useT();
  let free = 0;
  const bars = games.flatMap((game) => {
    const span = gameSpan(game);
    const from = Math.max(0, daysBetween(first, span.start));
    const to = Math.min(days, daysBetween(first, span.end) + 1);
    // Two events on the same days share the bar of the first; both are in the schedule.
    if (from < free) return [];
    free = to;
    return [{ game, from, to }];
  });
  return (
    <div className="sn-week-row">
      <span>{name}</span>
      <div dir="ltr">
        {bars.map(({ game, from, to }, i) => {
          const room = ((bars[i + 1]?.from ?? days) - from) * col;
          const event = game.source === CALENDAR_SOURCE ? calendarEvent(game.id) : undefined;
          const label = event ? event.city : titleOf(game, t);
          return (
            <button
              key={gameKey(game)}
              type="button"
              className="sn-bar"
              title={`${name} · ${titleOf(game, t)}${event ? ` · ${event.city}` : ""}`}
              style={{ left: from * col, width: Math.max(col, room - 6), "--bar": `${(to - from) * col - 3}px` } as CSSProperties}
              data-major={game.context?.major || undefined}
              onClick={() => onOpen(game)}
            >
              <i aria-hidden="true" />
              <span>{label}</span>
            </button>
          );
        })}
      </div>
    </div>
  );
}
