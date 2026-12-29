import type { Settings } from "@/lib/settings/types";
import { TOP_BAR_STYLES, type TopBarStyle } from "@/lib/theme";
import { bpInOrder, type BpNavKind } from "./bp-studio-places";

// Settings → Appearance → Top bar style: how Studio's menu across the top looks, and
// which pages stand in it. "full" is the bar with everything (bp-studio-bar.tsx), the
// others are bp-bar.tsx with a short row of rooms and the rest under More.

/** The style to draw. Never picked, or a name this build does not know, is the icons. */
export function bpBarStyle(s: { theme: Pick<Settings["theme"], "topBarStyle"> }): TopBarStyle {
  const saved = s.theme.topBarStyle;
  return saved && TOP_BAR_STYLES.includes(saved) ? saved : "icons";
}

const ROOMS: readonly BpNavKind[] = [
  "home",
  "movies",
  "shows",
  "anime",
  "manga",
  "sports",
  "live",
  "library",
];

const UNDER_MORE: readonly BpNavKind[] = [
  "discover",
  "collections",
  "more-downloads",
  "more-books",
  "more-audiobooks",
  "more-calendar",
  "more-kids",
  "more-sites",
  "more-addons",
  "more-extensions",
  "more-together",
  "more-phone",
  "more-account",
];

/** The headings over More's columns. Browse is first, and has every page without a place. */
export type BpMoreGroupId = "browse" | "sources" | "connect";
export type BpMoreParts = {
  groups: { id: BpMoreGroupId; columns: BpNavKind[][] }[];
  /** The line under the columns. */
  foot: BpNavKind[];
};

const SOURCES: readonly BpNavKind[] = ["more-addons", "more-extensions"];
const CONNECT: readonly BpNavKind[] = ["more-together", "more-phone"];
const FOOT: readonly BpNavKind[] = ["more-account", "settings", "more"];
/** Up to this many pages stand in one column. */
const ONE_COLUMN = 4;

/** More as it is drawn: short columns under a heading, and what is about the app itself below. */
export function bpMoreParts(kinds: readonly BpNavKind[]): BpMoreParts {
  const here = (of: readonly BpNavKind[]) => kinds.filter((kind) => of.includes(kind));
  const placed = [...SOURCES, ...CONNECT, ...FOOT];
  const browse = kinds.filter((kind) => !placed.includes(kind));
  const half = browse.length > ONE_COLUMN ? Math.ceil(browse.length / 2) : browse.length;
  const groups: BpMoreParts["groups"] = [
    { id: "browse", columns: [browse.slice(0, half), browse.slice(half)] },
    { id: "sources", columns: [here(SOURCES)] },
    { id: "connect", columns: [here(CONNECT)] },
  ];
  return {
    groups: groups
      .map(({ id, columns }) => ({ id, columns: columns.filter((column) => column.length > 0) }))
      .filter((group) => group.columns.length > 0),
    foot: here(FOOT),
  };
}

export type BpBarPlaces = {
  search: boolean;
  rooms: BpNavKind[];
  more: BpNavKind[];
  /** Every page the bar leads to, as the page keys walk them. Search is last: it would stop them by typing. */
  kinds: BpNavKind[];
};

/**
 * What stands in the bar and what goes under More, out of the pages this profile can open.
 * A menu order the person made moves the rooms it names among themselves. A page without a
 * place goes under More, so nothing can end up without a way in. The old More page is
 * listed only when the menu leaves one of its rooms out, as the last row.
 */
export function bpBarPlaces(
  open: readonly BpNavKind[],
  order: readonly string[],
  allRooms: readonly BpNavKind[],
): BpBarPlaces {
  const rooms = bpInOrder(
    ROOMS.filter((kind) => open.includes(kind)),
    order,
  );
  const placed = new Set<BpNavKind>([...ROOMS, ...UNDER_MORE, "search", "settings", "more"]);
  const listed = [
    ...bpInOrder(
      [
        ...UNDER_MORE.filter((kind) => open.includes(kind)),
        ...[...new Set(open)].filter((kind) => !placed.has(kind)),
      ],
      order,
    ),
    ...open.filter((kind) => kind === "settings"),
    ...open.filter((kind) => kind === "more" && allRooms.some((room) => !open.includes(room))),
  ];
  // The page keys walk them the way they stand on the screen.
  const parts = bpMoreParts(listed);
  const more = [...parts.groups.flatMap((group) => group.columns.flat()), ...parts.foot];
  const search = open.includes("search");
  return {
    search,
    rooms,
    more,
    kinds: [...rooms, ...more, ...(search ? ["search" as const] : [])],
  };
}
