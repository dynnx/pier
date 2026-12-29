import { Suspense, useState, type Ref } from "react";
import { useT, useUiLanguage } from "@/lib/i18n";
import { getLeagueLabel } from "@/lib/sports/espn";
import type { SportsGame } from "@/lib/sports/espn-types";
import {
  lastResult,
  leagueOf,
  nextFixture,
  recentForm,
  type FavouriteTeam,
} from "@/lib/sports/favourites";
import type { TeamIdentity } from "@/lib/sports/team-profile";
import { EventLogo } from "../hub-cards";
import { TeamProfileDialog, TeamProfileLink } from "../team-profile-link";
import { useTeamGames } from "../team-games";
import { paintStyle } from "./game-scene";
import { SectionHead } from "./section-head";
import { OUTCOME_WORD, teamCardPaint, teamGameText, useTeamSummary } from "./team-card-data";

const LIMIT = 8;
const MAX = 16;
const LETTER = { win: "W", draw: "D", loss: "L" } as const;

/** Each followed team in its own color: where it stands, what comes next and how it last did. */
export function TeamCards({
  teams,
  board,
  offline,
  onOpen,
  onCustomize,
  editRef,
}: {
  teams: FavouriteTeam[];
  board: SportsGame[];
  /** Some schedules did not arrive, so an empty card does not mean there are no games. */
  offline: boolean;
  onOpen: (game: SportsGame) => void;
  onCustomize: () => void;
  editRef?: Ref<HTMLButtonElement>;
}) {
  const t = useT();
  const [all, setAll] = useState(false);
  // Held here, not in the card: unfollowing from the profile takes the card away.
  const [profile, setProfile] = useState<TeamIdentity | null>(null);
  const capped = teams.slice(0, MAX);
  const shown = all ? capped : capped.slice(0, LIMIT);
  return (
    <>
      <section className="spg-section">
        <SectionHead
          title={t("Your teams")}
          action={t("Edit")}
          onAction={onCustomize}
          actionRef={editRef}
        />
        <ul className="spg-teams">
          {shown.map((team) => (
            <TeamCard
              key={`${team.leagueKey}:${team.id}`}
              team={team}
              board={board}
              offline={offline}
              onOpen={onOpen}
              onProfile={setProfile}
            />
          ))}
        </ul>
        {shown.length < capped.length && (
          <div className="spg-day-foot">
            <button type="button" onClick={() => setAll(true)}>
              {t("Show all {n}", { n: capped.length })}
            </button>
          </div>
        )}
      </section>
      {profile && (
        <Suspense fallback={null}>
          <TeamProfileDialog team={profile} onClose={() => setProfile(null)} />
        </Suspense>
      )}
    </>
  );
}

function TeamCard({
  team,
  board,
  offline,
  onOpen,
  onProfile,
}: {
  team: FavouriteTeam;
  board: SportsGame[];
  offline: boolean;
  onOpen: (game: SportsGame) => void;
  onProfile: (team: TeamIdentity) => void;
}) {
  const t = useT();
  const league = leagueOf(team.leagueKey);
  const { games, loading } = useTeamGames(team, board);
  const line = useTeamSummary(team);
  const next = nextFixture(games);
  const last = lastResult(games);
  const form = recentForm(games, team);
  const standing = [line?.record, line?.standing].filter(Boolean).join(" · ");
  return (
    <li className="spg-team" style={paintStyle(teamCardPaint(team, games, line))}>
      <TeamProfileLink
        className="spg-team-name"
        onOpen={onProfile}
        team={{
          id: team.id,
          name: team.name,
          logo: team.logo,
          league: league?.tag ?? team.leagueKey,
        }}
      >
        <EventLogo
          side={{ ...team, score: "", winner: false }}
          fallback={league?.logo}
          sport={team.group}
        />
        <span>
          <strong>{team.name}</strong>
          <small>{standing || (league ? getLeagueLabel(league) : "")}</small>
        </span>
      </TeamProfileLink>
      <div className="spg-team-games">
        <span>
          {next && <TeamGame game={next} team={team} onOpen={onOpen} />}
          {last && <TeamGame game={last} team={team} onOpen={onOpen} />}
          {!next && !last && (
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
          <span
            className="spg-form"
            role="img"
            aria-label={`${t("Recent form")}: ${form.map((outcome) => t(OUTCOME_WORD[outcome])).join(", ")}`}
          >
            {form.map((outcome, i) => (
              <i key={i} aria-hidden="true">
                {t(LETTER[outcome])}
              </i>
            ))}
          </span>
        )}
      </div>
    </li>
  );
}

function TeamGame({
  game,
  team,
  onOpen,
}: {
  game: SportsGame;
  team: FavouriteTeam;
  onOpen: (game: SportsGame) => void;
}) {
  const t = useT();
  const locale = useUiLanguage();
  return (
    <button type="button" onClick={() => onOpen(game)}>
      {teamGameText(game, team, t, locale)}
    </button>
  );
}
