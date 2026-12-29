import { useT } from "@/lib/i18n";
import { getGroupLabel, type LeagueDef } from "@/lib/sports/espn";
import { SportsSelect } from "../sports-select";

const EVERYTHING = "all";
const EXPLORE = "explore";

/** Every sport the person picked, one at a time or together, and the way to all others. */
export function YourSportsMenu({
  groups,
  value,
  onPick,
  onExplore,
}: {
  groups: { key: string; label: string; labelEn: string; labelRu?: string }[];
  value: LeagueDef["group"];
  onPick: (group: string) => void;
  onExplore: () => void;
}) {
  const t = useT();
  return (
    <SportsSelect
      className="spg-menu"
      ariaLabel={t("Filter by sport")}
      value={value}
      onChange={(next) => (next === EXPLORE ? onExplore() : onPick(next))}
      options={[
        { value: EVERYTHING, label: t("Your sports") },
        ...groups.map((group) => ({ value: group.key, label: getGroupLabel(group) })),
        { value: EXPLORE, label: t("All sports") },
      ]}
    />
  );
}
