import "./studio-player.css";
import { useState } from "react";
import { useActiveKid } from "@/lib/profiles";
import { useSettings } from "@/lib/settings";
import { useIsStudio } from "@/chrome/studio/use-studio";
import type { ControlContext } from "../transport/control-renderer";
import { StudioPreferences, type PreferencesTab } from "./studio-preferences";
import { StudioSettingsMenu } from "./studio-settings-menu";

/**
 * The settings wheel for the Classic and Stremio bars. "Player controls" is picked in it, so without it
 * there would be no way back from the bar that was picked. It is no button of the bar's own arrangement:
 * nobody can hide it by accident. Looks that never had the wheel only get it with the Stremio bar picked.
 */
export function PlayerWheel({
  ctx,
  quality,
  resolution,
  releaseName,
  onOpenChange,
  large = false,
}: {
  ctx: ControlContext;
  quality?: string | null;
  resolution?: string | null;
  releaseName?: string | null;
  onOpenChange: (open: boolean) => void;
  /** As big as the buttons of the Stremio bar. */
  large?: boolean;
}) {
  const studio = useIsStudio();
  const kid = useActiveKid();
  const { settings } = useSettings();
  const [tab, setTab] = useState<PreferencesTab | null>(null);
  if (kid || (!studio && settings.playerChromeTheme !== "stremio")) return null;
  return (
    <>
      {/* The menu stands clear of the "Up next" tab on the edge of the picture. */}
      <div
        className={`relative flex items-center [&>[role=menu]]:end-5 ${
          large
            ? "[&_button[aria-expanded]]:h-16 [&_button[aria-expanded]]:w-16 [&_button[aria-expanded]>svg]:h-[26px] [&_button[aria-expanded]>svg]:w-[26px]"
            : "[&_button[aria-expanded]]:h-11 [&_button[aria-expanded]]:w-11 [&_button[aria-expanded]>svg]:h-[22px] [&_button[aria-expanded]>svg]:w-[22px]"
        }`}
      >
        <StudioSettingsMenu
          ctx={ctx}
          quality={quality}
          resolution={resolution}
          releaseName={releaseName}
          onOpenChange={onOpenChange}
          onOpenPreferences={setTab}
        />
      </div>
      {tab && (
        <StudioPreferences initialTab={tab} onClose={() => setTab(null)} />
      )}
    </>
  );
}
