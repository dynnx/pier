import type { Ref } from "react";
import { useT } from "@/lib/i18n";
import { isLiveNow } from "@/lib/sports/front-page";
import { uncovered } from "@/lib/sports/hide-scores";
import { gameKey } from "@/lib/sports/hub-cache";
import { isTeamSport } from "@/lib/sports/team-sport";
import { FollowMore, SeasonRounds } from "../today/lower";
import { useToday, type TodayProps } from "../today/use-today";
import { Days } from "./days";
import { Stage } from "./stage";
import { MissedTiles, TitleBars } from "./table";
import { Tiles } from "./tiles";
import "../today/today.css";
import "./match-night.css";

/**
 * The Sports page as a night of matches: the one that counts across the top in the colours of both
 * sides, every other one below it the same way. Google TV keeps SportsToday.
 */
export function MatchNight({
  multiviewRef,
  pickerRef,
  ...props
}: TodayProps & {
  /** Where the Multiview button goes, and where its choice of games opens. */
  multiviewRef: Ref<HTMLSpanElement>;
  pickerRef: Ref<HTMLDivElement>;
}) {
  const { esports, group, teams, asks, active, now, onSchedule, onCustomize } = props;
  const t = useT();
  const view = useToday(props);
  const { lead, live, on, day, ahead, eachNext, race, hidden, drivers, esportsTeams, open } = view;
  const leadKey = lead && gameKey(lead);
  const matchOf = (game: Parameters<typeof uncovered>[0]) => esports.matchOf(uncovered(game));
  const teamsToPick = props.leagues.some(isTeamSport) || esports.games.length > 0;
  const nobody = !asks && teamsToPick && !teams.length && !drivers.length && !esportsTeams.length;
  // Today is what the day line knows; the days after it are what lies ahead.
  const coming = [
    ...new Map(
      [...view.today, ...day.anytime, ...ahead].map((game) => [gameKey(game), game]),
    ).values(),
  ];
  return (
    <div className="mn-page sn-page">
      {(asks || nobody) && (
        <div className="mn-ask">
          <strong>{t(asks ? "What do you follow?" : "Follow a team")}</strong>
          <span>
            {t(
              asks
                ? "This page is then only about that."
                : "Its games and scores then come first here.",
            )}
          </span>
          <button type="button" onClick={onCustomize}>
            {t(asks ? "Choose your sports" : "Choose teams")}
          </button>
        </div>
      )}
      {lead && (
        <Stage
          key={leadKey}
          game={lead}
          match={matchOf(lead)}
          {...{ now, race, drivers, active, multiviewRef }}
          onOpen={open}
          onWatch={(match) => view.setStream(match.streams[0])}
        />
      )}
      {!lead && <span ref={multiviewRef} className="mn-slot" />}
      <div ref={pickerRef} className="mn-picker-slot" />
      <Tiles
        title={
          on.length
            ? t(live.length > 1 || (lead && !isLiveNow(lead)) ? "Also on now" : "On today")
            : t(asks ? "Coming up" : "Next in your sports")
        }
        games={on.length ? on : eachNext}
        {...{ matchOf, race, now }}
        onOpen={open}
      />
      {view.showsRow("schedule") && (
        <Days
          games={coming}
          {...{ ahead, leadKey, now, onSchedule }}
          mine={view.mine}
          onOpen={open}
        />
      )}
      <div className="mn-two">
        <TitleBars race={race} hidden={hidden} />
        <MissedTiles games={view.missed} now={now} onOpen={open} />
      </div>
      <div className="sn-lower">
        {group === "motorsport" && <SeasonRounds race={race} now={now} />}
        <FollowMore
          race={race}
          matches={esports.games.flatMap((game) => esports.matchOf(game) ?? [])}
          hidden={hidden}
          onAll={onCustomize}
        />
      </div>
      {view.dialogs}
    </div>
  );
}
