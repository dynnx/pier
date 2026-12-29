import { useState } from "react";
import { ChevronDown } from "lucide-react";
import { useT, useUiLanguage } from "@/lib/i18n";
import type { SportsGame } from "@/lib/sports/espn-types";
import { isLiveNow } from "@/lib/sports/front-page";
import { gameKey } from "@/lib/sports/hub-cache";
import { sportColors } from "@/lib/sports/known-colors";
import { foldDay, weekDays } from "@/lib/sports/match-night";
import { isUnderWay } from "@/lib/sports/sports-page";
import { isFight } from "@/lib/sports/today-page";
import { channelOf, clock, nickname } from "../page/game-text";
import { SportsReminderButton } from "../reminder-button";
import { leagueName, standing } from "../today/names";
import { WeekLines } from "../today/time-line";
import {
  eventWords,
  Halves,
  isDuel,
  labelFor,
  leftWords,
  paintsOf,
  paintVars,
  scoresOf,
  sidesOf,
} from "./parts";

const WEEKS = 4;
const DOTS = 8;

/** The next seven days as colours, and the games of the one that is picked. */
export function Days({
  games,
  ahead,
  leadKey,
  mine,
  now,
  onOpen,
  onSchedule,
}: {
  games: SportsGame[];
  ahead: SportsGame[];
  /** The game on top, which isn't told twice on its first day. */
  leadKey?: string;
  mine: (game: SportsGame) => boolean;
  now: number;
  onOpen: (game: SportsGame) => void;
  onSchedule: () => void;
}) {
  const t = useT();
  const locale = useUiLanguage();
  // Kept as a date, so a page left open over midnight does not slide to another day.
  const [picked, setPicked] = useState<string>();
  const week = weekDays(games, now);
  const listOf = (day: (typeof week)[number]) =>
    day === week[0] ? day.games.filter((game) => gameKey(game) !== leadKey) : day.games;
  const first = week.find((day) => listOf(day).length);
  // A week without anything shows the weeks after it, when those have something.
  const weeks = picked === "weeks" || (!picked && !first && ahead.length > 0);
  const day = weeks ? undefined : (week.find((item) => item.day === picked) ?? first ?? week[0]);
  return (
    <section className="mn-days" aria-label={t("Schedule")}>
      <div className="mn-week">
        <div role="group" aria-label={t("Schedule")} className="mn-week-days">
          {week.map((item, i) => {
            const date = new Date(`${item.day}T12:00:00Z`);
            const colors = [...new Set(item.games.map((game) => paintsOf(game)[0].color))];
            return (
              <button
                key={item.day}
                type="button"
                aria-pressed={item === day}
                aria-label={`${date.toLocaleDateString(locale, { weekday: "long", month: "long", day: "numeric", timeZone: "UTC" })}, ${item.games.length}`}
                data-none={!item.games.length || undefined}
                onClick={() => setPicked(item.day)}
              >
                <strong>
                  {i ? date.toLocaleDateString(locale, { weekday: "short", timeZone: "UTC" }) : t("Today")}{" "}
                  <span>{new Intl.NumberFormat(locale).format(date.getUTCDate())}</span>
                </strong>
                <span className="mn-dots" aria-hidden="true">
                  {colors.slice(0, DOTS).map((color) => (
                    <i key={color} style={{ background: color }} />
                  ))}
                </span>
              </button>
            );
          })}
        </div>
        <div className="mn-week-more">
          <button type="button" aria-pressed={weeks} onClick={() => setPicked(weeks ? undefined : "weeks")}>
            {t("Next {n} weeks", { n: WEEKS })}
          </button>
          <button type="button" onClick={onSchedule}>
            {t("Full schedule")}
          </button>
        </div>
      </div>
      {day ? (
        <Bars key={day.day} today={day === week[0]} games={listOf(day)} mine={mine} now={now} onOpen={onOpen} />
      ) : (
        <WeekLines games={ahead} now={now} onOpen={onOpen} />
      )}
    </section>
  );
}

