import { useUiLanguage } from "@/lib/i18n";
import { SFX } from "@/lib/sfx";
import { getGroupLabel, getLeagueLabel } from "@/lib/sports/espn";
import type { SportsGame } from "@/lib/sports/espn-types";
import {
  lastResult,
  leagueOf,
  nextFixture,
  recentForm,
  toggleFavouriteTeam,
  type FavouriteTeam,
} from "@/lib/sports/favourites";
import { teamPaint } from "@/lib/sports/team-colors";
import { paintStyle } from "@/views/sports/page/game-scene";
import { SPORTS_TO_EXPLORE } from "@/views/sports/page/sports-to-explore";
import {
  OUTCOME_WORD,
  teamCardPaint,
  teamGameText,
  useTeamSummary,
} from "@/views/sports/page/team-card-data";
import { useTeamsToFollow } from "@/views/sports/page/teams-to-follow";
import { SportsHeroScenery } from "@/views/sports/sports-hero-scenery";
import { useTeamGames } from "@/views/sports/team-games";
import { useBpT } from "../bp-i18n";
import { BpRowHeader, type BpRowLead } from "../bp-row-header";
import { BpSportsMark } from "./bp-sports-mark";
import { BP_SPORTS_TRACK } from "./bp-sports-track";
import "./bp-sports-front.css";

const LETTER = { win: "W", draw: "D", loss: "L" } as const;

