import { type CSSProperties, useState } from "react";
import { useT, useUiLanguage } from "@/lib/i18n";
import type { SportsGame } from "@/lib/sports/espn-types";
import type { EsportsMatch } from "@/lib/sports/esports-feeds";
import { isLiveNow } from "@/lib/sports/front-page";
import { gameKey } from "@/lib/sports/hub-cache";
import { f1Color, sportColors } from "@/lib/sports/known-colors";
import { labelOf, rowPaint, scoreSize } from "@/lib/sports/match-night";
import { samePerson } from "@/lib/sports/person-name";
import { isFight } from "@/lib/sports/today-page";
import { GameScene } from "../page/game-scene";
import { shortLeague } from "../today/names";
import type { TitleRace } from "../today/use-title-race";
import {
  eventWords,
  Halves,
  isDuel,
  labelFor,
  paintsOf,
  paintVars,
  pushOf,
  scoresOf,
  sidesOf,
  useStand,
} from "./parts";

const ROW = 4;

/** What else is on, or what comes next in each sport: a row of small scoreboards. */
export function Tiles({
  title,
  games,
  matchOf,
  race,
  now,
  onOpen,
}: {
  title: string;
  games: SportsGame[];
  matchOf: (game: SportsGame) => EsportsMatch | undefined;
  race: TitleRace;
  now: number;
  onOpen: (game: SportsGame) => void;
}) {
  const t = useT();
  const [all, setAll] = useState(false);
  if (!games.length) return null;
  const shown = all ? games : games.slice(0, ROW);
  return (
    <section className="mn-tiles">
      <header>
        <h2>{title}</h2>
        {games.length > ROW && (
          <button type="button" aria-expanded={all} onClick={() => setAll(!all)}>
            {all ? t("Show less") : t("Show all {n}", { n: games.length })}
          </button>
        )}
      </header>
      <ul data-n={Math.min(ROW, shown.length)}>
        {shown.map((game) => (
          <li key={gameKey(game)}>
            <Tile {...{ game, match: matchOf(game), race, now, onOpen }} />
          </li>
        ))}
      </ul>
    </section>
  );
}

function Tile({
  game,
  match,
  race,
  now,
  onOpen,
}: {
  game: SportsGame;
  match?: EsportsMatch;
  race: TitleRace;
  now: number;
  onOpen: (game: SportsGame) => void;
}) {
  const t = useT();
  const locale = useUiLanguage();
  const stand = useStand();
  const live = isLiveNow(game);
  const top = (
    <span className="mn-tile-top">
      {live && <span className="mn-live">{t("Live")}</span>}
      <span dir="auto">{shortLeague(game, t)}</span>
    </span>
  );
  const kills = match?.game === "dota2" && live ? ` · ${t("Kills")}` : "";
  const foot = <span className="mn-tile-foot" dir="auto">{`${stand(game, now, match)}${kills}`}</span>;
  const button = {
    type: "button" as const,
    className: "mn-tile",
    dir: "ltr" as const,
    "aria-label": `${labelFor(game, t)}, ${stand(game, now, match)}`,
    onClick: () => onOpen(game),
  };
  if (isDuel(game)) {
    const scores = scoresOf(game);
    const fight = isFight(game);
    const scored = live && !fight;
    return (
      <button
        {...button}
        aria-label={scored ? `${button["aria-label"]}, ${scores.join(" – ")}` : button["aria-label"]}
        data-kind="duel"
        style={paintVars(paintsOf(game), pushOf(game))}
      >
        <Halves />
        {top}
        {sidesOf(game, t).map((side, i) => {
          const { text, size } = labelOf(side, fight);
          return (
            <span key={i} className="mn-tile-side" data-at={i ? "b" : "a"} data-size={size}>
              <strong dir="auto">{text}</strong>
              {scored && <b data-size={scoreSize(...scores)}>{scores[i]}</b>}
            </span>
          );
        })}
        {foot}
      </button>
    );
  }
  if (live && game.field?.length) {
    const top3 = game.field.slice(0, 3);
    const teamOf = (name: string) => race.rows.find((row) => samePerson(row.name, name))?.team;
    const paints = rowPaint(
      top3.map((side) => (game.league === "F1" ? f1Color(teamOf(side.name)) : undefined) ?? side.color),
      sportColors(game)[0],
    );
    return (
      <button {...button} data-kind="race" style={paintVars([paints[0], paints.at(-1)!])}>
        <span className="mn-tile-strips" data-n={top3.length}>
          {top3.map((side, i) => (
            <span key={side.id || side.name} style={{ background: paints[i].color, color: paints[i].ink }}>
              <b>{i + 1}</b>
              <em style={{ "--len": labelOf(side, true).text.length } as CSSProperties}>{labelOf(side, true).text}</em>
            </span>
          ))}
        </span>
        {top}
        {foot}
      </button>
    );
  }
  const { name } = eventWords(game, t, locale);
  return (
    <button {...button} data-kind="event" style={paintVars(paintsOf(game))}>
      <Halves />
      <span className="mn-scene">
        <GameScene game={game} />
      </span>
      {top}
      <strong className="mn-tile-name" data-long={name.length > 18 || undefined} dir="auto">
        {name}
      </strong>
      {foot}
    </button>
  );
}
