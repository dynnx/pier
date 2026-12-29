import { AuroraBokeh } from "@/components/aurora-bokeh";
import { GroundLight } from "@/components/ground-light";
import { LivingColor } from "@/components/living-color";
import { installPosterOpen } from "@/components/studio/poster-open";
import { useLocalDay } from "@/hooks/use-local-day";
import { useEffect, useSyncExternalStore } from "react";
import { SEASON_COLORS, shownSeason } from "@/lib/season";
import { useProfiles } from "@/lib/profiles";
import { useSettings } from "@/lib/settings";
import { activePreset } from "@/lib/theme";
import { laidGround, subscribeGround } from "@/lib/theme-ground";
import { useThemePreview } from "@/lib/theme-preview";
import { useTransparency } from "@/lib/transparency";
import { useView } from "@/lib/view";

export function ThemeBackdrop() {
  const { settings } = useSettings();
  const { player, view } = useView();
  const { activeProfile } = useProfiles();
  const preview = useThemePreview();

  const preset = activePreset(settings.theme);
  const wantsBokeh = (preview ? preview.bokeh : !!preset?.bokeh) && view !== "addons";

  // Only the Studio look takes part: the other looks keep the background they came with.
  const living = useTransparency().on && !preview;
  const season = shownSeason(settings, useLocalDay(living));
  const laid = useSyncExternalStore(subscribeGround, laidGround, laidGround);
  const ground = living || settings.theme.backgroundImage ? null : laid;
  const img = settings.theme.backgroundImage ?? ground?.page ?? preset?.background?.image ?? null;
  const painted = !!img || living;
  const own = !!settings.theme.backgroundImage;

  useEffect(installPosterOpen, []);

  // The image is painted at a negative z-index, under the opaque body/#root
  // canvas macOS needs; drop that paint while the image is up.
  const lit = !!ground;
  useEffect(() => {
    const root = document.documentElement;
    root.toggleAttribute("data-harbor-backdrop", painted && !player);
    root.toggleAttribute("data-living-color", living && !player);
    root.toggleAttribute("data-own-background", own && !player);
    root.toggleAttribute("data-ground", lit && !player);
    return () => {
      root.removeAttribute("data-harbor-backdrop");
      root.removeAttribute("data-living-color");
      root.removeAttribute("data-own-background");
      root.removeAttribute("data-ground");
    };
  }, [painted, living, own, lit, player]);

  if (player) return null;

  const dim = Math.max(
    0,
    Math.min(1, settings.theme.backgroundDim ?? preset?.background?.dim ?? 0.65),
  );

  // A new profile starts without the last one's colors.
  if (living)
    return (
      <LivingColor key={activeProfile?.id} season={season ? SEASON_COLORS[season] : undefined} />
    );
  if (ground)
    return (
      <>
        <GroundLight ground={ground} />
        {wantsBokeh && <AuroraBokeh />}
      </>
    );
  if (!img) {
    return (
      <>
        <div className="pointer-events-none fixed inset-0 -z-30 bg-canvas" />
        {wantsBokeh && <AuroraBokeh />}
      </>
    );
  }
  const isGradient =
    img.startsWith("linear-gradient") ||
    img.startsWith("radial-gradient") ||
    img.startsWith("conic-gradient");
  const presetGradient =
    !!preset?.background?.image && preset.background.image === img && isGradient;
  return (
    <>
      <div
        className="pointer-events-none fixed inset-0 -z-30 bg-cover bg-center"
        style={isGradient ? { background: img } : { backgroundImage: `url(${img})` }}
      />
      {!presetGradient && (
        <div
          className="pointer-events-none fixed inset-0 -z-20"
          style={{ background: "black", opacity: 0.45 }}
        />
      )}
      <div
        className="pointer-events-none fixed inset-0 -z-10 bg-canvas"
        style={{ opacity: presetGradient ? 0 : dim }}
      />
      {wantsBokeh && <AuroraBokeh />}
    </>
  );
}
