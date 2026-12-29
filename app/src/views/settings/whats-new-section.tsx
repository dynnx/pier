import { useT } from "@/lib/i18n";
import { useView } from "@/lib/view";
import { useSeen, writeSeen } from "@/lib/whats-new/seen";
import { Section, ToggleRow } from "./shared";
import { SRow } from "./ui";

/** The switch for "What's new" in the menu. The page itself opens from here either way. */
export function WhatsNewSection() {
  const t = useT();
  const { off } = useSeen();
  const { setView } = useView();
  return (
    <Section title={t("whatsNew.title")}>
      <ToggleRow
        label={t("whatsNew.button")}
        sub={t("whatsNew.buttonHint")}
        value={!off}
        onChange={(on) => writeSeen({ off: !on })}
      />
      <SRow title={t("whatsNew.open")} onClick={() => setView("whats-new")} />
    </Section>
  );
}
