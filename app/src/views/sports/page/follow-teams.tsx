import { useT } from "@/lib/i18n";
import { getLeagueLabel } from "@/lib/sports/espn";
import { leagueOf, toggleFavouriteTeam } from "@/lib/sports/favourites";
import { teamPaint } from "@/lib/sports/team-colors";
import { EventLogo } from "../hub-cards";
import { paintStyle } from "./game-scene";
import { SectionHead } from "./section-head";
import { useTeamsToFollow } from "./teams-to-follow";

export function FollowTeams({
  group,
  leagues,
  active,
  onCustomize,
  onFollowed,
}: {
  /** The sport being looked at, or "all". */
  group: string;
  /** The chosen leagues. Nobody is offered a team from another one. */
  leagues: readonly string[];
  active: boolean;
  onCustomize: () => void;
  onFollowed: () => void;
}) {
  const t = useT();
  const shown = useTeamsToFollow(group, active, leagues);
  if (!shown.length)
    return (
      <section className="spg-section">
        <SectionHead title={t("Your teams")} />
        <p className="spg-quiet">
          {t("Follow a team to see its games here.")}
          <button type="button" className="sh-button" onClick={onCustomize}>
            {t("Choose teams")}
          </button>
        </p>
      </section>
    );
  return (
    <section className="spg-section">
      <SectionHead
        title={t("Follow a team")}
        note={t("Its games and scores then come first here.")}
        action={t("All teams")}
        onAction={onCustomize}
      />
      <ul className="spg-eight">
        {shown.map((team) => {
          const league = leagueOf(team.leagueKey);
          const paint = teamPaint(team.color, team.altColor);
          return (
            <li key={`${team.leagueKey}:${team.id}`}>
              <button
                type="button"
                className="spg-follow"
                style={paint ? paintStyle(paint) : undefined}
                onClick={() => {
                  const { id, leagueKey, group: sport, name, abbr, logo } = team;
                  toggleFavouriteTeam({ id, leagueKey, group: sport, name, abbr, logo });
                  onFollowed();
                }}
              >
                <span className="spg-follow-name">
                  <EventLogo
                    side={{ ...team, score: "", winner: false }}
                    fallback={league?.logo}
                    sport={team.group}
                  />
                  <strong>{team.shortName || team.name}</strong>
                </span>
                <small>
                  <span>{league ? getLeagueLabel(league) : ""}</span>
                  <span>{t("Follow")}</span>
                </small>
              </button>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
