// The place with Pier's mark and name in every menu style, open and folded.
import { act, app, openFirstRun } from "./first-run-dom.tsx";

const { StudioRail } = await import("../../src/chrome/studio/studio-rail.tsx");
const { Sidebar } = await import("../../src/chrome/sidebar.tsx");
const { SideRail } = await import("../../src/chrome/siderail.tsx");
const { RoyalTopbar } = await import("../../src/chrome/royal-topbar.tsx");
const { ForestSidebar } = await import("../../src/chrome/forest-sidebar.tsx");
const { NordSidebar } = await import("../../src/chrome/nord-sidebar.tsx");
const { DraculaSidebar } = await import("../../src/chrome/dracula-sidebar.tsx");
const { TopDock } = await import("../../src/chrome/topdock.tsx");
const { CinematicOverlay } = await import("../../src/chrome/cinematic-overlay.tsx");
const { DvrProvider } = await import("../../src/lib/dvr/provider.tsx");
const { DEFAULT_THEME } = await import("../../src/lib/theme.ts");

const studio = { fold: { studioMenuHidden: true }, open: { studioMenuHidden: false } };
const side = { fold: { sidebarCollapsed: true }, open: { sidebarCollapsed: false } };
const crunch = { theme: { ...DEFAULT_THEME, preset: "crunch" } };
export const MENUS = [
  { name: "Classic", Menu: StudioRail, settings: {}, ...studio },
  { name: "Floating", Menu: StudioRail, settings: { studioMenuStyle: "floating" }, ...studio },
  { name: "Harbor classic", Menu: Sidebar, settings: {}, ...side },
  { name: "Siderail", Menu: SideRail, settings: {}, ...side },
  { name: "Forest", Menu: ForestSidebar, settings: {}, ...side },
  { name: "Nord", Menu: NordSidebar, settings: {}, ...side },
  { name: "Dracula", Menu: DraculaSidebar, settings: {}, ...side },
  // Bars at the top do not fold. Two of them have the name only with the Crunch theme.
  { name: "Royal", Menu: RoyalTopbar, settings: {}, open: {}, fold: null },
  { name: "Dock", Menu: TopDock, settings: crunch, open: {}, fold: null },
  { name: "Cinematic", Menu: CinematicOverlay, settings: crunch, open: {}, fold: null },
];

/** What the menu holds, open and then folded. */
export async function withMenu(
  menu: (typeof MENUS)[number],
  body: (folded: boolean) => void,
) {
  const setup = () => (
    <DvrProvider>
      <menu.Menu />
    </DvrProvider>
  );
  const { unmount } = await openFirstRun({ ...menu.settings, ...menu.open }, {}, { setup });
  try {
    body(false);
    if (!menu.fold) return;
    await act(() => app.settings.update(menu.fold!));
    body(true);
  } finally {
    await unmount();
  }
}
