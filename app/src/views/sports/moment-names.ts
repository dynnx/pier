import { useCallback } from "react";
import { useT } from "@/lib/i18n";
import type { MatchMoment } from "@/lib/sports/match-moments";

/** What a moment is called: the part of the match that starts, or the words of the feed. */
export function useMomentName(): (moment: MatchMoment) => string {
  const t = useT();
  return useCallback(
    (moment: MatchMoment) => {
      if (moment.kind === "start") return t("Start of the game");
      if (moment.kind === "period") {
        if (moment.extra && moment.unit === "half") return t("Extra time");
        if (moment.extra && moment.unit !== "inning") return t("Overtime");
        if (moment.unit === "half") return t("Second half");
        if (moment.unit === "quarter") return t("Quarter {n}", { n: moment.period });
        if (moment.unit === "inning") return t("Inning {n}", { n: moment.period });
        return t("Period {n}", { n: moment.period });
      }
      return moment.text;
    },
    [t],
  );
}

/** The small line under it, or only what kind of moment it is. */
export function useMomentNote(): (moment: MatchMoment, only?: "kind") => string {
  const t = useT();
  return useCallback(
    (moment: MatchMoment, only?: "kind") => {
      if (moment.kind === "start" || moment.kind === "period") return "";
      const part =
        moment.unit === "quarter"
          ? t("Quarter {n}", { n: moment.period })
          : moment.unit === "period"
            ? t("Period {n}", { n: moment.period })
            : moment.unit === "inning"
              ? t("Inning {n}", { n: moment.period })
              : "";
      const kind =
        moment.kind === "goal"
          ? t("Goal")
          : moment.kind === "red"
            ? t("Red card")
            : moment.kind === "yellow"
              ? t("Yellow card")
              : "";
      if (only) return kind;
      return [moment.time, moment.extra && part ? t("Overtime") : part, kind]
        .filter(Boolean)
        .join(" · ");
    },
    [t],
  );
}
