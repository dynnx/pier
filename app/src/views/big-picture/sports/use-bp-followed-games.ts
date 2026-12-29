import { useMemo, useSyncExternalStore } from "react";
import { useActiveKid } from "@/lib/profiles";
import { useSettings } from "@/lib/settings";
import {
  getSportsConsentServerSnapshot,
  getSportsConsentSnapshot,
  subscribeSportsConsent,
} from "@/lib/sports/consent";
import { useSportsEnabled } from "@/lib/sports/enabled";
import { useFavourites } from "@/lib/sports/favourites";
import { HUB_DEFAULTS, HUB_LEAGUES } from "@/lib/sports/hub-data";
import { selectedSportsLeagues } from "@/lib/sports/personalization";
import { stripLeagues } from "@/lib/sports/score-strip";
import { useSportsHub } from "@/views/sports/use-hub";
import { TV_LEAGUES } from "./bp-sports-followed";

/** Sports is on, its notice was accepted, and this is no child's profile. */
export function useBpSportsAllowed(): boolean {
  const enabled = useSportsEnabled();
  const kid = useActiveKid() !== null;
  const consent = useSyncExternalStore(
    subscribeSportsConsent,
    getSportsConsentSnapshot,
    getSportsConsentServerSnapshot,
  );
  return enabled && !kid && consent.status === "accepted";
}

/** Games of the followed teams' leagues and the picked ones. Asks for nothing while not active. */
export function useBpFollowedGames(day: string, mode: "day" | "upcoming", active: boolean) {
  const { settings } = useSettings();
  const fav = useFavourites();
  const leagues = useMemo(
    () =>
      stripLeagues(
        fav.teams,
        selectedSportsLeagues(
          HUB_LEAGUES,
          settings.sportsLeagues,
          !!fav.personalized,
          HUB_DEFAULTS,
        ),
      ).slice(0, TV_LEAGUES),
    [fav.teams, fav.personalized, settings.sportsLeagues],
  );
  const board = useSportsHub(leagues, day, active, 0, mode);
  return { board, teams: fav.teams };
}
