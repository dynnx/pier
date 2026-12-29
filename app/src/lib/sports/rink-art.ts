import { calendarEvent, calendarTurn, onIce } from "./calendar-sports";
import type { SportsGame } from "./espn-types";

/** Boards in a color people know the host country by. */
const BOARDS: Record<string, string> = {
  AT: "#d5202f",
  BA: "#1f5fc4",
  BG: "#129a63",
  CA: "#d4212c",
  CH: "#d62433",
  CN: "#d8281f",
  CZ: "#2660b8",
  DE: "#e0ab12",
  EE: "#1d7fd0",
  ES: "#d99a16",
  FI: "#2468c9",
  FR: "#2b50c0",
  GB: "#c41f3c",
  GE: "#d0283a",
  HU: "#23935a",
  IT: "#12995a",
  JP: "#cf2340",
  KR: "#2f62c4",
  KZ: "#0f9fae",
  LV: "#a02840",
  NL: "#f5821f",
  NO: "#c8283a",
  PL: "#d3244f",
  SE: "#1c6fbe",
  SK: "#2f63bd",
  TR: "#cf2230",
  US: "#2f55c8",
};
const OTHER_BOARDS = "#2f6fb8";

const FILES = { speed: "ice-speed", shortTrack: "ice-short", figure: "ice-figure" } as const;
const file = (name: string) => `/sports/hero-photos/${name}.webp?v=ice-1`;

/** The drawn rink for a skating event: the hall, and its boards apart so each host has its color. */
export function rinkArt(
  game: Pick<SportsGame, "id" | "source">,
): { src: string; mask: string; boards: string; flip: boolean } | undefined {
  const event = game.source === "sports-calendar" ? calendarEvent(game.id) : undefined;
  if (!event || !onIce(event.discipline)) return;
  const name = FILES[event.discipline as keyof typeof FILES];
  return {
    src: file(name),
    mask: file(`${name}-boards`),
    boards: BOARDS[event.country] ?? OTHER_BOARDS,
    flip: calendarTurn(event) % 2 === 1,
  };
}
