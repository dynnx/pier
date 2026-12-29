import { useLayoutEffect, type RefObject } from "react";
import { useActiveKid } from "@/lib/profiles";
import { useSettings } from "@/lib/settings";
import { CLASSIC_THEME_ID, type ThemeSettings } from "@/lib/theme";

/** A theme changes only the colours. Pier classic has pages of its own, for who asks for them. */
export function bpStudioOn(theme: Pick<ThemeSettings, "preset" | "ownLayouts">): boolean {
  return theme.preset !== CLASSIC_THEME_ID || theme.ownLayouts !== true;
}

/** True when this profile gets the Studio layout. Kids profiles never do. */
export function useBpStudio(): boolean {
  const { settings } = useSettings();
  const kid = useActiveKid();
  return bpStudioOn(settings.theme) && kid === null;
}

/** Keeps data-bp-studio on the surface around an element. Changes only with the theme or profile. */
export function useBpStudioStamp(ref: RefObject<HTMLElement | null>): void {
  const studio = useBpStudio();
  useLayoutEffect(() => {
    ref.current?.closest("[data-bp-root]")?.toggleAttribute("data-bp-studio", studio);
  }, [ref, studio]);
}
