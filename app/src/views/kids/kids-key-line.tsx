import { useIsStudio } from "@/chrome/studio/use-studio";
import { useT } from "@/lib/i18n";
import { useSettings } from "@/lib/settings";

/** Without a TMDB key Kids has only a few films, or `nothing` when those can't be loaded. */
export function KidsKeyLine({ nothing }: { nothing: boolean }) {
  const t = useT();
  const studio = useIsStudio();
  if (useSettings().settings.tmdbKey) return null;
  return (
    <p
      className={`relative text-start text-[15.5px] font-semibold text-[#0e3a43]/85 ${studio ? "" : "ps-[9px]"}`}
    >
      {nothing && <span className="block">{t("Nothing to show yet")}</span>}
      {t("A grown-up can add a TMDB key in Settings.")}
    </p>
  );
}
