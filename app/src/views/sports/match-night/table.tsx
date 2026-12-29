import { useState } from "react";
import { useT, useUiLanguage } from "@/lib/i18n";
import type { SportsGame } from "@/lib/sports/espn-types";
import { followsDriver, useDrivers } from "@/lib/sports/followed-drivers";
import { gameKey } from "@/lib/sports/hub-cache";
import { f1Color, sportColors } from "@/lib/sports/known-colors";
import { labelOf } from "@/lib/sports/match-night";
import { fieldColor, paintOf } from "@/lib/sports/team-colors";
import { localDay } from "@/lib/sports/sports-page";
import { daysBetween, isFight } from "@/lib/sports/today-page";
import { GameScene } from "../page/game-scene";
import { resultOf } from "../today/result";
import { leagueName } from "../today/names";
import type { TitleRace } from "../today/use-title-race";
import { Halves, isDuel, labelFor, nameOf, paintsOf, paintVars, sidesOf } from "./parts";

const ROWS = 8;
const MISSED = 6;

/** The drivers' table as bars in the colours of their teams, as long as their points. */
export function TitleBars({ race, hidden }: { race: TitleRace; hidden: boolean }) {
  const t = useT();
  const [all, setAll] = useState(false);
  const [asked, setAsked] = useState(false);
  const drivers = useDrivers();
  if (!race.rows.length) return null;
  const covered = hidden && !asked;
  const lead = race.rows[0].points || 1;
  return (
    <section className="mn-title-race">
      <header>
        <h2>{t(race.over ? "How the title was won" : "Title race")}</h2>
        <p>
          {race.counting
            ? t("Formula 1, if the race ended now")
            : t("Formula 1, {year}", { year: race.year ?? "" })}
        </p>
        {covered && (
          <button type="button" onClick={() => setAsked(true)}>
            {t("Show standings")}
          </button>
        )}
        {!covered && race.rows.length > ROWS && (
          <button type="button" aria-expanded={all} onClick={() => setAll(!all)}>
            {all ? t("Show less") : t("Show all {n}", { n: race.rows.length })}
          </button>
        )}
      </header>
      {!covered && (
        <ol>
          {race.rows.slice(0, all ? undefined : ROWS).map((row) => {
            const { color, ink } = paintOf(
              fieldColor(f1Color(row.team)) ?? sportColors({ league: "F1" })[1],
            );
            return (
              <li key={row.id} data-mine={followsDriver(drivers, row.name) || undefined}>
                <b>{row.place}</b>
                <span>
                  <span
                    style={{
                      width: `max(${(row.points / lead) * 100}%, min(250px, 76%))`,
                      background: color,
                      color: ink,
                    }}
                  >
                    <strong>{row.name}</strong>
                    <small>{row.team}</small>
                  </span>
                </span>
                <em data-move={row.move > 0 ? "up" : row.move < 0 ? "down" : undefined}>
                  {row.move ? `${row.move > 0 ? "▲" : "▼"}${Math.abs(row.move)}` : ""}
                </em>
                <b>{row.points}</b>
              </li>
            );
          })}
        </ol>
      )}
    </section>
  );
}

/** Finished events by name. Each result waits to be asked for. */
export function MissedTiles({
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
  const [shown, setShown] = useState<ReadonlySet<string>>(new Set());
  if (!games.length) return null;
  const day = (game: SportsGame) =>
    new Intl.RelativeTimeFormat(locale, { numeric: "auto" }).format(
      -daysBetween(localDay(game.startMs), localDay(now)),
      "day",
    );
  return (
    <section className="mn-missed">
      <header>
        <h2>{t("While you were away")}</h2>
        <p>{t("Results stay hidden until you ask.")}</p>
      </header>
      <ul>
        {games.slice(0, MISSED).map((game) => {
          const key = gameKey(game);
          const result = resultOf(game);
          const duel = isDuel(game);
          return (
            <li key={key}>
              <button
                type="button"
                className="mn-missed-art"
                dir="ltr"
                aria-label={labelFor(game, t)}
                style={paintVars(paintsOf(game))}
                onClick={() => onOpen(game)}
              >
                <Halves />
                {duel ? (
                  sidesOf(game, t).map((side, i) => {
                    const { text, size } = labelOf(side, isFight(game));
                    return (
                      <strong key={i} data-at={i ? "b" : "a"} data-size={size} dir="auto">
                        {text}
                      </strong>
                    );
                  })
                ) : (
                  <span className="mn-scene">
                    <GameScene game={game} />
                  </span>
                )}
              </button>
              <div>
                <strong>{nameOf(game, t)}</strong>
                <small>
                  {[day(game), leagueName(game, t), game.context?.round]
                    .filter(Boolean)
                    .join(" · ")}
                </small>
                {shown.has(key) ? (
                  <span className="mn-result">{result}</span>
                ) : (
                  result && (
                    <button type="button" onClick={() => setShown(new Set(shown).add(key))}>
                      {t("Show result")}
                    </button>
                  )
                )}
              </div>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
