import { useRef, useSyncExternalStore } from "react";
import { emitListToast, emitUndoToast } from "@/components/lists/list-toast";
import { loadInstalled } from "@/lib/addon-store";
import { getCustomThemes, saveCustomTheme } from "@/lib/custom-themes";
import { useT } from "@/lib/i18n";
import { useSettings } from "@/lib/settings";
import { readActiveSource, sourceKeyFor } from "@/lib/settings/profile-store";
import { goBack, onBeforeChange, readBefore, saveBefore, takeSetup } from "@/lib/setup-share/apply";
import type { SetupParts, SharedSetup } from "@/lib/setup-share/read";
import { subscribeWhoIsHere, whoIsHere } from "@/lib/child-open";

/** Whose settings are open. Profiles that share theirs also share what to go back to. */
const place = () => {
  const { profileId, linked } = readActiveSource();
  return sourceKeyFor(profileId, linked);
};
const watch = (tell: () => void) => {
  const stops = [onBeforeChange(tell), subscribeWhoIsHere(tell)];
  return () => stops.forEach((stop) => stop());
};

/** True while there is a setup from before to go back to. */
export const useCanGoBack = (): boolean =>
  useSyncExternalStore(watch, () => readBefore(place()) !== null);

/** For something that stays on the screen: Undo works with the settings this last saw. */
export function useSetupChanges() {
  const t = useT();
  const { settings, update } = useSettings();
  const now = useRef(settings);
  now.current = settings;

  const back = () => {
    const at = place();
    const before = readBefore(at);
    if (!before) return;
    update(goBack(now.current, before, Date.now()));
    saveBefore(at, null);
    emitListToast(t("Your setup from before is back."));
  };

  const take = (setup: SharedSetup, parts: SetupParts) => {
    const { patch, theme, before } = takeSetup(
      now.current,
      setup,
      parts,
      loadInstalled(),
      Date.now(),
    );
    const at = place();
    const added = theme && !getCustomThemes().some((one) => one.id === theme.id);
    if (!saveBefore(at, before)) {
      emitListToast(t("There isn't enough space, so nothing was changed."), "error");
      return;
    }
    if (added && !saveCustomTheme(theme)) {
      saveBefore(at, null);
      emitListToast(t("There isn't enough space, so nothing was changed."), "error");
      return;
    }
    update(patch);
    // The message can outlive a change of profile, and a child must not undo what a grown-up did.
    const who = whoIsHere();
    emitUndoToast(t("The setup is on."), () => {
      if (whoIsHere() === who && place() === at) back();
    });
  };
  return { take, back };
}
