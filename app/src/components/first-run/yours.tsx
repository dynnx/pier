import { useEffect, useRef } from "react";
import { useT } from "@/lib/i18n";
import { useSettings, type Settings } from "@/lib/settings";
import {
  activeLayout,
  applyTheme,
  getThemeById,
  topBarStyleOf,
  type ActiveThemeId,
  type StudioTopStyle,
  type ThemeSettings,
} from "@/lib/theme";
import { wearTheme } from "@/lib/theme-background";
import { useTransparency } from "@/lib/transparency";
import { Pick, Switch } from "./pick";
import type { Menu } from "./window";

const MENUS: [Menu, string][] = [
  ["classic", "Classic"],
  ["floating", "Floating"],
  ["icons", "Icons"],
  ["top", "Top"],
];
const LOOKS: ActiveThemeId[] = [
  "studio",
  "studio-grey",
  "cool-grey",
  "nord",
  "tokyo-night",
  "dracula",
  "forest",
  "noir",
];

type MenuSettings = Partial<Settings> & { theme: ThemeSettings };

/** The menu Pier has now, or null in a theme that brings its own. */
export function menuOf(s: MenuSettings): Menu | null {
  if (activeLayout({ ...s.theme, menuPosition: "left" }) !== "studio") return null;
  if (s.theme.menuPosition === "top") return "top";
  return s.studioMenuHidden ? "icons" : s.studioMenuStyle === "floating" ? "floating" : "classic";
}

/** The bar "Top" gives: the one somebody has, else the one with words. */
export const topLook = (theme: ThemeSettings): StudioTopStyle => {
  const style = theme.topBarStyle ? topBarStyleOf(theme) : "apple";
  return style === "full" ? "apple" : style;
};

function menuPatch(menu: Menu, theme: ThemeSettings) {
  if (menu === "top")
    return { theme: { ...theme, menuPosition: "top" as const, topBarStyle: topLook(theme) } };
  const left = { theme: { ...theme, menuPosition: "left" as const } };
  if (menu === "icons") return { ...left, studioMenuHidden: true };
  return { ...left, studioMenuHidden: false, studioMenuStyle: menu };
}

/** Where the menu goes, and the colors: the same choices as in Settings, Appearance. */
export function YoursPage({ onTry }: { onTry: (menu: Menu | "") => void }) {
  const t = useT();
  const { settings, update } = useSettings();
  const { possible, reduced } = useTransparency();
  const { theme } = settings;
  const menu = menuOf(settings);
  const glow = settings.livingColor && !reduced;
  // Colors that were only looked at go when the question does.
  const now = useRef(theme);
  now.current = theme;
  useEffect(() => () => applyTheme(now.current), []);
  return (
    <div className="su-line su-looks-line">
      {menu && (
        <div className="su-menus" role="radiogroup" aria-label={t("Menu")}>
          {MENUS.map(([id, name]) => (
            <Pick
              key={id}
              role="radio"
              answer
              first={menu === id}
              className="su-menu-pick"
              on={menu === id}
              data-menu={id}
              peek={(on) => onTry(on ? id : "")}
              onClick={() => {
                onTry(id);
                update((s) => menuPatch(id, s.theme));
              }}
            >
              <span className="su-mini" data-kind={id}><i /><b /></span>
              {t(name)}
            </Pick>
          ))}
        </div>
      )}
      <div className="su-looks">
        <div className="su-swatches" role="radiogroup" aria-label={t("Colors")}>
          {LOOKS.flatMap((id) => getThemeById(id) ?? []).map((look) => (
            <Pick
              key={look.id}
              role="radio"
              answer
              first={!menu && theme.preset === look.id}
              className="su-swatch"
              on={theme.preset === look.id}
              data-look={look.id}
              aria-label={look.name}
              title={look.name}
              peek={(on) => applyTheme(on ? wearTheme(theme, look.id as ActiveThemeId) : theme)}
              onClick={() => update((s) => ({ theme: wearTheme(s.theme, look.id as ActiveThemeId) }))}
            >
              {look.swatch.map((c, i) => <i key={i} style={{ background: c }} />)}
            </Pick>
          ))}
        </div>
        <div className="su-line">
          <span className="su-look-name">{getThemeById(theme.preset)?.name}</span>
          {possible && (
            <Switch
              on={glow}
              disabled={reduced}
              title={reduced ? t("transparency.reducedHere") : undefined}
              data-first-run-transparency=""
              onClick={() => update({ livingColor: !settings.livingColor })}
            >
              {t("Glow from the picture")}
            </Switch>
          )}
        </div>
      </div>
    </div>
  );
}
