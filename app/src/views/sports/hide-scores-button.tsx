import { useT } from "@/lib/i18n";
import { useSettings } from "@/lib/settings";

/** The no-spoiler switch, at the top of Sports. The same setting is in Personalize. */
export function HideScoresButton() {
  const t = useT();
  const { settings, update } = useSettings();
  const hidden = settings.sportsHideScores;
  return (
    <button
      type="button"
      className="sh-button sh-hide-scores"
      aria-pressed={hidden}
      aria-label={t("Hide scores")}
      onClick={() => update({ sportsHideScores: !hidden })}
    >
      {t(hidden ? "Scores hidden" : "Hide scores")}
    </button>
  );
}
