import { useLocalDay } from "@/hooks/use-local-day";
import { festiveGreeting, isFestiveSeason } from "@/lib/festive";
import { SEASON_COLORS, shownSeason, type Season } from "@/lib/season";
import { useSettings } from "@/lib/settings";
import { useBpT } from "./bp-i18n";
import { useBpStudio } from "./studio";

// Lying snow, painted once behind the rows. The other apps let it fall, which a television
// stick would have to draw again for every frame.
const FLAKES = [
  [24, 38, 2],
  [96, 12, 1.4],
  [160, 66, 2.6],
  [238, 24, 1.6],
  [292, 92, 2],
  [52, 128, 1.5],
  [122, 162, 2.2],
  [206, 138, 1.3],
  [270, 186, 2.4],
  [18, 214, 1.8],
  [88, 250, 1.4],
  [176, 232, 2],
  [246, 282, 1.6],
  [140, 300, 2.4],
]
  .map(([x, y, r]) => `<circle cx='${x}' cy='${y}' r='${r}'/>`)
  .join("");
const SNOW = `url("data:image/svg+xml,${encodeURIComponent(
  `<svg xmlns='http://www.w3.org/2000/svg' width='320' height='320' fill='#fff' fill-opacity='.34'>${FLAKES}</svg>`,
)}")`;

/** Two soft lights in the season's own colors, painted once like the snow. */
const glow = (season: Season): string => {
  const [near, far] = SEASON_COLORS[season].map((color) => color.replace(")", " / 0.34)"));
  return `radial-gradient(70% 60% at 88% 0%, ${near}, transparent), radial-gradient(60% 55% at 6% 100%, ${far}, transparent)`;
};
const LOOK: Record<Season, string> = {
  winter: SNOW,
  halloween: glow("halloween"),
  summer: glow("summer"),
};

/**
 * The seasonal look on Home, standing still, and from 1 December to 6 January the days until
 * Christmas. Both have the same switch as in the other apps.
 */
export function BpFestive({
  over,
  away,
}: {
  /** Over the corner of the big title rather than on a line of its own. */
  over?: boolean;
  /** Scrolled down, where the corner belongs to the rows. */
  away?: boolean;
}) {
  const t = useBpT();
  const studio = useBpStudio();
  const { settings } = useSettings();
  const today = useLocalDay(true);
  if (!studio || settings.homeMode === "classic") return null;
  const season = shownSeason(settings, today);
  const greeting = settings.festiveCountdown && isFestiveSeason(today) ? festiveGreeting(t, today) : undefined;
  const line = "text-[clamp(15px,2.2vh,25px)] font-medium text-ink";
  return (
    <>
      {season && (
        <div
          aria-hidden
          className="pointer-events-none absolute inset-0"
          style={{ backgroundImage: LOOK[season] }}
        />
      )}
      {greeting &&
        (over ? (
          !away && (
            <p
              className={`pointer-events-none absolute end-[var(--bp-gutter)] top-[calc(var(--bp-page-top)+8px)] z-30 ${line}`}
            >
              {greeting}
            </p>
          )
        ) : (
          <p className={`relative shrink-0 px-[var(--bp-gutter)] pb-[6px] ${line}`}>{greeting}</p>
        ))}
    </>
  );
}
