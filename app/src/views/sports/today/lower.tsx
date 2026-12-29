import { useState } from "react";
import { useT, useUiLanguage } from "@/lib/i18n";
import type { SportsGame } from "@/lib/sports/espn-types";
import type { EsportsMatch } from "@/lib/sports/esports-feeds";
import { followsDriver, toggleDriver, useDrivers } from "@/lib/sports/followed-drivers";
import { followsEsportsTeam, toggleFollowedEsportsTeam } from "@/lib/sports/esports-followed-teams";
import { esportsGame } from "@/lib/sports/esports-catalog";
import { gameKey } from "@/lib/sports/hub-cache";
import { localDay } from "@/lib/sports/sports-page";
import { daysBetween } from "@/lib/sports/today-page";
import { useFollowedEsportsTeams } from "../esports-follow-button";
import { CourseLine } from "./course-line";
import { leagueName, titleOf } from "./names";
import { resultOf } from "./result";
import type { TitleRace } from "./use-title-race";

const ROWS = 8;

/** The drivers' championship as a race: how far everyone is behind the leader. */
export function TitleTable({ race, hidden }: { race: TitleRace; hidden: boolean }) {
  const t = useT();
  const [open, setOpen] = useState(false);
  const [shown, setShown] = useState(false);
  const drivers = useDrivers();
  if (!race.rows.length) return null;
  const lead = race.rows[0].points || 1;
  const covered = hidden && !shown;
  const rows = open ? race.rows : race.rows.slice(0, ROWS);
  return (
    <section className="sn-block sn-title">
      <header>
        <h2>{t(race.over ? "How the title was won" : "Title race")}</h2>
        <p>
          {race.counting
            ? t("Formula 1, if the race ended now")
            : t("Formula 1, {year}", { year: race.year ?? "" })}
        </p>
        {covered && (
          <button type="button" onClick={() => setShown(true)}>
            {t("Show standings")}
          </button>
        )}
      </header>
      {!covered && (
        <ol>
          {rows.map((row) => (
            <li key={row.id} data-mine={followsDriver(drivers, row.name) || undefined}>
              <b>{row.place}</b>
              <em data-move={row.move > 0 ? "up" : row.move < 0 ? "down" : undefined}>
                {row.move ? `${row.move > 0 ? "▲" : "▼"}${Math.abs(row.move)}` : ""}
              </em>
              <span>
                <strong>{row.name}</strong>
                <small>{row.team}</small>
              </span>
              <i aria-hidden="true">
                <i style={{ width: `${((row.points - row.gain) / lead) * 100}%` }} />
                {row.gain > 0 && <i data-gain style={{ width: `${(row.gain / lead) * 100}%` }} />}
              </i>
              <span className="sn-points">{row.points}</span>
              <small className="sn-gap">
                {row.place === 1 ? t("Leader") : `−${lead - row.points}`}
              </small>
            </li>
          ))}
        </ol>
      )}
      {!covered && !open && race.rows.length > ROWS && (
        <button type="button" className="sn-more" onClick={() => setOpen(true)}>
          {t("Show all {n}", { n: race.rows.length })}
        </button>
      )}
    </section>
  );
}

/** Finished events, by name only. Each result waits to be asked for. */
export function Missed({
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
    <section className="sn-block sn-missed">
      <header>
        <h2>{t("While you were away")}</h2>
        <p>{t("Results stay hidden until you ask.")}</p>
      </header>
      <ul>
        {games.slice(0, 6).map((game) => {
          const key = gameKey(game);
          return (
            <li key={key}>
              <CourseLine game={game} />
              <button type="button" className="sn-missed-name" onClick={() => onOpen(game)}>
                <strong>{titleOf(game, t)}</strong>
                <small>
                  {[day(game), leagueName(game, t), game.context?.round]
                    .filter(Boolean)
                    .join(" · ")}
                </small>
              </button>
              {shown.has(key) ? (
                <span className="sn-result">{resultOf(game)}</span>
              ) : !resultOf(game) ? null : (
                <button type="button" onClick={() => setShown(new Set(shown).add(key))}>
                  {t("Show result")}
                </button>
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
}

/** Who else to follow, only from the sports someone chose. */
export function FollowMore({
  race,
  matches,
  hidden,
  onAll,
}: {
  race: TitleRace;
  matches: EsportsMatch[];
  /** Scores are hidden, so the names must not stand in the order of the table. */
  hidden: boolean;
  onAll: () => void;
}) {
  const t = useT();
  const drivers = useDrivers();
  const teams = useFollowedEsportsTeams();
  const games = [...new Set(matches.map((match) => match.game))];
  const groups = [
    ...(race.rows.length
      ? [
          {
            key: "F1",
            label: "Formula 1",
            items: (hidden
              ? [...race.rows].sort((a, b) => a.name.localeCompare(b.name))
              : race.rows
            ).map((row) => ({
              key: row.id,
              name: row.name,
              on: followsDriver(drivers, row.name),
              toggle: () => toggleDriver(row.name),
            })),
          },
        ]
      : []),
    ...games.map((game) => ({
      key: game,
      label: esportsGame(game)?.name ?? game,
      items: [
        ...new Map(
          matches
            .filter((match) => match.game === game)
            .flatMap((match) => match.teams)
            .map((team) => [team.name, team]),
        ).values(),
      ]
        .slice(0, 8)
        .map((team) => {
          const ref = { game, id: team.id, name: team.name, logo: team.logo ?? "" };
          return {
            key: team.name,
            name: team.name,
            on: followsEsportsTeam(teams, ref),
            toggle: () => toggleFollowedEsportsTeam(ref),
          };
        }),
    })),
  ].filter((group) => group.items.length);
  if (!groups.length) return null;
  return (
    <section className="sn-block sn-follow">
      <header>
        <h2>{t("Who you follow")}</h2>
        <p>{t("They come first here and are marked in every order.")}</p>
        <button type="button" onClick={onAll}>
          {t("Choose sports and teams")}
        </button>
      </header>
      <dl>
        {groups.map((group) => (
          <div key={group.key}>
            <dt>{group.label}</dt>
            <dd>
              {group.items.map((item) => (
                <button key={item.key} type="button" aria-pressed={item.on} onClick={item.toggle}>
                  {item.name}
                </button>
              ))}
            </dd>
          </div>
        ))}
      </dl>
    </section>
  );
}

/** The season's rounds, each with its own track. */
export function SeasonRounds({ race, now }: { race: TitleRace; now: number }) {
  const t = useT();
  const locale = useUiLanguage();
  const today = localDay(now);
  const rounds = race.season.filter((round) => round.date > today).slice(0, 8);
  if (!rounds.length) return null;
  return (
    <section className="sn-block sn-rounds">
      <header>
        <h2>{t("Next rounds")}</h2>
        <p>{t("Formula 1, {year}", { year: rounds[0].season })}</p>
      </header>
      <ul>
        {rounds.map((round) => (
          <li key={round.round}>
            <CourseLine
              game={{
                league: "F1",
                context: {
                  id: "",
                  name: "",
                  round: "",
                  draw: "",
                  major: false,
                  venue: round.Circuit.circuitName,
                },
              }}
            />
            <strong>{round.Circuit.Location.locality}</strong>
            <small>
              {new Date(`${round.date}T12:00Z`).toLocaleDateString(locale, {
                month: "short",
                day: "numeric",
                timeZone: "UTC",
              })}
            </small>
          </li>
        ))}
      </ul>
    </section>
  );
}
