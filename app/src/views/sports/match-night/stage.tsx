import type { ReactNode, Ref } from "react";
import { useT, useUiLanguage } from "@/lib/i18n";
import { useLivingArt } from "@/lib/living-color";
import type { SportsGame, SportsSide } from "@/lib/sports/espn-types";
import type { EsportsMatch } from "@/lib/sports/esports-feeds";
import { followsDriver } from "@/lib/sports/followed-drivers";
import { isLiveNow } from "@/lib/sports/front-page";
import { uncovered } from "@/lib/sports/hide-scores";
import { f1Color, sportColors } from "@/lib/sports/known-colors";
import { labelOf, rowPaint, scoreSize } from "@/lib/sports/match-night";
import { samePerson } from "@/lib/sports/person-name";
import { isUnderWay } from "@/lib/sports/sports-page";
import { photoTone } from "@/lib/sports/team-colors";
import { dayOf, isFight } from "@/lib/sports/today-page";
import { livingArt } from "../page/big-picture";
import { clock } from "../page/game-text";
import { GameScene } from "../page/game-scene";
import { SportsReminderButton } from "../reminder-button";
import { CourseLine } from "../today/course-line";
import { Maps } from "../today/live-panel";
import { isEsports, leagueName, standing } from "../today/names";
import type { TitleRace } from "../today/use-title-race";
import { useSportsArtwork } from "../use-artwork";
import {
  eventWords,
  Halves,
  isDayOf,
  isDuel,
  labelFor,
  leftParts,
  paintsOf,
  paintVars,
  pushOf,
  scoresOf,
  sidesOf,
} from "./parts";

const ORDER = 10;

type Props = {
  game: SportsGame;
  match?: EsportsMatch;
  now: number;
  race: TitleRace;
  drivers: readonly string[];
  active: boolean;
  onOpen: (game: SportsGame) => void;
  onWatch: (match: EsportsMatch) => void;
  /** Where the Multiview button goes when there are channels to put together. */
  multiviewRef: Ref<HTMLSpanElement>;
};

/** The event of the moment, across the page in its own colours. */
export function Stage(props: Props) {
  const { game, now, active } = props;
  const locale = useUiLanguage();
  const live = isLiveNow(game);
  // Without a published time there is nothing to count down to once its day has come.
  const under = !live && (isUnderWay(game, now) || isDayOf(game, now));
  const paints = paintsOf(game);
  const duel = isDuel(game);
  const tones = duel ? paints.map(({ color }) => photoTone(color)) : undefined;
  useLivingArt(livingArt(game, tones, false), active);
  if (duel) return <Duel {...props} live={live} under={under} />;
  if (live && game.field?.length) return <Race {...props} locale={locale} />;
  return <Event {...props} live={live} under={under} locale={locale} />;
}

function Frame({
  game,
  match,
  live,
  under,
  kind,
  style,
  line,
  children,
  onOpen,
  onWatch,
  multiviewRef,
}: Props & {
  live: boolean;
  under?: boolean;
  kind: string;
  style?: React.CSSProperties;
  line: string;
  children: ReactNode;
}) {
  const t = useT();
  const stream = live && match?.streams[0];
  const channel = (game.broadcasts ?? []).slice(0, 2).join(", ");
  return (
    // Left and right belong to the teams, in every language.
    <article className="mn-stage" data-kind={kind} data-live={live || under || undefined} dir="ltr" style={style}>
      <p className="mn-top">
        <span className={live || under ? "mn-live" : undefined}>
          {live ? t("Live") : under ? t("On today") : t("Next up")}
        </span>
        <span dir="auto">{leagueName(game, t)}</span>
        {match?.event.name && (
          <span dir="auto">{[match.event.name, match.event.stage].filter(Boolean).join(" · ")}</span>
        )}
      </p>
      {children}
      <button type="button" className="mn-cover" aria-label={labelFor(game, t)} onClick={() => onOpen(game)} />
      <footer className="mn-foot">
        <p dir="auto">
          <strong>{line}</strong>
          {channel && <span>{channel}</span>}
        </p>
        <span className="mn-actions">
          {stream && match && (
            <button type="button" className="mn-main" onClick={() => onWatch(match)}>
              {t("Watch")}
            </button>
          )}
          <button type="button" className={stream ? undefined : "mn-main"} onClick={() => onOpen(game)}>
            {t(live && !match ? "Where to watch" : "Open event")}
          </button>
          <span ref={multiviewRef} className="mn-slot" />
          {game.state === "pre" && <SportsReminderButton game={game} />}
        </span>
      </footer>
    </article>
  );
}

