import { CALENDAR_SOURCE, calendarEvent, calendarTurn } from "./calendar-sports";
import type { CalendarDiscipline } from "./calendar-sports-data";
import type { SportsGame } from "./espn-types";

/** The drawn pictures each snow sport takes turns with. "" is the bundled photo of the sport. */
const TURNS: Partial<Record<CalendarDiscipline, readonly string[]>> = {
  // Eight long, so that in rows of four no picture sits under itself either.
  alpine: [
    "snow-gates",
    "snow-dusk",
    "snow-night",
    "",
    "snow-night",
    "",
    "snow-gates",
    "snow-dusk",
  ],
  snowboard: ["snow-dusk", ""],
  biathlon: ["snow-dusk", ""],
};

/**
 * The drawn slope for a snow event, by its place in the season: always the same one for an event,
 * and never the one of the event before it.
 */
export function snowArt(game: Pick<SportsGame, "id" | "source">): string | undefined {
  const event = game.source === CALENDAR_SOURCE ? calendarEvent(game.id) : undefined;
  const turns = event && TURNS[event.discipline];
  const name = turns && turns[calendarTurn(event) % turns.length];
  return name ? `/sports/hero-photos/${name}.webp?v=snow-1` : undefined;
}
