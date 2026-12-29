import type { ReactNode } from "react";
import { useUiLanguage } from "@/lib/i18n";
import { SFX } from "@/lib/sfx";
import type { SportsGame } from "@/lib/sports/espn-types";
import { esportsGame } from "@/lib/sports/esports-catalog";
import type { EsportsMatch } from "@/lib/sports/esports-feeds";
import { followsEsportsTeam, toggleFollowedEsportsTeam } from "@/lib/sports/esports-followed-teams";
import { followsDriver, toggleDriver } from "@/lib/sports/followed-drivers";
import { gameKey } from "@/lib/sports/hub-cache";
import { localDay } from "@/lib/sports/sports-page";
import { daysBetween } from "@/lib/sports/today-page";
import { useFollowedEsportsTeams } from "@/views/sports/esports-follow-button";
import { CourseLine } from "@/views/sports/today/course-line";
import { resultOf } from "@/views/sports/today/result";
import { leagueName, titleOf } from "@/views/sports/today/names";
import type { TitleRace } from "@/views/sports/today/use-title-race";
import { useBpT } from "../bp-i18n";
import type { BpRailEntry } from "../bp-rail";
import { BpRowHeader, type BpRowLead } from "../bp-row-header";
import { BP_SPORTS_TRACK } from "./bp-sports-track";
import type { BpSportsSelect } from "./bp-sports-types";
import "./bp-sports-front.css";

/** A line of a list. Each is a rail row of its own, so Up and Down go through the list. */
function Line({
  rowKey,
  title,
  note,
  joined = false,
  children,
}: {
  rowKey: string;
  title?: string;
  note?: string;
  joined?: boolean;
  children: ReactNode;
}) {
  return (
    <section
      data-bp-row
      data-bp-row-key={rowKey}
      aria-label={title}
      className={joined ? "bpsp-line bpsp-joined" : "bpsp-line"}
    >
      {title && (
        <BpRowHeader title={title}>{note && <p className="bpsp-note">{note}</p>}</BpRowHeader>
      )}
      {children}
    </section>
  );
}

export function BpsFootButton({
  id,
  label,
  onPress,
  pressed,
  expanded,
}: {
  id: string;
  label: string;
  onPress: () => void;
  pressed?: boolean;
  expanded?: boolean;
}) {
  return (
    <button
      type="button"
      data-bp-focusable
      data-bp-chip
      data-bp-restore-key={id}
      aria-pressed={pressed}
      aria-expanded={expanded}
      className="bpsp-foot-button"
      onClick={() => {
        SFX.click();
        onPress();
      }}
    >
      {label}
    </button>
  );
}

/** Nobody chose a sport yet, so the page asks, right below the event: above it nobody would see it. */
export function BpSportsAsk({ title, onCustomize }: { title: string; onCustomize: () => void }) {
  const t = useBpT();
  return (
    <Line rowKey="ask" title={title} note={t("This page is then only about that.")}>
      <div className="bpsp-foot-buttons">
        <BpsFootButton id="sports-ask" label={t("Choose your sports")} onPress={onCustomize} />
      </div>
    </Line>
  );
}

const DRIVERS = 8;