function Duel(props: Props & { live: boolean; under: boolean }) {
  const { game, match, now, live, under } = props;
  const t = useT();
  const locale = useUiLanguage();
  const art = useSportsArtwork(game);
  const paints = paintsOf(game);
  const fight = isFight(game);
  const sides = sidesOf(game, t);
  const logos = (isEsports(game) ? [art.home, art.away] : [art.away, art.home]).map(
    (url, i) => url || sides[i].logo,
  );
  const scores = scoresOf(game);
  const word = standing(game, t);
  const plate = word ?? (under ? t("Today") : undefined);
  const line = live
    ? (match ? match.bestOf && t("Best of {count}", { count: match.bestOf }) : fight ? game.context?.name : game.detail) || ""
    : [word, game.dateOnly ? "" : clock(game.startMs, locale), fight ? game.context?.name : game.context?.round]
        .filter(Boolean)
        .join(" · ");
  const kills = match?.game === "dota2";
  return (
    <Frame {...props} kind="duel" line={line} style={paintVars(paints, pushOf(game))}>
      <Halves />
      {sides.map((side, i) => (
        <Name
          key={i}
          side={side}
          at={i ? "b" : "a"}
          logo={logos[i]}
          person={fight}
          under={
            match && !kills && live ? (
              <Maps team={match.teams[i]} bestOf={match.bestOf} covered={game.scoreCovered} />
            ) : null
          }
        />
      ))}
      {live && !fight && (
        <div className="mn-big" data-size={scoreSize(...scores)}>
          {scores.map((score, i) => (
            // A new score is a new number: it comes in, the other one stays.
            <b key={`${i}${score}`} data-at={i ? "b" : "a"}>
              {score}
            </b>
          ))}
          {kills && <small>{t("Kills")}</small>}
        </div>
      )}
      {live && fight && game.detail && <p className="mn-plate">{game.detail}</p>}
      {!live && !plate && <Left game={game} now={now} locale={locale} />}
      {!live && plate && <p className="mn-plate">{plate}</p>}
    </Frame>
  );
}

function Name({
  side,
  at,
  logo,
  person,
  under,
}: {
  side: SportsSide;
  at: "a" | "b";
  logo?: string;
  person: boolean;
  under: ReactNode;
}) {
  const { text, size, full } = labelOf(side, person);
  return (
    <>
      <span className="mn-ghost" data-at={at} aria-hidden="true">
        <span>{text.slice(0, 3)}</span>
      </span>
      <div className="mn-name" data-at={at}>
        {/* Keyed, so one that failed doesn't hide the next. */}
        {logo && <img key={logo} src={logo} alt="" draggable={false} onError={(e) => (e.currentTarget.hidden = true)} />}
        <strong data-size={size} dir="auto">
          {text}
        </strong>
        {full && <span dir="auto">{full}</span>}
        {under}
      </div>
    </>
  );
}

/** The countdown is one piece across the seam: apart, its halves would read as a score. */
function Left({ game, now, locale }: { game: SportsGame; now: number; locale: string }) {
  const parts = leftParts(game, now, locale);
  return (
    <p className="mn-plate mn-left" role="timer">
      {parts.map(({ n, word, unit }) => (
        <span key={unit}>
          <b>{n}</b>
          <small>{word}</small>
        </span>
      ))}
    </p>
  );
}

