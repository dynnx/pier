import { HUB_LEAGUES } from "./hub-data";

const WITHOUT_TEAMS = ["motorsport", "esports", "winter", "combat", "boxing", "golf", "tennis"];

/** A sport with teams to follow, from the key of one of its leagues. */
export const isTeamSport = (key: string): boolean =>
  !WITHOUT_TEAMS.includes(HUB_LEAGUES.find((league) => league.key === key)?.group ?? "");