/** The drivers' championship: how far everyone is behind the leader. Pressing a driver follows them. */
export function bpSportsTitleEntries({
  race,
  hidden,
  drivers,
  all,
  onShow,
  onAll,
  t,
}: {
  race: TitleRace;
  hidden: boolean;
  drivers: readonly string[];
  all: boolean;
  onShow: () => void;
  onAll: () => void;
  t: (key: string, vars?: Record<string, string | number>) => string;
}): BpRailEntry[] {
  if (!race.rows.length) return [];
  const title = t(race.over ? "How the title was won" : "Title race");
  const note = race.counting
    ? t("Formula 1, if the race ended now")
    : t("Formula 1, {year}", { year: race.year ?? "" });
  if (hidden)
    return [
      {
        key: "title:hidden",
        node: (
          <Line rowKey="title:hidden" title={title} note={note}>
            <div className="bpsp-foot-buttons">
              <BpsFootButton id="sports-title:show" label={t("Show standings")} onPress={onShow} />
            </div>
          </Line>
        ),
      },
    ];
  const rows = all ? race.rows : race.rows.slice(0, DRIVERS);
  const lead = race.rows[0].points || 1;
  const half = Math.ceil(rows.length / 2);
  const more = rows.length < race.rows.length;
  return [
    ...Array.from({ length: half }, (_, i) => ({
      key: `title:${i}`,
      node: (
        <Line
          rowKey={`title:${i}`}
          title={i === 0 ? title : undefined}
          note={note}
          joined={more || i < half - 1}
        >
          <div className="bpsp-line-games">
            {[rows[i], rows[i + half]].filter(Boolean).map((row) => {
              const mine = followsDriver(drivers, row.name);
              return (
                <button
                  key={row.id}
                  type="button"
                  data-bp-focusable
                  data-bp-restore-key={`sports-driver:${row.id}`}
                  aria-pressed={mine}
                  className="bpsp-game bpsp-driver"
                  onClick={() => {
                    SFX.click();
                    toggleDriver(row.name);
                  }}
                >
                  <b>{row.place}</b>
                  <em data-move={row.move > 0 ? "up" : row.move < 0 ? "down" : undefined}>
                    {row.move ? `${row.move > 0 ? "▲" : "▼"}${Math.abs(row.move)}` : ""}
                  </em>
                  <span>
                    <strong>{row.name}</strong>
                    <small>{mine ? `${row.team} · ${t("Following")}` : row.team}</small>
                  </span>
                  <span className="bpsp-points">{row.points}</span>
                  <small className="bpsp-gap">
                    {row.place === 1 ? t("Leader") : `−${lead - row.points}`}
                  </small>
                </button>
              );
            })}
          </div>
        </Line>
      ),
    })),
    ...(more
      ? [
          {
            key: "title:more",
            node: (
              <Line rowKey="title:more">
                <div className="bpsp-foot-buttons">
                  <BpsFootButton
                    id="sports-title:more"
                    label={t("Show all {n}", { n: race.rows.length })}
                    onPress={onAll}
                  />
                </div>
              </Line>
            ),
          },
        ]
      : []),
  ];
}

/** Finished events, by name only. Each result waits to be asked for. */
export function bpSportsMissedEntries({
  title,
  games,
  shown,
  onToggle,
  onSelect,
  now,
}: {
  title: string;
  games: SportsGame[];
  shown: ReadonlySet<string>;
  onToggle: (key: string) => void;
  onSelect: BpSportsSelect;
  now: number;
}): BpRailEntry[] {
  return games.map((game, i) => {
    const key = gameKey(game);
    return {
      key: `missed:${key}`,
      node: (
        <MissedLine
          title={i === 0 ? title : undefined}
          game={game}
          joined={i < games.length - 1}
          shown={shown.has(key)}
          now={now}
          onToggle={() => onToggle(key)}
          onSelect={onSelect}
        />
      ),
    };
  });
}

function MissedLine({
  title,
  game,
  joined,
  shown,
  now,
  onToggle,
  onSelect,
}: {
  title?: string;
  game: SportsGame;
  joined: boolean;
  shown: boolean;
  now: number;
  onToggle: () => void;
  onSelect: BpSportsSelect;
}) {
  const t = useBpT();
  const locale = useUiLanguage();
  const key = gameKey(game);
  const result = resultOf(game);
  const day = new Intl.RelativeTimeFormat(locale, { numeric: "auto" }).format(
    -daysBetween(localDay(game.startMs), localDay(now)),
    "day",
  );
  return (
    <Line
      rowKey={`missed:${key}`}
      title={title}
      note={t("Results stay hidden until you ask.")}
      joined={joined}
    >
      <div className="bpsp-missed">
        <button
          type="button"
          data-bp-focusable
          data-bp-restore-key={`sports-missed:${key}`}
          className="bpsp-game"
          onClick={() => {
            SFX.click();
            onSelect(game);
          }}
        >
          <CourseLine game={game} />
          <span>
            <strong>{titleOf(game, t)}</strong>
            <small>
              {[day[0].toUpperCase() + day.slice(1), leagueName(game, t), game.context?.round]
                .filter(Boolean)
                .join(" · ")}
            </small>
          </span>
        </button>
        {result && (
          <BpsFootButton
            id={`sports-result:${key}`}
            label={shown ? result : t("Show result")}
            pressed={shown}
            onPress={onToggle}
          />
        )}
      </div>
    </Line>
  );
}

