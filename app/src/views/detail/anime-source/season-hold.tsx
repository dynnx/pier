import { useT } from "@/lib/i18n";
import { useView } from "@/lib/view";
import { rowsToHold } from "@/lib/season-switch";
import { EpisodeGridSkeleton } from "../episode-grid-skeleton";
import type { PickerItem } from "../series-episodes/season-arc-picker";
import type { FranchiseEntry } from "@/lib/providers/anime-detail";
import { AnimeSeasonPicker } from "../anime-episodes/anime-season-picker";
import { SeasonStepper } from "../season-stepper";
import { SeasonLine } from "./season-line";

type Hold = {
  to: string;
  titleId: string;
  key: string;
  items: PickerItem[];
  /** The seasons stood behind the arrows. */
  steps?: { keys: string[]; franchise: FranchiseEntry[] };
};
let picked: Omit<Hold, "to"> | null = null;
let hold: Hold | null = null;

/** A season was pressed. Whether it has a page of its own is only known a moment later. */
export const seasonPicked = (of: Omit<Hold, "to">) => {
  picked = of;
};
/** It has one: until that page knows its seasons, it shows the ones that were there. */
export const seasonOpens = (to: string) => {
  hold = picked && { ...picked, to };
};
export const heldSeasons = (id: string): Hold | null => (hold?.to === id ? hold : null);

/** The seasons stay with the new one marked, and its episodes have their place, while it loads. */
export function HeldSeasons({ of }: { of: Hold }) {
  const t = useT();
  const { openMeta } = useView();
  const open = (key: string) => {
    if (key === of.key) return;
    const item = of.items.find((i) => i.key === key);
    const meta =
      of.steps?.franchise.find((f) => f.meta.id === key)?.meta ??
      (item && /^kitsu:\d+$/.test(key)
        ? { id: key, type: "series" as const, name: item.name, poster: item.poster }
        : null);
    if (!meta) return;
    seasonPicked({ ...of, key });
    seasonOpens(key);
    openMeta(meta, { exact: true });
  };
  const count = of.items.find((i) => i.key === of.key)?.count;
  return (
    <div data-season-hold="" className="flex flex-col gap-6">
      <div data-scroll-anchor="detail-episodes" className="flex flex-col gap-4">
        <div className="flex min-h-10 items-start justify-between gap-4">
          <h3 className="shrink-0 pt-1 text-[22px] font-medium tracking-tight text-ink">
            {t("Episodes")}
          </h3>
          <div className="flex min-w-0 items-center justify-end gap-2">
            {of.steps && (
              <SeasonStepper keys={of.steps.keys} activeKey={of.key} onSelect={open}>
                <AnimeSeasonPicker
                  franchise={of.steps.franchise}
                  activeEntryId={of.key}
                  onSelectEntry={open}
                />
              </SeasonStepper>
            )}
          </div>
        </div>
      </div>
      <SeasonLine titleId={of.titleId} items={of.items} activeKey={of.key} onSelect={open} />
      <EpisodeGridSkeleton count={rowsToHold(count)} />
    </div>
  );
}
