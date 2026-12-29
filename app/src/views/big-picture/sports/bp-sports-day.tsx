import type { SportsGame, SportsSide } from "@/lib/sports/espn-types";
import { useUiLanguage } from "@/lib/i18n";
import { SFX } from "@/lib/sfx";
import { isDelayed } from "@/lib/sports/event-status";
import { gameKey } from "@/lib/sports/hub-cache";
import { hubLeague } from "@/lib/sports/hub-data";
import { CALENDAR_SOURCE, calendarEvent } from "@/lib/sports/calendar-sports";
import { eventDays, isEvent } from "@/lib/sports/sports-page";
import { pairPaint } from "@/lib/sports/team-colors";
import { GameScene } from "@/views/sports/page/game-scene";
import { channelOf, clock, finishedText, nickname, scoreText } from "@/views/sports/page/game-text";
import { CourseLine } from "@/views/sports/today/course-line";
import { isEsports, leagueName, titleOf } from "@/views/sports/today/names";
import { useBpT } from "../bp-i18n";
import type { BpRailEntry } from "../bp-rail";
import { BpRowHeader } from "../bp-row-header";
import { BpSportsMark } from "./bp-sports-mark";
import { BpsFootButton } from "./bp-sports-lower";
import { WEEKS_AHEAD } from "./bp-sports-rows";
import type { BpSportsRowModel, BpSportsSelect, BpSportsWeek } from "./bp-sports-types";
import "./bp-sports-front.css";

const LIMIT = 10;
/** Sports in the view of the next weeks, and dates of one sport. */
const WEEK_ROWS = 9;
const WEEK_DATES = 24;

/** Two games to a line, and each line a rail row, so Up and Down go through the list. */
const pairs = (games: SportsGame[]) =>
  Array.from({ length: Math.ceil(games.length / 2) }, (_, i) => games.slice(i * 2, i * 2 + 2));

export type BpSportsDayOpen = { view?: "day" | "weeks"; all: boolean; finished: boolean };

/** What today still brings and what is over, or the next weeks with a line for each sport. */
export function bpSportsDayEntries(
  row: BpSportsRowModel,
  open: BpSportsDayOpen,
  onOpenChange: (next: BpSportsDayOpen) => void,
  onSelect: BpSportsSelect,
  onSchedule: () => void,
): BpRailEntry[] {
  const finished = row.finished ?? [];
  const weeks = row.weeks ?? [];
  const view = open.view ?? (row.games.length || !weeks.length ? "day" : "weeks");
  const head = {
    key: "later-view",
    node: (
      <BpSportsDayView
        title={row.title}
        view={view}
        onView={(next) => onOpenChange({ view: next, all: false, finished: false })}
        onSchedule={onSchedule}
      />
    ),
  };
  if (view === "weeks") {
    const shown = open.all ? weeks : weeks.slice(0, WEEK_ROWS);
    const more = shown.length < weeks.length;
    return [
      head,
      ...shown.map((week, i) => ({
        key: `week:${week.title}`,
        node: (
          <BpSportsWeekLine week={week} joined={more || i < shown.length - 1} onSelect={onSelect} />
        ),
      })),
      ...(more
        ? [
            {
              key: "later-foot",
              node: (
                <BpSportsDayFoot
                  more={weeks.length}
                  finished={0}
                  finishedOpen={false}
                  joined={false}
                  onMore={() => onOpenChange({ ...open, all: true })}
                  onFinished={() => {}}
                />
              ),
            },
          ]
        : []),
    ];
  }
  const games = open.all || row.games.length <= LIMIT + 2 ? row.games : row.games.slice(0, LIMIT);
  const more = games.length < row.games.length ? row.games.length : 0;
  const foot = more > 0 || finished.length > 0;
  const lines = (list: SportsGame[], key: string, last: boolean) =>
    pairs(list).map((pair, i, all) => ({
      key: `${key}:${i}`,
      node: (
        <BpSportsDayLine
          rowKey={`${key}:${i}`}
          games={pair}
          joined={!last || i < all.length - 1}
          onSelect={onSelect}
        />
      ),
    }));
  return [
    head,
    ...lines(games, "later", !foot),
    ...(foot
      ? [
          {
            key: "later-foot",
            node: (
              <BpSportsDayFoot
                more={more}
                finished={finished.length}
                finishedOpen={open.finished}
                joined={open.finished && finished.length > 0}
                onMore={() => onOpenChange({ ...open, all: true })}
                onFinished={() => onOpenChange({ ...open, finished: !open.finished })}
              />
            ),
          },
        ]
      : []),
    ...(open.finished ? lines(finished, "finished", true) : []),
  ];
}

/** Today by the hour, or the next weeks by the day. */
function BpSportsDayView({
  title,
  view,
  onView,
  onSchedule,
}: {
  title: string;
  view: "day" | "weeks";
  onView: (view: "day" | "weeks") => void;
  onSchedule: () => void;
}) {
  const t = useBpT();
  return (
    <section
      data-bp-row
      data-bp-row-key="later-view"
      aria-label={title}
      className="bpsp-line bpsp-joined"
    >
      <BpRowHeader title={title} />
      <div className="bpsp-foot-buttons">
        <BpsFootButton
          id="sports-day:day"
          label={t("Today")}
          pressed={view === "day"}
          onPress={() => onView("day")}
        />
        <BpsFootButton
          id="sports-day:weeks"
          label={t("Next {n} weeks", { n: WEEKS_AHEAD })}
          pressed={view === "weeks"}
          onPress={() => onView("weeks")}
        />
        <BpsFootButton id="sports-day:schedule" label={t("Full schedule")} onPress={onSchedule} />
      </div>
    </section>
  );
}

