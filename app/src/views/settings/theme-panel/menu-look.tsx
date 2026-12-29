import { PanelLeft } from "../icons";
import { menuLook, studioRailCanOpen, type MenuLook } from "@/chrome/studio/rail-open";
import { useT } from "@/lib/i18n";
import { useSettings } from "@/lib/settings";
import { activeLayout, studioTopStyle } from "@/lib/theme";
import { SettingRow } from "../kit";
import { Segmented, ToggleRow } from "../shared";

/** How the menu looks and whether it is folded. The same two choices wherever they are shown. */
export function MenuLookRows() {
  const t = useT();
  const { settings, update } = useSettings();
  const layout = activeLayout(settings.theme);
  const ownBar = studioTopStyle(settings.theme, layout);
  // Studio hides its panel completely, so it remembers its own choice.
  const studio = layout === "studio" && !ownBar;
  const canCollapse = !ownBar && (!studio || studioRailCanOpen(settings.theme));
  if (!canCollapse) return null;
  return (
    <>
      {studio && (
        <SettingRow
          wide
          icon={<PanelLeft size={18} strokeWidth={2} />}
          label={t("Menu style")}
          desc={t("New lies on the page, Old has its own panel. All have the same pages.")}
        >
          <Segmented<MenuLook>
            value={menuLook(settings.studioMenuStyle)}
            options={[
              { value: "classic", label: t("New") },
              { value: "panel", label: t("Old") },
              { value: "floating", label: t("Floating") },
            ]}
            onChange={(style) => update({ studioMenuStyle: style })}
          />
        </SettingRow>
      )}
      <ToggleRow
        label={t("Collapse menu")}
        sub={t("Fold the menu down to icons only. Point at an icon to see its name.")}
        value={studio ? settings.studioMenuHidden : settings.sidebarCollapsed}
        onChange={(collapsed) =>
          update(studio ? { studioMenuHidden: collapsed } : { sidebarCollapsed: collapsed })
        }
        leading={<PanelLeft size={18} strokeWidth={2} />}
      />
    </>
  );
}
