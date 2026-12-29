import { useT } from "@/lib/i18n";
import { isLiveNow } from "@/lib/sports/front-page";
import { uncovered } from "@/lib/sports/hide-scores";
import { gameKey } from "@/lib/sports/hub-cache";
import { LivePanel } from "./live-panel";
import { FollowMore, Missed, SeasonRounds, TitleTable } from "./lower";
import { SideList } from "./side-list";
import { TimeLine } from "./time-line";
import { useToday, type TodayProps } from "./use-today";
import "./today.css";

const SIDE = 5;

/** The page as Google TV has it. Everywhere else it is drawn by MatchNight. */
export function SportsToday(props: TodayProps) {
  const { esports, group, asks, active, now, onSchedule, onCustomize } = props;
  const t = useT();
  const {
    all,
    lead,
    live,
    on,
    today,
    ahead,
    next,
    eachNext,
    missed,
    race,
    hidden,
    drivers,
    open,
    showsRow,
    setStream,
    dialogs,
  } = useToday(props);
  const leadKey = lead && gameKey(lead);
  return (
    <div className="sn-page">
      {asks && (
        <div className="sn-ask">
          <strong>{t("What do you follow?")}</strong>
          <span>{t("This page is then only about that.")}</span>
          <button type="button" onClick={onCustomize}>
            {t("Choose your sports")}
          </button>
        </div>
      )}
      {lead && (
        <div className="sn-top" data-alone={(!on.length && !eachNext.length) || undefined}>
          <LivePanel
            key={leadKey}
            game={lead}
            match={esports.matchOf(uncovered(lead))}
            now={now}
            title={race}
            hidden={hidden}
            drivers={drivers}
            schedule={all}
            active={active}
            onOpen={open}
            onWatch={(item) => setStream(item.streams[0])}
          />
          {on.length ? (
            <SideList
              title={t(live.length > 1 || !isLiveNow(lead) ? "Also on now" : "On today")}
              games={on}
              limit={SIDE}
              matchOf={(game) => esports.matchOf(uncovered(game))}
              now={now}
              onOpen={open}
            />
          ) : (
            <SideList
              title={t(asks ? "Coming up" : "Next in your sports")}
              games={eachNext}
              limit={SIDE}
              matchOf={(game) => esports.matchOf(uncovered(game))}
              now={now}
              onOpen={open}
            />
          )}
        </div>
      )}
      {showsRow("schedule") && (
        <TimeLine
          today={today}
          ahead={ahead}
          next={next}
          now={now}
          onOpen={open}
          onSchedule={onSchedule}
        />
      )}
      <div className="sn-lower">
        <TitleTable race={race} hidden={hidden} />
        <Missed games={missed} now={now} onOpen={open} />
        {group === "motorsport" && <SeasonRounds race={race} now={now} />}
        <FollowMore
          race={race}
          matches={esports.games.flatMap((game) => esports.matchOf(game) ?? [])}
          hidden={hidden}
          onAll={onCustomize}
        />
      </div>
      {dialogs}
    </div>
  );
}
