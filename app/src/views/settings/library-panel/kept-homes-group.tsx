import { useT } from "@/lib/i18n";
import { keptHomeName, showKeptHome } from "@/lib/kept-homes";
import { useSettings } from "@/lib/settings";
import { useSurePress } from "@/lib/sure-press";
import { ROW_ACTION, ROW_ACTION_DANGER, SettingGroup, SettingRow } from "../kit";
import { ROW_DESC } from "../shared";

/** The Homes that made room for another one. Only there when there is one. */
export function KeptHomesGroup() {
  const t = useT();
  const { settings, update } = useSettings();
  const { homeRows, keptHomes } = settings;
  const sure = useSurePress();
  if (keptHomes.length === 0) return null;

  const remove = (id: string) => {
    if (sure.confirm(id)) update({ keptHomes: keptHomes.filter((home) => home.id !== id) });
  };
  return (
    <SettingGroup label={t("Kept Homes")}>
      <p className={`max-w-[70ch] ${ROW_DESC}`}>
        {t("When a backup brings another Home, the one you had is kept here.")}
      </p>
      {keptHomes.map((home) => (
        <SettingRow
          key={home.id}
          label={t(keptHomeName(home))}
          desc={
            home.at > 0
              ? t("Kept on {date}", { date: new Date(home.at).toLocaleDateString() })
              : undefined
          }
        >
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              className={ROW_ACTION}
              onClick={() => update(showKeptHome({ homeRows, keptHomes }, home.id, Date.now()))}
            >
              {t("Use this Home")}
            </button>
            <button type="button" className={ROW_ACTION_DANGER} onClick={() => remove(home.id)}>
              {sure.asked === home.id ? t("Press again to delete") : t("Delete")}
            </button>
          </div>
        </SettingRow>
      ))}
    </SettingGroup>
  );
}