function Track({ lead, note, children }: { lead: BpRowLead; note?: string; children: ReactNode }) {
  return (
    <section data-bp-row data-bp-row-key={lead.rowKey} aria-label={lead.title} className="relative">
      <BpRowHeader title={lead.title} lead={lead}>
        {note && <p className="bpsp-note">{note}</p>}
      </BpRowHeader>
      <div data-bp-scroll-x className={BP_SPORTS_TRACK}>
        {children}
      </div>
    </section>
  );
}

/** The season's rounds, each with its own track. */
export function BpSportsRounds({
  title,
  race,
  games,
  now,
  onSelect,
  onDay,
}: {
  title: string;
  race: TitleRace;
  games: SportsGame[];
  now: number;
  onSelect: BpSportsSelect;
  /** Its day in the schedule, for a round the feed does not have yet. */
  onDay: (day: string) => void;
}) {
  const t = useBpT();
  const locale = useUiLanguage();
  const rounds = bpSportsRounds(race, now);
  if (!rounds.length) return null;
  return (
    <Track
      lead={{ rowKey: "rounds", title }}
      note={t("Formula 1, {year}", { year: rounds[0].season })}
    >
      {rounds.map((round) => (
        <button
          key={round.round}
          type="button"
          data-bp-focusable
          data-bp-tile="wide"
          data-bp-restore-key={`sports-round:${round.round}`}
          className="bpsp-round"
          onClick={() => {
            SFX.click();
            const game = games.find(
              (item) =>
                item.league === "F1" &&
                item.state === "pre" &&
                Math.abs(daysBetween(localDay(item.startMs), round.date)) < 4,
            );
            if (game) onSelect(game);
            else onDay(round.date.replace(/-/g, ""));
          }}
        >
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
        </button>
      ))}
    </Track>
  );
}

export const bpSportsRounds = (race: TitleRace, now: number) =>
  race.season.filter((round) => round.date > localDay(now)).slice(0, 8);

/** Who else to follow, a row for each sport, only from the sports someone chose. */
export function bpSportsWhoEntries({
  title,
  race,
  hidden,
  drivers,
  matches,
  onAll,
  t,
}: {
  title: string;
  race: TitleRace;
  /** Scores are hidden, so the names must not stand in the order of the table. */
  hidden: boolean;
  drivers: readonly string[];
  matches: EsportsMatch[];
  onAll: () => void;
  t: (key: string) => string;
}): BpRailEntry[] {
  const note = t("They come first here and are marked in every order.");
  const lead = (key: string, label: string): BpRowLead => ({
    rowKey: key,
    title: `${title}: ${label}`,
    action: t("Choose sports and teams"),
    open: onAll,
  });
  const games = [...new Set(matches.map((match) => match.game))];
  const names = hidden ? [...race.rows].sort((a, b) => a.name.localeCompare(b.name)) : race.rows;
  return [
    ...(names.length
      ? [
          {
            key: "who:F1",
            node: (
              <Track lead={lead("who:F1", "Formula 1")} note={note}>
                {names.map((row) => (
                  <BpsFootButton
                    key={row.id}
                    id={`sports-who:${row.id}`}
                    label={row.name}
                    pressed={followsDriver(drivers, row.name)}
                    onPress={() => toggleDriver(row.name)}
                  />
                ))}
              </Track>
            ),
          },
        ]
      : []),
    ...games.map((game, i) => ({
      key: `who:${game}`,
      node: (
        <WhoTeams
          lead={lead(`who:${game}`, esportsGame(game)?.name ?? game)}
          note={names.length || i ? undefined : note}
          matches={matches.filter((match) => match.game === game)}
        />
      ),
    })),
  ];
}

function WhoTeams({
  lead,
  note,
  matches,
}: {
  lead: BpRowLead;
  note?: string;
  matches: EsportsMatch[];
}) {
  const followed = useFollowedEsportsTeams();
  const teams = [
    ...new Map(
      matches.flatMap((match) => match.teams).map((team) => [team.name, team] as const),
    ).values(),
  ].slice(0, 12);
  return (
    <Track lead={lead} note={note}>
      {teams.map((team) => {
        const ref = {
          game: matches[0].game,
          id: team.id,
          name: team.name,
          logo: team.logo ?? "",
        };
        return (
          <BpsFootButton
            key={team.name}
            id={`sports-who:${matches[0].game}:${team.id}`}
            label={team.name}
            pressed={followsEsportsTeam(followed, ref)}
            onPress={() => toggleFollowedEsportsTeam(ref)}
          />
        );
      })}
    </Track>
  );
}
