import { calendarDiscipline } from "./calendar-sports";
import type { SportsGame } from "./espn-types";
import { esportsGame } from "./esports-catalog";
import { hubLeague } from "./hub-data";
import { hexColor } from "./team-colors";

/**
 * Colours of teams whose feeds send none, by plain name. A team that isn't here gets the colour of
 * its game, never somebody else's.
 */
export const ESPORTS_TEAMS: Record<string, string[]> = {
  t1: ["e2012d"],
  geng: ["aa8a00"],
  hanwhalifeesports: ["f37321"],
  ktrolster: ["ff0a07"],
  drx: ["5a8dff"],
  dpluskia: ["0ec7b5"],
  bilibiligaming: ["00aeec"],
  g2esports: ["ee3d23"],
  fnatic: ["ff5900"],
  teamliquid: ["0c223f", "a5c8e1"],
  cloud9: ["00aeef"],
  natusvincere: ["ffee00"],
  navi: ["ffee00"],
  teamvitality: ["fae100"],
  vitality: ["fae100"],
  fazeclan: ["e43d30"],
  faze: ["e43d30"],
  "100thieves": ["ee2e24"],
  sentinels: ["ce0037"],
  loud: ["13ff00"],
};

/** Formula 1 teams by a word of their name. */
export const F1_TEAMS: [string, string][] = [
  ["ferrari", "e80020"],
  ["mclaren", "ff8000"],
  ["mercedes", "27f4d2"],
  ["red bull", "3671c6"],
  ["williams", "1868db"],
  ["aston martin", "229971"],
  ["alpine", "0093cc"],
  ["haas", "b6babd"],
  ["rb f1", "6692ff"],
  ["racing bulls", "6692ff"],
  ["audi", "f50537"],
  ["sauber", "52e252"],
];

const plain = (name: string) => name.toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");

export const esportsColors = (name: string): string[] =>
  Object.hasOwn(ESPORTS_TEAMS, plain(name)) ? ESPORTS_TEAMS[plain(name)] : [];

export const f1Color = (team?: string): string | undefined =>
  F1_TEAMS.find(([word]) => team?.toLowerCase().includes(word))?.[1];

/** Each sport has a strong colour and a deep one. They stand in for teams without colours. */
const GROUPS: Record<string, [string, string]> = {
  soccer: ["#2456d6", "#121f4a"],
  football: ["#b5441c", "#3a1a10"],
  basketball: ["#ee6a1f", "#43200f"],
  baseball: ["#c4242f", "#14274d"],
  softball: ["#e8c11c", "#3f3206"],
  hockey: ["#1686c2", "#0b2c42"],
  fieldhockey: ["#d8437a", "#42122a"],
  motorsport: ["#e4131c", "#3d0a10"],
  winter: ["#1d7fd0", "#0c2747"],
  combat: ["#cf2030", "#1c3d86"],
  boxing: ["#cf2030", "#1c3d86"],
  golf: ["#e0b93a", "#3a2f0c"],
  tennis: ["#d3e24a", "#2b3a17"],
  cricket: ["#0f8f9c", "#0a2f38"],
  rugby: ["#b8322c", "#36120f"],
  aussie: ["#e3a21a", "#0f2c5c"],
  volleyball: ["#f0b429", "#1d3f7c"],
  lacrosse: ["#cc5a2c", "#3c1b10"],
};
const LEAGUES: Record<string, [string, string]> = {
  speed: ["#f0742b", "#402009"],
  shortTrack: ["#d0263f", "#3d0e18"],
  figure: ["#8fc1f2", "#1b3553"],
  alpine: ["#1d6fd0", "#0b2549"],
  biathlon: ["#e2552b", "#40180c"],
  snowboard: ["#e2417a", "#421128"],
};
const OTHER: [string, string] = ["#d9512c", "#3a1810"];

const ESPORTS_KEYS: Record<string, string> = {
  LOL: "lol",
  LCK: "lol",
  R6: "r6",
  OWCS: "overwatch",
  CDL: "cod",
  RLCS: "rocketleague",
};

/** The colour of the sport itself, and its deep partner. */
export function sportColors(game: Pick<SportsGame, "league">): [string, string] {
  const league = hubLeague(game.league);
  const discipline = calendarDiscipline(league);
  if (discipline && LEAGUES[discipline]) return LEAGUES[discipline];
  const esports = esportsGame(ESPORTS_KEYS[game.league] ?? game.league.toLowerCase());
  if (esports) return [hexColor(esports.accent) ?? OTHER[0], "#23252b"];
  return GROUPS[league?.group ?? ""] ?? OTHER;
}
