import { WindowControlButton as Control, WindowControlGlyph } from "@/chrome/window-control-button";
import { useT } from "@/lib/i18n";
import { osClass } from "@/lib/platform";
import { useSettings } from "@/lib/settings";
import { close, minimize, toggleMaximize, useMaximized } from "@/lib/window";

const IS_TAURI = typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;

/** Minimize, maximize and close, where Pier draws them itself: Windows and Linux without a title bar. */
export function StudioWindowButtons() {
  const t = useT();
  const { settings } = useSettings();
  const maxed = useMaximized();
  if (!IS_TAURI || settings.useNativeTitleBar || settings.hybridTitleBar || osClass() === "macos")
    return null;
  return (
    <div
      data-cleannav={settings.topbarAppearance === "transparent" ? "on" : undefined}
      className="ms-1 flex shrink-0 items-center gap-2"
    >
      <Control label={t("chrome.minimize")} onClick={minimize}>
        <WindowControlGlyph kind="minimize" />
      </Control>
      <Control label={maxed ? t("chrome.restore") : t("chrome.maximize")} onClick={toggleMaximize}>
        <WindowControlGlyph kind="maximize" maximized={maxed} />
      </Control>
      <Control label={t("common.close")} onClick={close} danger>
        <WindowControlGlyph kind="close" />
      </Control>
    </div>
  );
}
