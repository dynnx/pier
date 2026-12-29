import type { ReactNode } from "react";
import { useT } from "@/lib/i18n";
import type { SportsGame } from "@/lib/sports/espn-types";

/**
 * Around everything an event's own page looks up by itself that tells how it went: the order,
 * the results, the standings after it. Covered with the event's score, and shown with it.
 * `quiet` leaves nothing in its place, for pages that say already that the score is hidden.
 */
export function ResultGuard({
  game,
  quiet = false,
  children,
}: {
  game?: Pick<SportsGame, "scoreCovered">;
  quiet?: boolean;
  children: ReactNode;
}) {
  const t = useT();
  if (!game?.scoreCovered) return children;
  return quiet ? null : <p className="sh-muted">{t("Order hidden")}</p>;
}
