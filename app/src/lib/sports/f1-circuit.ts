import circuits from "@/assets/sports/circuits.json";
import type { SportsGame } from "./espn-types";

const plain = (value: string) =>
  value
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z\d]+/g, " ")
    .trim();

const TRACKS = circuits.map((track) => ({
  track,
  name: plain(track.name),
  place: plain(track.location),
}));

/** The outline of a Formula 1 track, by the name the schedule gives it. */
export function f1Circuit(game: Pick<SportsGame, "league" | "context">) {
  const venue = plain(game.context?.venue ?? "");
  if (game.league !== "F1" || venue.length < 6) return;
  return (
    TRACKS.find(({ name }) => name === venue) ??
    TRACKS.find(({ name }) => name.includes(venue) || venue.includes(name)) ??
    TRACKS.find(({ place }) => ` ${venue} `.includes(` ${place} `))
  )?.track;
}

/** A viewBox with no empty space around the track, so it can sit in a corner. */
export function circuitBox(path: string): string {
  const numbers = (path.match(/-?[\d.]+/g) ?? []).map(Number);
  const xs = numbers.filter((_, i) => i % 2 === 0);
  const ys = numbers.filter((_, i) => i % 2 === 1);
  const [x, y] = [Math.min(...xs) - 6, Math.min(...ys) - 6];
  return [x, y, Math.max(...xs) + 6 - x, Math.max(...ys) + 6 - y]
    .map((value) => Math.round(value * 10) / 10)
    .join(" ");
}
