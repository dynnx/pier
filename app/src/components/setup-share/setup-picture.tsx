import { MoreHorizontal } from "lucide-react";
import type { CSSProperties, ReactNode } from "react";
import { useSidebarNavigation } from "@/chrome/context-page-navigation";
import { resolveSidebarNavigation } from "@/chrome/navigation-policy";
import { NAV_ITEMS, type NavItemId } from "@/chrome/nav-items";
import { groupRailEntries } from "@/chrome/studio/rail-groups";
import { railIcon } from "@/chrome/studio/rail-icons";
import { splitTopBar } from "@/chrome/studio/top-nav-model";
import { menuLook } from "@/chrome/studio/rail-open";
import type { CustomTheme } from "@/lib/custom-themes";
import { HOME_ROWS_OFF_AT_FIRST } from "@/lib/home-customization";
import { readTiles, type HomeTile } from "@/lib/home-tiles";
import { useT } from "@/lib/i18n";
import { loadInstalled } from "@/lib/addon-store";
import { useSettingsPreviewArt } from "@/lib/settings-preview-art";
import type { Settings } from "@/lib/settings";
import {
  activePreset,
  CHARCOAL,
  drawnPreset,
  CLASSIC_THEME_ID,
  FONT_PAIRS,
  isLightColor,
  resolveTokens,
  studioMenuPosition,
} from "@/lib/theme";
import { HarborMark } from "@/components/icons/harbor-mark";
import { PreviewImage } from "@/views/settings/preview-image";
import { rowTitle } from "./row-title";

/** Drawn as if the window were this wide, at whatever size there is. */
const WIDE = 1280;
const u = (px: number) => `${(px / WIDE) * 100}cqw`;
/** What Home opens with for somebody who never put it in an order. */
const FIRST_ROWS = ["cm-top-movies", "anime-season", "cm-popular", "cm-trending-tv"];
const BUILT_IN = NAV_ITEMS.map((item) => item.id);
const SHORT_NAMES: Record<string, string> = { "nav.shows": "TV", "nav.library": "Library" };
const NOT_ROWS = new Set(["hero", "cw", "collections", "streaming"]);

/** The rows this Home shows, in their order. */
export function shownRows(rows: Settings["homeRows"]): string[] {
  const order = rows.order.length > 0 ? rows.order : FIRST_ROWS;
  return order.filter(
    (key) =>
      !NOT_ROWS.has(key) &&
      !rows.hidden.includes(key) &&
      (!HOME_ROWS_OFF_AT_FIRST.has(key) || rows.shown?.includes(key)),
  );
}

/** What stands in the menu for this person, at the side or at the top. */
export function useMenuOf({ navCustomization, theme }: Settings): { id: string; name: string }[] {
  const t = useT();
  const { items, policy } = useSidebarNavigation();
  const entries = resolveSidebarNavigation(items, navCustomization, policy);
  const top = studioMenuPosition(theme) === "top";
  const named = ({ item }: { item: { id: string; label: string } }) => ({
    id: item.id,
    name: t(SHORT_NAMES[item.label] ?? item.label),
  });
  if (top) {
    const { rooms, more } = splitTopBar(entries, BUILT_IN);
    return [...rooms.map(named), ...(more.length > 0 ? [{ id: "more", name: t("More") }] : [])];
  }
  const { pinned, groups } = groupRailEntries(entries);
  return [
    ...pinned.map(named),
    ...groups
      .filter((group) => group.entries.length > 0)
      .map(({ id }) => ({ id, name: t(id === "library" ? "Library" : "More") })),
  ];
}