function Row({
  lead,
  note,
  children,
}: {
  lead: BpRowLead;
  note?: string;
  children: React.ReactNode;
}) {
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

/** Each followed team in its own color: where it stands, what comes next and how it last did. */
export function BpSportsTeamCards({
  title,
  teams,
  board,
  offline,
  onTeam,
  onCustomize,
}: {
  title: string;
  teams: FavouriteTeam[];
  board: SportsGame[];
  /** Some schedules did not arrive, so an empty card does not mean there are no games. */
  offline: boolean;
  onTeam: (team: FavouriteTeam) => void;
  onCustomize: () => void;
}) {
  const t = useBpT();
  return (
    <Row lead={{ rowKey: "team-cards", title, action: t("Edit"), open: onCustomize }}>
      {teams.slice(0, 16).map((team) => (
        <TeamCard
          key={`${team.leagueKey}:${team.id}`}
          team={team}
          board={board}
          offline={offline}
          onPress={() => onTeam(team)}
        />
      ))}
    </Row>
  );
}

function TeamCard({
  team,
  board,
  offline,
  onPress,
}: {
  team: FavouriteTeam;
  board: SportsGame[];
  offline: boolean;
  onPress: () => void;
}) {
  const t = useBpT();
  const locale = useUiLanguage();
  const league = leagueOf(team.leagueKey);
  const { games, loading } = useTeamGames(team, board);
  const line = useTeamSummary(team);
  const shown = [nextFixture(games), lastResult(games)].filter(
    (game): game is SportsGame => !!game,
  );
  const form = recentForm(games, team);
  const standing = [line?.record, line?.standing].filter(Boolean).join(" · ");
  return (
    <button
      type="button"
      data-bp-focusable
      data-bp-tile="wide"
      data-bp-restore-key={`sports-team:${team.leagueKey}:${team.id}`}
      className="bpsp-team"
      style={paintStyle(teamCardPaint(team, games, line))}
      onClick={() => {
        SFX.click();
        onPress();
      }}
    >
      <span className="bpsp-team-name">
        <BpSportsMark
          side={team}
          fallback={league?.logo}
          sport={team.group}
          size="5.4vh"
          tone="bare"
        />
        <span>
          <strong>{team.name}</strong>
          <small>{standing || (league ? getLeagueLabel(league) : "")}</small>
        </span>
      </span>
      <span className="bpsp-team-games">
        <span>
          {shown.map((game, i) => (
            <span key={i}>{teamGameText(game, team, t, locale)}</span>
          ))}
          {!shown.length && (
            <span role="status">
              {t(
                loading
                  ? "Loading…"
                  : offline
                    ? "Match schedules could not be loaded."
                    : "No fixtures scheduled",
              )}
            </span>
          )}
        </span>
        {form.length > 0 && (
          <b
            role="img"
            aria-label={`${t("Recent form")}: ${form.map((outcome) => t(OUTCOME_WORD[outcome])).join(", ")}`}
          >
            {form.map((outcome) => t(LETTER[outcome])).join(" ")}
          </b>
        )}
      </span>
    </button>
  );
}

/** Teams to start with, for someone who follows none. */
export function BpSportsFollowTeams({
  title,
  group,
  leagues,
  active,
  onCustomize,
  onFollowed,
}: {
  title: string;
  group: string;
  /** Only teams of these, the sports someone chose. */
  leagues: readonly string[];
  active: boolean;
  onCustomize: () => void;
  /** The tiles give way to the team's own card, which has this restore key. */
  onFollowed: (restoreKey: string) => void;
}) {
  const t = useBpT();
  const teams = useTeamsToFollow(group, active, leagues);
  if (!teams.length)
    return (
      <Row lead={{ rowKey: "follow", title: t("Your teams") }}>
        <button
          type="button"
          data-bp-focusable
          data-bp-tile="wide"
          data-bp-restore-key="sports-follow:choose"
          className="bpsp-follow bpsp-choose"
          onClick={() => {
            SFX.click();
            onCustomize();
          }}
        >
          <strong>{t("Choose teams")}</strong>
          <small>{t("Follow a team to see its games here.")}</small>
        </button>
      </Row>
    );
  return (
    <Row
      lead={{ rowKey: "follow", title, action: t("All teams"), open: onCustomize }}
      note={t("Its games and scores then come first here.")}
    >
      {teams.map((team) => {
        const league = leagueOf(team.leagueKey);
        const paint = teamPaint(team.color, team.altColor);
        return (
          <button
            key={`${team.leagueKey}:${team.id}`}
            type="button"
            data-bp-focusable
            data-bp-tile="wide"
            data-bp-restore-key={`sports-team:${team.leagueKey}:${team.id}`}
            className="bpsp-follow"
            style={paint ? paintStyle(paint) : undefined}
            onClick={() => {
              SFX.click();
              const { id, leagueKey, group: sport, name, abbr, logo } = team;
              toggleFavouriteTeam({ id, leagueKey, group: sport, name, abbr, logo });
              onFollowed(`sports-team:${leagueKey}:${id}`);
            }}
          >
            <span className="bpsp-follow-name">
              <BpSportsMark
                side={team}
                fallback={league?.logo}
                sport={team.group}
                size="1.5em"
                tone="bare"
              />
              <strong>{team.shortName || team.name}</strong>
            </span>
            <small>
              <span>{league ? getLeagueLabel(league) : ""}</span>
              <span>{t("Follow")}</span>
            </small>
          </button>
        );
      })}
    </Row>
  );
}

/** Somewhere to go on a day without a game. */
export function BpSportsExploreRow({
  title,
  onSport,
  onAll,
}: {
  title: string;
  onSport: (group: string) => void;
  onAll: () => void;
}) {
  const t = useBpT();
  return (
    <Row lead={{ rowKey: "explore", title, action: t("All sports"), open: onAll }}>
      {SPORTS_TO_EXPLORE.map((group) => (
        <button
          key={group.key}
          type="button"
          data-bp-focusable
          data-bp-tile="wide"
          data-bp-restore-key={`sports-explore:${group.key}`}
          className="bpsp-sport"
          onClick={() => {
            SFX.click();
            onSport(group.key);
          }}
        >
          <span className="spg-scene" aria-hidden>
            <SportsHeroScenery sport={group.key} priority={false} />
          </span>
          <span>{getGroupLabel(group)}</span>
        </button>
      ))}
    </Row>
  );
}