/** One sport's dates of the next weeks. */
function BpSportsWeekLine({
  week,
  joined,
  onSelect,
}: {
  week: BpSportsWeek;
  joined: boolean;
  onSelect: BpSportsSelect;
}) {
  const t = useBpT();
  const locale = useUiLanguage();
  return (
    <section
      data-bp-row
      data-bp-row-key={`week:${week.title}`}
      aria-label={week.title}
      className={joined ? "bpsp-line bpsp-joined" : "bpsp-line"}
    >
      <div className="bpsp-week">
        <span className="bpsp-week-name">
          <CourseLine game={week.games[0]} />
          <span>{week.title}</span>
        </span>
        <div data-bp-scroll-x className="bpsp-week-dates">
          {week.games.slice(0, WEEK_DATES).map((game) => {
            const event = game.source === CALENDAR_SOURCE ? calendarEvent(game.id) : undefined;
            const { month, days } = eventDays(game, locale);
            return (
              <button
                key={gameKey(game)}
                type="button"
                data-bp-focusable
                data-bp-chip
                data-bp-restore-key={`sports-week:${gameKey(game)}`}
                className="bpsp-week-date"
                onClick={() => {
                  SFX.click();
                  onSelect(game);
                }}
              >
                <b>{`${days} ${month}`}</b>
                <span dir="auto">{event ? event.city : titleOf(game, t)}</span>
              </button>
            );
          })}
        </div>
      </div>
    </section>
  );
}

function BpSportsDayLine({
  rowKey,
  games,
  joined,
  onSelect,
}: {
  rowKey: string;
  games: SportsGame[];
  /** The next line belongs to the same list and follows without a gap. */
  joined: boolean;
  onSelect: BpSportsSelect;
}) {
  return (
    <section
      data-bp-row
      data-bp-row-key={rowKey}
      className={joined ? "bpsp-line bpsp-joined" : "bpsp-line"}
    >
      <div className="bpsp-line-games">
        {games.map((game) => (
          <DayGame key={gameKey(game)} game={game} onSelect={onSelect} />
        ))}
      </div>
    </section>
  );
}

function BpSportsDayFoot({
  more,
  finished,
  finishedOpen,
  joined,
  onMore,
  onFinished,
}: {
  more: number;
  finished: number;
  finishedOpen: boolean;
  joined: boolean;
  onMore: () => void;
  onFinished: () => void;
}) {
  const t = useBpT();
  return (
    <section
      data-bp-row
      data-bp-row-key="later-foot"
      className={joined ? "bpsp-line bpsp-joined" : "bpsp-line"}
    >
      <div className="bpsp-foot-buttons">
        {more > 0 && (
          <BpsFootButton
            id="sports-day:more"
            label={t("Show all {n}", { n: more })}
            onPress={onMore}
          />
        )}
        {finished > 0 && (
          <BpsFootButton
            id="sports-day:finished"
            label={`${t("Finished today")} ${finished}`}
            expanded={finishedOpen}
            onPress={onFinished}
          />
        )}
      </div>
    </section>
  );
}

function DayGame({ game, onSelect }: { game: SportsGame; onSelect: BpSportsSelect }) {
  const t = useBpT();
  const locale = useUiLanguage();
  const league = hubLeague(game.league);
  const event = (isEvent(game) && !isEsports(game)) || !game.away.name;
  const pair = event ? null : pairPaint(game);
  const over = game.state === "post";
  const channel = over ? undefined : channelOf(game);
  const when = over
    ? finishedText(game, t)
    : isDelayed(game)
      ? t("Delayed")
      : game.dateOnly === undefined
        ? clock(game.startMs, locale)
        : t("Time TBA");
  const side = (value: SportsSide) => (
    <>
      <BpSportsMark
        side={value}
        fallback={league?.logo}
        sport={league?.group}
        size="1.5em"
        tone="bare"
      />
      <strong>{nickname(value)}</strong>
      {game.state !== "pre" && !game.calledOff && <em>{scoreText(value).text}</em>}
    </>
  );
  return (
    <button
      type="button"
      data-bp-focusable
      data-bp-restore-key={`sports:${gameKey(game)}`}
      data-off={game.calledOff || undefined}
      className="bpsp-game"
      onClick={() => {
        SFX.click();
        onSelect(game);
      }}
    >
      <span className="bpsp-game-when">{when}</span>
      <span className="bpsp-swatch" aria-hidden>
        {pair ? (
          <>
            <i style={{ background: pair.away.color }} />
            <i style={{ background: pair.home.color }} />
          </>
        ) : (
          <GameScene game={game} />
        )}
      </span>
      <span className="bpsp-game-name">
        {event ? (
          <strong>{game.context?.name || game.home.name}</strong>
        ) : (
          <>
            {side(game.away)}
            <span>{isEsports(game) ? "–" : t("at")}</span>
            {side(game.home)}
          </>
        )}
      </span>
      <span className="bpsp-game-meta">
        {[leagueName(game, t), channel].filter(Boolean).join(" · ")}
      </span>
    </button>
  );
}
