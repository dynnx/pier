import type { NavCustomization, NavItemId } from "@/chrome/nav-items";

/*
 * "What are you into?" is Pier's own menu: what is not chosen is hidden there, as with Settings,
 * Menu. Pages that were not offered stay as they are.
 */

export const INTERESTS: NavItemId[] = [
  "anime",
  "movies",
  "shows",
  "manga",
  "ebook",
  "live",
  "sports",
  "games",
  "music",
];

/** Chosen before anybody says something. */
export const FIRST_INTERESTS: NavItemId[] = ["anime", "movies", "shows"];

/** Somebody changed what the menu shows. */
export const touchedNav = (nav: Pick<NavCustomization, "hidden">) => nav.hidden.length > 0;

/** What is chosen at first: the usual three, or, in a menu somebody already uses, what it shows. */
export const interestsOf = (
  nav: Pick<NavCustomization, "hidden">,
  offered: NavItemId[],
  used: boolean,
): NavItemId[] =>
  used || touchedNav(nav)
    ? offered.filter((id) => !nav.hidden.includes(id))
    : FIRST_INTERESTS.filter((id) => offered.includes(id));

export const navWithInterests = (
  nav: NavCustomization,
  offered: NavItemId[],
  into: string[],
): NavCustomization => ({
  ...nav,
  hidden: [
    ...nav.hidden.filter((id) => !offered.includes(id as NavItemId)),
    ...offered.filter((id) => !into.includes(id)),
  ],
});
