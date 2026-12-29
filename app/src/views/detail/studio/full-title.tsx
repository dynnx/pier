import { createContext, useCallback, useContext, useMemo, useState, type ReactNode } from "react";
import { useSettings, type Settings } from "@/lib/settings";

type Layout = Settings["episodeLayout"];
type Full = { layout: Layout; setLayout: (layout: Layout) => void };

/** Set while the title fills the window (Studio's "Full screen"). */
const FullTitle = createContext<Full | null>(null);

/**
 * Around the title's page. Full screen shows episodes as a row of cards, whatever the list in the
 * pop-out looks like; another layout picked there counts for this title only and is not saved.
 */
export function FullTitleProvider({ full, children }: { full: boolean; children: ReactNode }) {
  const [layout, setLayout] = useState<Layout>("strip");
  const value = useMemo(() => (full ? { layout, setLayout } : null), [full, layout]);
  return <FullTitle.Provider value={value}>{children}</FullTitle.Provider>;
}

export const useFullTitle = (): boolean => useContext(FullTitle) !== null;

/** How this page lists its episodes, and how to change that. */
export function useEpisodeLayout(): [Layout, (layout: Layout) => void] {
  const full = useContext(FullTitle);
  const { settings, update } = useSettings();
  const save = useCallback((episodeLayout: Layout) => update({ episodeLayout }), [update]);
  return full ? [full.layout, full.setLayout] : [settings.episodeLayout, save];
}

/** A card in a sideways row of episodes: wide in full screen, small everywhere else. */
export function useStripCardWidth(): number | string {
  const full = useFullTitle();
  const scale = useSettings().settings.episodeCardScale || 1;
  return full ? `calc(var(--title-card-w) * ${scale})` : Math.round(244 * scale);
}
