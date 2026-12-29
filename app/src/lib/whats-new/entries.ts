import type { NavItemId } from "@/chrome/nav-items";
import type { SettingsSection, View } from "@/lib/view";

/*
 * What came with the last big update, shown by the "What's new" page.
 *
 * One more thing: an entry here, its words in i18n/locales/<language>/whats-new.ts
 * (whatsNew.<id> and whatsNew.<id>.line, and .where when it has a `where`), and its picture as
 * assets/whats-new/<id>.webp, 960 by 600. Pictures show only made-up titles or Pier's own artwork.
 *
 * The next big update: a new name in seen.ts and other entries here.
 */
type Go =
  | { to: "view"; view: View }
  | { to: "settings"; section: SettingsSection; tab?: string; anchor: string }
  | { to: "radio" }
  | { to: "together" }
  | { to: "subling"; path: string };

export type WhatsNewEntry = {
  id: string;
  /** A file of the feature. Without it the feature isn't in this Pier, and neither is the entry. */
  file: Record<string, unknown>;
  /** One of the large ones at the top. */
  big?: true;
  /** The page of the menu it lives on. Hidden or locked there means not shown here. */
  page?: NavItemId;
  /** Where "Show me" leads. Without it there is only the line that says where it is. */
  go?: Go;
  /** Has a line that says where it is. A text is the name on the button there, for {name}. */
  where?: true | string;
};

// import.meta.env.DEV: `localStorage["pier.whats-new.all"]` shows every entry, to look at the page.
export const ENTRIES: readonly WhatsNewEntry[] = [
  {
    id: "opening",
    big: true,
    file: import.meta.glob("@/lib/opening.ts"),
    go: { to: "settings", section: "theme", tab: "logo", anchor: "artwork.title" },
  },
  {
    id: "radio",
    big: true,
    file: import.meta.glob("@/lib/live-radio/directory.ts"),
    page: "music",
    go: { to: "radio" },
  },
  {
    id: "wall",
    file: import.meta.glob("@/lib/search-wall.ts"),
    where: true,
  },
  {
    id: "matches",
    file: import.meta.glob("@/lib/sports/match-night.ts"),
    page: "sports",
    go: { to: "view", view: "sports" },
  },
  {
    id: "full",
    file: import.meta.glob("@/views/detail/anime-source/play-cover.tsx"),
    where: true,
  },
  {
    id: "light",
    file: import.meta.glob("@/lib/theme-ground.ts"),
    go: { to: "settings", section: "theme", tab: "theme", anchor: "Theme" },
  },
  {
    id: "filler",
    file: import.meta.glob("@/lib/anime-filler-marks.ts"),
    page: "anime",
    go: { to: "view", view: "anime" },
    where: true,
  },
  {
    id: "channels",
    file: import.meta.glob("@/lib/own-channels/store.ts"),
    page: "live",
    go: { to: "view", view: "live" },
    where: "New channel",
  },
  {
    id: "scene",
    file: import.meta.glob("@/lib/subtitles/scene-search.ts"),
    where: true,
  },
  {
    id: "recap",
    file: import.meta.glob("@/lib/recap/build.ts"),
    go: { to: "settings", section: "library", tab: "detail", anchor: "Spoilers" },
    where: true,
  },
  {
    id: "night",
    file: import.meta.glob("@/lib/swipe/night.ts"),
    go: { to: "together" },
    where: "Watch Together",
  },
  {
    id: "notes",
    file: import.meta.glob("@/lib/together/notes.ts"),
    go: { to: "settings", section: "playerLayout", anchor: "While you watch" },
  },
  {
    id: "poster",
    file: import.meta.glob("@/lib/title-art.ts"),
    where: "titleArt.change",
  },
  {
    id: "home",
    file: import.meta.glob("@/lib/home-moods.ts"),
    page: "home",
    go: { to: "view", view: "home" },
  },
  {
    id: "source",
    file: import.meta.glob("@/lib/source-reason.ts"),
    go: {
      to: "settings",
      section: "streaming",
      tab: "services",
      anchor: "Where titles play from",
    },
    where: true,
  },
  {
    id: "voices",
    file: import.meta.glob("@/lib/stream-voices.ts"),
    page: "anime",
    go: { to: "view", view: "anime" },
    where: "Choose by hand",
  },
  {
    id: "order",
    file: import.meta.glob("@/lib/watch-order.ts"),
    page: "anime",
    go: { to: "view", view: "anime" },
    where: true,
  },
  {
    id: "panels",
    file: import.meta.glob("@/lib/manga/panels/find.ts"),
    page: "manga",
    go: { to: "view", view: "manga" },
    where: true,
  },
  {
    id: "moments",
    file: import.meta.glob("@/lib/sports/match-moments.ts"),
    page: "sports",
    go: { to: "view", view: "sports" },
    where: true,
  },
  {
    id: "words",
    file: import.meta.glob("@/lib/subling/met.ts"),
    page: "subling",
    go: { to: "subling", path: "library/library.html#words" },
  },
  {
    id: "setup",
    file: import.meta.glob("@/lib/setup-share/share.ts"),
    go: { to: "settings", section: "theme", tab: "share", anchor: "Share your setup" },
  },
  {
    id: "plays",
    file: import.meta.glob("@/lib/first-run/sources.ts"),
    // Setup asks once; afterwards the same switches are here.
    go: {
      to: "settings",
      section: "streaming",
      tab: "services",
      anchor: "Where titles play from",
    },
  },
];
