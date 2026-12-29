import type { ReactNode } from "react";
import { useUiLanguage } from "@/lib/i18n";
import { CALENDAR_SOURCE, calendarEvent, calendarEvents } from "@/lib/sports/calendar-sports";
import type { SportsGame } from "@/lib/sports/espn-types";
import { followsDriver } from "@/lib/sports/followed-drivers";
import { isLiveNow } from "@/lib/sports/front-page";
import { uncovered } from "@/lib/sports/hide-scores";
import { gameKey } from "@/lib/sports/hub-cache";
import { samePerson } from "@/lib/sports/person-name";
import { isUnderWay, localDay } from "@/lib/sports/sports-page";
import { clock } from "@/views/sports/page/game-text";
import { titleOf } from "@/views/sports/today/names";
import type { TitleRace } from "@/views/sports/today/use-title-race";
import type { BpSportsT } from "./bp-sports-rows";

const LINES = 8;

type Line = { key: string; place?: number; name: string; note?: string; mine?: boolean };

/**
 * What else belongs to the event on top, to read and not to press: the running order, the standings, the
 * programme, or its next dates. The same as beside the panel of views/sports/today/live-panel.tsx.
 */
export function bpSportsAside({
  game,
  games,
  now,
  race,
  raceHidden,
  drivers,
  locale,
  t,
}: {
  game: SportsGame;
  games: readonly SportsGame[];
  now: number;
  race: TitleRace;
  raceHidden: boolean;
  drivers: readonly string[];
  locale: string;
  t: BpSportsT;
}): { title: string; lines: Line[] } | null {
  const live = isLiveNow(game);
  if (live && game.field?.length) {
    const all = game.field.map((side, i) => ({ side, i }));
    const mine = all
      .filter(({ side, i }) => i >= LINES && followsDriver(drivers, side.name))
      .slice(0, 2);
    return {
      title: t("Running order"),
      lines: [...all.slice(0, LINES - mine.length), ...mine].map(({ side, i }) => ({
        key: side.id || side.name,
        place: i + 1,
        name: side.name,
        note:
          game.league === "F1"
            ? race.rows.find((row) => samePerson(row.name, side.name))?.team
            : undefined,
        mine: followsDriver(drivers, side.name),
      })),
    };
  }
  if (live && uncovered(game).field?.length)
    return { title: t("Running order"), lines: [{ key: "hidden", name: t("Order hidden") }] };
  const under = !live && isUnderWay(game, now);
  if (!live && !under && game.league === "F1" && race.rows.length && !raceHidden)
    return {
      title: t("{year} standings", { year: race.year ?? "" }),
      lines: race.rows.slice(0, LINES).map((row) => ({
        key: row.id,
        place: row.place,
        name: row.name,
        note: String(row.points),
        mine: followsDriver(drivers, row.name),
      })),
    };
  const event = game.source === CALENDAR_SOURCE ? calendarEvent(game.id) : undefined;
  if (event) {
    const races = event.races.split(/,\s*/).filter(Boolean);
    const lines = races.length
      ? races.map((name) => ({ key: name, name: name[0].toUpperCase() + name.slice(1) }))
      : calendarEvents(event.discipline)
          .filter((item) => item.start > event.start && item.junior === event.junior)
          .map((item) => ({
            key: item.id,
            name: item.city,
            note: new Intl.DateTimeFormat(locale, {
              month: "short",
              day: "numeric",
              timeZone: "UTC",
            }).formatRange(new Date(`${item.start}T12:00Z`), new Date(`${item.end}T12:00Z`)),
          }));
    return lines.length
      ? {
          title: t(races.length ? "On the programme" : "Later this season"),
          lines: lines.slice(0, LINES),
        }
      : null;
  }
  const same = games
    .filter(
      (item) =>
        item.league === game.league && gameKey(item) !== gameKey(game) && item.state === "pre",
    )
    .sort((a, b) => a.startMs - b.startMs)
    .slice(0, 6);
  if (!same.length) return null;
  return {
    title: t("Also coming up"),
    lines: same.map((item) => ({
      key: gameKey(item),
      name: titleOf(item, t),
      note:
        !item.dateOnly && localDay(item.startMs) === localDay(now)
          ? clock(item.startMs, locale)
          : new Date(item.startMs).toLocaleDateString(locale, { month: "short", day: "numeric" }),
    })),
  };
}

export function BpSportsAside({ title, lines }: { title: string; lines: Line[] }): ReactNode {
  return (
    <aside className="bpsp-aside">
      <h3>{title}</h3>
      <ul>
        {lines.map((line) => (
          <li key={line.key} data-mine={line.mine || undefined}>
            {line.place !== undefined && <b>{line.place}</b>}
            <strong dir="auto">{line.name}</strong>
            {line.note && <span>{line.note}</span>}
          </li>
        ))}
      </ul>
    </aside>
  );
}

export function useBpSportsAside(
  input: Omit<Parameters<typeof bpSportsAside>[0], "locale" | "game"> & { game?: SportsGame },
): ReactNode {
  const locale = useUiLanguage();
  const { game } = input;
  const found = game && bpSportsAside({ ...input, game, locale });
  return found ? <BpSportsAside {...found} /> : undefined;
}
