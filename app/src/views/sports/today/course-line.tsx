import type { ReactNode } from "react";
import { calendarDiscipline } from "@/lib/sports/calendar-sports";
import type { SportsGame } from "@/lib/sports/espn-types";
import { circuitBox, f1Circuit } from "@/lib/sports/f1-circuit";
import { hubLeague } from "@/lib/sports/hub-data";
import { isEsports } from "./names";

/** What each sport is run on, drawn as one line: the same hand for a track, a rink and a slope. */
const COURSES: Record<string, ReactNode> = {
  // The 400 m oval with its two lanes and the crossing on the back straight.
  speed: (
    <>
      <rect x="3" y="5" width="90" height="46" rx="23" />
      <rect x="11" y="13" width="74" height="30" rx="15" data-soft />
      <path d="M36 5 L60 13" data-soft />
    </>
  ),
  // The short oval, marked by seven blocks in each corner.
  shortTrack: (
    <>
      <rect x="3" y="3" width="90" height="50" rx="16" data-soft />
      <rect x="20" y="15" width="56" height="26" rx="13" />
      <path d="M27 17.5v.1M22 22v.1M20.5 28v.1M22 34v.1M27 38.5v.1M69 17.5v.1M74 22v.1M75.500 28v.1M74 34v.1M69 38.500v.1" data-dots />
    </>
  ),
  // An edge pattern: two lobes and a turn.
  figure: (
    <path d="M6 40 C10 10 40 8 46 28 C52 48 82 48 88 26 C91 12 74 6 68 18 C64 27 74 32 79 25" />
  ),
  alpine: (
    <>
      <path d="M44 3 C70 12 66 18 46 23 C24 29 26 36 48 40 C66 43 64 49 52 54" />
      <path d="M68 10v8M24 25v8M70 39v8" data-gate />
    </>
  ),
  snowboard: (
    <>
      <path d="M4 8 C6 46 28 48 48 48 C68 48 90 46 92 8" />
      <path d="M12 20 C22 -4 36 4 40 40" data-soft />
    </>
  ),
  biathlon: (
    <>
      {[12, 30, 48, 66, 84].map((x) => (
        <circle key={x} cx={x} cy="28" r="7" />
      ))}
    </>
  ),
  oval: (
    <>
      <path d="M22 8 H60 C94 8 98 34 74 46 C62 52 40 52 26 47 C-2 38 0 8 22 8Z" />
      <path d="M44 45v9" data-soft />
    </>
  ),
  stage: <path d="M4 50 C22 50 14 34 26 32 S40 44 48 34 S38 14 54 12 S66 30 76 24 S80 6 92 5" />,
  street: (
    <path d="M8 46 H40 L46 38 H62 L68 46 H84 C92 46 92 34 84 34 H76 V20 H88 V8 H48 L40 18 H22 L18 28 H8Z" />
  ),
  bracket: (
    <>
      <path d="M6 8 H34 V24 H62 M6 48 H34 V24" />
      <path d="M62 24 H90" />
    </>
  ),
  ring: <path d="M48 3 L84 14 V42 L48 53 L12 42 V14Z" />,
  field: (
    <>
      <rect x="4" y="5" width="88" height="46" rx="2" />
      <path d="M48 5V51" />
      <circle cx="48" cy="28" r="8" />
    </>
  ),
};

const OVALS = new Set(["NASCAR", "NXS", "NCTS", "INDYCAR", "ARCA"]);
const STAGES = new Set(["WRC", "DAKAR", "ERC", "WRX"]);

function courseOf(game: Pick<SportsGame, "league" | "source">): string {
  if (isEsports(game)) return "bracket";
  const league = hubLeague(game.league);
  const ice = calendarDiscipline(league);
  if (ice) return ice;
  if (league?.group === "esports") return "bracket";
  if (league?.group === "motorsport") {
    const key = league.key.toUpperCase();
    return OVALS.has(key) ? "oval" : STAGES.has(key) ? "stage" : "street";
  }
  if (league?.group === "winter") return "alpine";
  return ["combat", "boxing"].includes(league?.group ?? "") ? "ring" : "field";
}

export function CourseLine({ game }: { game: Pick<SportsGame, "league" | "context" | "source"> }) {
  const track = f1Circuit(game);
  return (
    <svg
      className="sn-course"
      viewBox={track ? circuitBox(track.path) : "0 0 96 56"}
      aria-hidden="true"
      data-track={track ? true : undefined}
    >
      {track ? <path d={track.path} /> : COURSES[courseOf(game)]}
    </svg>
  );
}