function Bars({
  today,
  games,
  mine,
  now,
  onOpen,
}: {
  today: boolean;
  games: SportsGame[];
  mine: (game: SportsGame) => boolean;
  now: number;
  onOpen: (game: SportsGame) => void;
}) {
  const t = useT();
  const locale = useUiLanguage();
  const [wide, setWide] = useState<ReadonlySet<string>>(new Set());
  const { open, folded } = foldDay(games, mine);
  const bar = (game: SportsGame) => (
    <li key={gameKey(game)}>
      <Bar game={game} now={now} onOpen={onOpen} />
    </li>
  );
  if (!games.length)
    return <p className="mn-empty">{t(today ? "Nothing else starts today." : "No events on this day")}</p>;
  return (
    <>
      <ul className="mn-bars">{open.map(bar)}</ul>
      {folded.map(({ league, games: list }) => {
        const shown = wide.has(league);
        const next = list.find((game) => game.state === "pre" && game.dateOnly === undefined);
        return (
          <div key={league} className="mn-fold">
            <button
              type="button"
              aria-expanded={shown}
              onClick={() => {
                const set = new Set(wide);
                if (!set.delete(league)) set.add(league);
                setWide(set);
              }}
            >
              <i style={{ background: sportColors(list[0])[0] }} aria-hidden="true" />
              <strong>{leagueName(list[0], t)}</strong>
              <span>{new Intl.NumberFormat(locale).format(list.length)}</span>
              {next && <small>{clock(next.startMs, locale)}</small>}
              <ChevronDown size={18} aria-hidden="true" />
            </button>
            {shown && <ul className="mn-bars">{list.map(bar)}</ul>}
          </div>
        );
      })}
    </>
  );
}

/** One game: both colours, both names, and the time or the score where they meet. */
function Bar({ game, now, onOpen }: { game: SportsGame; now: number; onOpen: (game: SportsGame) => void }) {
  const t = useT();
  const locale = useUiLanguage();
  const live = isLiveNow(game);
  const duel = isDuel(game);
  const under = isUnderWay(game, now);
  const { name, line } = eventWords(game, t, locale);
  const fight = isFight(game);
  const names = duel
    ? sidesOf(game, t).map((side) => (fight ? side.name : nickname(side)))
    : [name, line];
  const word = standing(game, t);
  const chip = live
    ? duel && !fight
      ? scoresOf(game).join(" – ")
      : game.lap
        ? t("Lap {n}", { n: game.lap })
        : t("Live")
    : (word ?? (under || game.dateOnly !== undefined ? undefined : clock(game.startMs, locale)));
  return (
    <>
      <button
        type="button"
        className="mn-bar"
        data-kind={duel ? "duel" : "event"}
        data-over={game.state === "post" || undefined}
        dir="ltr"
        aria-label={[labelFor(game, t), chip].filter(Boolean).join(", ")}
        style={paintVars(paintsOf(game))}
        onClick={() => onOpen(game)}
      >
        <Halves />
        {names.map((text, i) => (
          <span key={i} data-at={i ? "b" : "a"} data-long={text.length > 18 || undefined} dir="auto">
            {text}
          </span>
        ))}
        {chip && (
          <b data-live={live || undefined} dir="auto">
            {chip}
          </b>
        )}
      </button>
      <div className="mn-caption">
        <span>
          {[
            leagueName(game, t),
            duel ? (game.context?.name && fight ? game.context.name : game.context?.round) : undefined,
            channelOf(game),
          ]
            .filter(Boolean)
            .join(" · ")}
        </span>
        <SportsReminderButton game={game} />
        <span>
          {live
            ? game.lap || game.detail === game.context?.round
              ? ""
              : game.detail
            : under || word || game.state !== "pre" || game.startMs <= now || game.startMs - now > 86_400_000
              ? ""
              : leftWords(game, now, locale)}
        </span>
      </div>
    </>
  );
}