/** A race: the first three as three fields of colour, the rest in one line below. */
function Race(props: Props & { locale: string }) {
  const { game, race, drivers } = props;
  const t = useT();
  const field = game.field!;
  const teamOf = (name: string) =>
    game.league === "F1" ? race.rows.find((row) => samePerson(row.name, name))?.team : undefined;
  const colorOf = (side: SportsSide) => f1Color(teamOf(side.name)) ?? side.color;
  const [base] = sportColors(game);
  const top = field.slice(0, 3);
  const paints = rowPaint(top.map(colorOf), base);
  const rest = field
    .map((side, i) => ({ side, i }))
    .slice(3)
    .filter(({ side, i }) => i < ORDER || followsDriver(drivers, side.name));
  const line = [game.context?.name, game.lap ? t("Lap {n}", { n: game.lap }) : game.detail]
    .filter(Boolean)
    .join(" · ");
  return (
    <>
      <Frame {...props} live kind="race" line={line} style={paintVars([paints[0], paints.at(-1)!])}>
        <ol className="mn-strips" data-n={top.length}>
          {top.map((side, i) => {
            const { text, size, full } = labelOf(side, true);
            return (
              <li key={side.id || side.name} style={{ background: paints[i].color, color: paints[i].ink }}>
                <b>{i + 1}</b>
                <strong data-size={size}>{text}</strong>
                <span>{[full, teamOf(side.name)].filter(Boolean).join(" · ")}</span>
              </li>
            );
          })}
        </ol>
      </Frame>
      {rest.length > 0 && (
        <ol className="mn-order" aria-label={t("Running order")}>
          {rest.map(({ side, i }) => (
            <li key={side.id || side.name} data-mine={followsDriver(drivers, side.name) || undefined}>
              {colorOf(side) && (
                <i style={{ background: rowPaint([colorOf(side)], base)[0].color }} aria-hidden="true" />
              )}
              <b>{i + 1}</b>
              {side.name}
            </li>
          ))}
        </ol>
      )}
    </>
  );
}

/** An event with a name instead of two sides: its colour, its picture, and the number that counts. */
function Event(props: Props & { live: boolean; under: boolean; locale: string }) {
  const { game, now, live, under, locale } = props;
  const t = useT();
  const { name, line } = eventWords(game, t, locale);
  const covered = live && !!uncovered(game).field?.length;
  const { day, days } = dayOf(game, now);
  const word = standing(game, t);
  const left = !live && !under && !word ? leftParts(game, now, locale) : [];
  const numbers = live
    ? game.lap
      ? [{ n: String(game.lap), word: t("Lap") }]
      : []
    : under
      ? days > 1
        ? [{ n: String(day), word: t("of {n}", { n: days }), before: t("Day") }]
        : []
      : left;
  const size = name.length <= 12 ? "xl" : name.length <= 20 ? "l" : name.length <= 34 ? "m" : "s";
  const foot = live
    ? covered
      ? t("Order hidden")
      : game.lap
        ? ""
        : game.detail
    : (word ??
      (game.dateOnly
        ? new Date(`${game.dateOnly}T12:00:00Z`).toLocaleDateString(locale, {
            weekday: "long",
            month: "long",
            day: "numeric",
            timeZone: "UTC",
          })
        : `${new Date(game.startMs).toLocaleDateString(locale, { weekday: "long" })}, ${clock(game.startMs, locale)}`));
  return (
    <Frame {...props} kind="event" line={under ? line : foot} style={paintVars(paintsOf(game), 4)}>
      <Halves />
      <div className="mn-scene" aria-hidden="true">
        <GameScene game={game} priority />
      </div>
      <div className="mn-title">
        <strong data-size={size} dir="auto">
          {name}
        </strong>
        {!under && line && <span dir="auto">{line}</span>}
        <CourseLine game={game} />
      </div>
      {numbers.length > 0 && (
        <div className="mn-count" role={left.length ? "timer" : undefined}>
          {numbers.map(({ n, word: unit, ...more }) => (
            <span key={unit}>
              {"before" in more && <small>{more.before as string}</small>}
              <b>{n}</b>
              <small>{unit}</small>
            </span>
          ))}
        </div>
      )}
    </Frame>
  );
}