/** Home as these settings draw it. `made`: a theme that is not saved yet. */
export function SetupPicture({
  settings,
  made,
  className = "",
}: {
  settings: Settings;
  made?: CustomTheme | null;
  className?: string;
}) {
  const t = useT();
  const art = useSettingsPreviewArt();
  const menu = useMenuOf(settings);
  const { theme, homeRows: rows } = settings;
  const preset = made ? drawnPreset(made as never, theme.ownLayouts) : activePreset(theme);
  const top = studioMenuPosition(theme) === "top";
  const look = menuLook(settings.studioMenuStyle);
  const charcoal = !top && look === "classic" && theme.preset === "studio";
  const tokens = { ...(made?.tokens ?? resolveTokens(theme)), ...(charcoal && CHARCOAL) };
  const fonts = FONT_PAIRS[preset?.fontPair ?? theme.fontPair] ?? FONT_PAIRS["sentient-switzer"];
  // Studio sets titles in the font of the text (themes/studio/polish.css).
  const studio = !preset || preset.layout === "studio";
  const full = studio ? settings.heroFullStudio : settings.heroFull;
  const titles = studio && theme.preset !== CLASSIC_THEME_ID ? fonts.sans : fonts.display;
  const wallpaper = theme.backgroundImage ?? preset?.background?.image ?? null;
  const gradient = !!wallpaper && /^(linear|radial|conic)-gradient/.test(wallpaper);

  const names = menu.map(({ id, name }) => (
    <span
      key={id}
      className="flex min-w-0 items-center"
      data-first={id === "home" || undefined}
      style={{ gap: u(14) }}
    >
      {!top && (
        <span
          className="grid shrink-0 place-items-center [&_svg]:h-full [&_svg]:w-full"
          style={{ width: u(18), height: u(18) }}
        >
          {id === "more" ? <MoreHorizontal /> : railIcon(id as NavItemId, false)}
        </span>
      )}
      <span className="truncate">{name}</span>
    </span>
  ));
  const tile = settings.rowCardStyle === "tv";
  const scale = settings.posterScale || 1;
  const radius = settings.posterRadius;

  const cards = (from: number, wide = tile, ranked = false) => (
    <div className="flex" style={{ gap: u(14) }}>
      {Array.from({ length: 9 }, (_, i) => (
        <span
          key={i}
          className="relative shrink-0"
          style={{ width: u((wide ? 268 : 148) * scale) }}
        >
          <PreviewImage
            src={wide ? art.stills[(from + i) % 6] : art.posters[(from + i) % 8]}
            className={`block w-full object-cover ${wide ? "aspect-video" : "aspect-[2/3]"}`}
            style={{ borderRadius: u(radius) }}
          />
          {ranked && (
            <span
              className="absolute bottom-0 font-display font-bold text-ink"
              style={{ insetInlineStart: u(6), fontSize: u(58), lineHeight: 0.9 }}
            >
              {i + 1}
            </span>
          )}
        </span>
      ))}
    </div>
  );
  const shelf = (key: string, title: string, children: ReactNode) => (
    <div
      key={key}
      className="flex min-w-0 shrink-0 flex-col overflow-hidden"
      style={{ gap: u(11) }}
    >
      <span
        className="truncate font-semibold text-ink"
        style={{
          fontFamily: titles,
          fontSize: u(21 * (settings.rowTitleScale || 1)),
          lineHeight: 1.25,
        }}
      >
        {title}
      </span>
      {children}
    </div>
  );
  const addons = loadInstalled();
  const named = (key: string) => rowTitle(key, rows, addons, t) ?? t("Row from an add-on");
  const row = (key: string, at: number, shape?: HomeTile["look"]) =>
    shelf(
      `${key}${at}`,
      named(key),
      cards(
        at * 3 + 1,
        shape === "wide" || (tile && shape !== "posters"),
        shape === "top10" || (!shape && (rows.numerals?.includes(key) || key === "cm-top-movies")),
      ),
    );
  const banner = (height: number, at = 0) => (
    <div
      key={`banner${at}`}
      className="relative shrink-0 overflow-hidden"
      style={{ height: u(height), borderRadius: full ? 0 : u(18) }}
    >
      <PreviewImage
        src={art.stills[at % 6]}
        className="absolute inset-0 h-full w-full object-cover"
      />
      <span className="absolute inset-0 bg-gradient-to-t from-canvas/80 to-transparent" />
      <span
        className="absolute flex items-center"
        style={{ insetInlineStart: u(34), bottom: u(30), gap: u(12) }}
      >
        <span
          className="bg-ink"
          style={{ width: u(118), height: u(38), borderRadius: u(rows.playButtonSquare ? 8 : 99) }}
        />
        <span
          className="bg-ink/25"
          style={{ width: u(38), height: u(38), borderRadius: u(rows.playButtonSquare ? 8 : 99) }}
        />
      </span>
    </div>
  );
  const tiles = readTiles(rows.tiles);
  const draw = (one: HomeTile, at: number) => {
    if (one.kind === "banner") return banner(one.look === "slim" ? 170 : 330, at);
    if (one.kind === "row") return row(one.source!, at, one.look);
    if (one.kind === "continue") return shelf(one.id, t("Continue Watching"), cards(at, true));
    if (one.kind === "page") {
      const page = NAV_ITEMS.find((item) => item.id === one.source);
      return (
        <div
          className="flex items-center overflow-hidden bg-elevated font-medium"
          style={{ height: u(76), padding: `0 ${u(22)}`, borderRadius: u(18), gap: u(16) }}
        >
          {page && (
            <span
              className="grid shrink-0 [&_svg]:h-full [&_svg]:w-full"
              style={{ width: u(24), height: u(24) }}
            >
              {railIcon(page.id, false)}
            </span>
          )}
          <span className="truncate" style={{ fontSize: u(17) }}>
            {page && t(page.label)}
          </span>
        </div>
      );
    }
    const title = t(one.kind === "streaming" ? "Streaming services" : "Collections");
    return shelf(one.id, title, cards(at + 2, true));
  };
  const watching =
    !rows.hidden.includes("cw") && shelf("cw", t("Continue Watching"), cards(2, true));
  const hero = !rows.hidden.includes("hero") && banner(full ? 400 : 340);
  const home = rows.tilesOn ? (
    <div className="grid grid-cols-12" style={{ gap: u(28) }}>
      {tiles.slice(0, 12).map((one, i) => (
        <div
          key={one.id}
          className="min-w-0"
          style={{ gridColumn: `span ${{ full: 12, half: 6, third: 4 }[one.size]}` }}
        >
          {draw(one, i)}
        </div>
      ))}
    </div>
  ) : (
    <>
      {rows.cwTop && watching}
      {hero}
      {!rows.cwTop && watching}
      {shownRows(rows)
        .slice(0, 4)
        .map((key, i) => row(key, i))}
    </>
  );

  return (
    <div
      role="img"
      aria-label={t("Picture of this Home")}
      dir={undefined}
      className={`relative isolate aspect-[16/10] w-full overflow-hidden bg-canvas text-ink ${className}`}
      style={
        {
          ...tokens,
          "--font-display": fonts.display,
          "--font-sans": fonts.sans,
          fontFamily: fonts.sans,
          containerType: "inline-size",
          colorScheme: isLightColor(tokens["--color-canvas"]) ? "light" : "dark",
        } as CSSProperties
      }
    >
      {wallpaper && wallpaper !== "none" && (
        <span className="absolute inset-0 -z-10">
          <span
            className="absolute inset-0 bg-cover bg-center"
            style={
              gradient
                ? { background: wallpaper }
                : { backgroundImage: `url(${JSON.stringify(wallpaper)})` }
            }
          />
          {!gradient && (
            <span
              className="absolute inset-0 bg-canvas"
              style={{ opacity: theme.backgroundDim ?? 0.65 }}
            />
          )}
        </span>
      )}
      <div aria-hidden className={`pointer-events-none flex h-full ${top ? "flex-col" : ""}`}>
        {top ? (
          <div
            className="flex shrink-0 items-center justify-center text-ink-subtle [&>[data-first]]:text-ink"
            style={{ gap: u(30), height: u(62), fontSize: u(15.5) }}
          >
            {names}
          </div>
        ) : (
          <div
            className={`flex shrink-0 flex-col font-medium text-ink-subtle [&>[data-first]]:text-ink ${
              look === "classic" ? "" : "bg-surface"
            }`}
            style={{
              width: u(look === "classic" ? 196 : 176),
              margin: look === "classic" ? 0 : u(14),
              padding: `${u(34)} ${u(24)}`,
              borderRadius: u(16),
              gap: u(22),
              fontSize: u(16),
              lineHeight: 1.3,
            }}
          >
            <span className="shrink-0 text-ink" style={{ width: u(34), height: u(34) }}>
              <HarborMark className="h-full w-full" />
            </span>
            {names}
          </div>
        )}
        <div
          className="flex min-w-0 flex-1 flex-col"
          style={{
            gap: u(28),
            padding: full && !top ? 0 : `${u(top ? 0 : 20)} ${u(28)}`,
          }}
        >
          {home}
        </div>
      </div>
    </div>
  );
}
