const PAGES = new Set(["kids", "meta", "picker", "grid", "folder-hub", "collection"]);

/** Whether a player fills the page. In its own small window it leaves the page behind it in use. */
export const fillsPage = (
  player: { sportsDocked?: boolean; pipDocked?: boolean; pageDocked?: boolean } | null | undefined,
): boolean => !!player && !player.sportsDocked && !player.pipDocked && !player.pageDocked;

const SOUND = /\.(?:mp3|m4a|m4b|aac|flac|ogg|oga|opus|wav)$/i;

/** Whether what plays takes the whole screen. Sound alone, as an audiobook, only fills the window. */
export const fillsScreen = (
  player: (NonNullable<Parameters<typeof fillsPage>[0]> & { ownServer?: object; url?: string }) | null | undefined,
): boolean =>
  !!player &&
  fillsPage(player) &&
  !player.ownServer &&
  !SOUND.test((player.url ?? "").split(/[?#]/)[0]);

/** Whether this page is none for a child, so that it goes back to Kids. A film is left alone. */
export const childMustLeave = (page: string, player: Parameters<typeof fillsPage>[0]): boolean =>
  !fillsPage(player) && !PAGES.has(page);
