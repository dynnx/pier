import { useT } from "@/lib/i18n";
import { setHomeAllowed, useHomeDevices } from "@/lib/player/home-allowed";
import { Section, ToggleRow } from "./shared";

/** The addresses that got a yes in the player. Nothing is shown before the first one. */
export function HomeDevices() {
  const t = useT();
  const devices = useHomeDevices();
  if (devices.length === 0) return null;
  return (
    <Section
      title={t("Devices in your home")}
      subtitle={t(
        "Videos may come from these addresses because you said yes. Turn one off and Pier asks again.",
      )}
    >
      {devices.map(({ address, on }) => (
        <ToggleRow
          key={address}
          label={address}
          value={on}
          onChange={(next) => setHomeAllowed(address, next)}
        />
      ))}
    </Section>
  );
}
