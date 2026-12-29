import { useSettings } from "@/lib/settings";
import { QualityInfo, StreamQualityLine } from "../transport/quality-badge";
import { TitleWordmark } from "../transport/title-wordmark";

/**
 * The words at the top left of the Studio player. They follow the same settings as the other
 * layouts: the title's size, the logo in place of the name, the show first, and the quality line.
 */
export function StudioTitle({
  title,
  subtitle,
  showName,
  logo,
  scale = 1,
  seriesFirst = false,
  streamLine,
  quality,
  badges,
  active,
}: {
  title: string;
  subtitle?: string;
  /** The show, for an episode whose own name is the title. */
  showName?: string;
  logo?: string;
  scale?: number;
  seriesFirst?: boolean;
  /** What is playing, always there. */
  streamLine?: string;
  quality?: string | null;
  badges: (string | null | undefined)[];
  active: boolean;
}) {
  const { settings } = useSettings();
  const swap = seriesFirst && !!showName;
  const main = swap ? showName : title;
  const above = swap || logo ? undefined : showName;
  const beside = swap
    ? [title, subtitle?.replace(`${showName} · `, "")]
        .filter((line) => line && line !== showName)
        .join(" · ")
    : subtitle !== above
      ? subtitle
      : undefined;
  const size = (px: number) => ({ fontSize: `${Math.round(px * scale)}px` });
  const name = <span className="font-semibold text-white">{main}</span>;
  const said = !!quality && !!streamLine?.includes(quality);
  return (
    <>
      {above && (
        <div style={size(12)} className="truncate text-white/60">
          {above}
        </div>
      )}
      {logo ? (
        <div className="flex flex-col items-start gap-1">
          <TitleWordmark
            key={logo}
            src={logo}
            alt={main}
            maxHeight={Math.round(42 * scale)}
            fallback={
              <div style={size(14)} className="truncate leading-normal">
                {name}
              </div>
            }
          />
          {beside && (
            <span style={size(13)} className="max-w-full truncate text-white/60">
              {beside}
            </span>
          )}
        </div>
      ) : (
        <div style={size(14)} className="truncate leading-[1.43]">
          {name}
          {beside && <span className="ms-1.5 text-white/60">{beside}</span>}
        </div>
      )}
      {streamLine && <div className="mt-0.5 truncate text-[12px] text-white/45">{streamLine}</div>}
      {!said && <StreamQualityLine quality={quality} />}
      {settings.showQualityInfo && (
        <div className="mt-1 flex items-center gap-1.5">
          <QualityInfo labels={badges} show={active} />
        </div>
      )}
    </>
  );
}
