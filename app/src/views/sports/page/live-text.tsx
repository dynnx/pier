import { useT } from "@/lib/i18n";
import type { SportsGame } from "@/lib/sports/espn-types";

export function LiveText({ game }: { game: SportsGame }) {
  const t = useT();
  return (
    <span className="spg-live">
      <span className="sr-only">{t("Live")} </span>
      {game.detail || t("Live")}
    </span>
  );
}
