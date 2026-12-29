import { useT } from "@/lib/i18n";
import { useSettings } from "@/lib/settings";
import { MenuLookRows } from "../theme-panel/menu-look";
import { Section, ToggleRow } from "../shared";
import { SourcesSection } from "../sources-section";

/** The anime page: how it opens, the menu beside it, and where it plays from. */
export function AnimePageSection() {
  const t = useT();
  const { settings, update } = useSettings();
  return (
    <>
      <Section title={t("Anime page and menu")}>
        <div data-new="setting">
          <ToggleRow
            label={t("New anime page")}
            sub={t("Episodes first, with the choice of source above them. Off gives the old page.")}
            value={settings.animeSourceSwitch}
            onChange={(v) => update({ animeSourceSwitch: v })}
          />
        </div>
        <MenuLookRows />
      </Section>
      <SourcesSection />
    </>
  );
}
