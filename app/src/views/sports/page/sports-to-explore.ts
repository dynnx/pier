import { HUB_GROUPS } from "@/lib/sports/hub-data";

const KEYS = [
  "football",
  "basketball",
  "tennis",
  "soccer",
  "baseball",
  "golf",
  "cricket",
  "darts",
] as const;

/** The sports the front page offers on a day without a game. */
export const SPORTS_TO_EXPLORE = KEYS.flatMap(
  (key) => HUB_GROUPS.find((group) => group.key === key) ?? [],
);
