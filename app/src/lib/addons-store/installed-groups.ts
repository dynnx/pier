import type { AddonCover } from "./link-kind";

/** The groups of the Installed page, from the top. */
export const INSTALLED_GROUPS = [
  "anime",
  "manga",
  "video",
  "books",
  "live",
  "subtitles",
  "sites",
  "other",
] as const;
export type InstalledGroup = (typeof INSTALLED_GROUPS)[number];

/** Which group wins when an add-on does several things: films before the anime among them. */
const FIRST: [AddonCover, InstalledGroup][] = [
  ["video", "video"],
  ["anime", "anime"],
  ["manga", "manga"],
  ["comics", "manga"],
  ["books", "books"],
  ["live", "live"],
  ["sports", "live"],
  ["subtitles", "subtitles"],
  ["sites", "sites"],
];

export const groupOf = (covers: readonly AddonCover[]): InstalledGroup =>
  FIRST.find(([cover]) => covers.includes(cover))?.[1] ?? "other";

/** Every add-on once, in the order it came in. Groups with nothing in them are left out. */
export const groupInstalled = <Row extends { covers: readonly AddonCover[] }>(
  rows: Row[],
): { id: InstalledGroup; rows: Row[] }[] =>
  INSTALLED_GROUPS.map((id) => ({
    id,
    rows: rows.filter((row) => groupOf(row.covers) === id),
  })).filter((group) => group.rows.length);
