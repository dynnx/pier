import { keepOwn } from "./backup-own-entries";
import type { Settings } from "./settings/types";

// What may go into a backup that travels over the Wi-Fi as it is. Anything that isn't
// named here stays out, so a key that is stored tomorrow can't slip in.
const ALLOWED = [
  // Looks
  "harbor.theme",
  "harbor.theme.bg",
  "harbor.custom-themes.v1",
  "harbor.pageRows.*",
  "harbor.pagecollrows.v1",
  "harbor.pinnedcatalogs.v1",
  "harbor.detailLayout*",
  "harbor.library.tab",
  "harbor.library.layout",
  "harbor.library.filters.*",
  "harbor.home.tiles.rows.v1.*",
  // Settings: more of them below
  "harbor.settingsNew.v1",
  "harbor.parental",
  "harbor.kids.age",
  // Profiles
  "harbor.profiles.v1",
  "harbor.profile.lastSelectAt",
  "harbor.pickerShown",
  // Lists
  "harbor.watchlist.*",
  "harbor.localwatchlist.*",
  "harbor.localcw.*",
  "harbor.favorites.*",
  "harbor.charfavorites.*",
  "harbor.library.local.v1",
  "harbor.library.local.removed.v1",
  "harbor.customlists*",
  "harbor.collections*",
  "harbor.ratings.v1*",
  "harbor.libraryAddScope.v1.*",
  // What was watched
  "harbor.resume*",
  "harbor.watchedFlag.*",
  "harbor.watchedby.v1*",
  "harbor.watchevents.v1*",
  "harbor.moviewatched.*",
  "harbor.manualwatched*",
  "harbor.manualunwatched*",
  "harbor.hiddenepisodes.v1*",
  "harbor.lastseason.v1*",
  "harbor.playback-history.v1*",
  "harbor.watchlistSeriesFinished.v1*",
  // Player
  "harbor.player.chrome.*",
  "harbor.player.prefs.v1*",
  "harbor.player.skipExitConfirm",
  "harbor.player.volume.v1*",
  "harbor.profileAudioVolume.v1",
  "harbor.sub.presets.v1",
  "harbor.subtitle.autosync.v1",
  "harbor.subtitle-menu-size-v1",
  "harbor.seek-step.*",
  // Feed and Discover
  "harbor.feed",
  "harbor.feed.*",
  "harbor.feed-prefs.*",
  "harbor.taste.split-at.v1",
  "harbor.discover.v1*",
  "harbor.discover.studioTab",
  "harbor.discover.surprise.*",
  // Live TV, without the playlists
  "harbor.iptv.favorites.*",
  "harbor.iptv.pins.v1",
  "harbor.iptv.groupPrefs.v1",
  "harbor.iptv.hiddenChannels.v1",
  "harbor.iptv.countryPrefs.v1",
  "harbor.iptv.epgmap.v1",
  "harbor.iptv.viewMode",
  "harbor.iptv.active",
  "harbor.guide.*",
  "harbor.radio.*",
  // Manga, without its sources
  "harbor.mangaread.*",
  "harbor.mangafav.*",
  "harbor.mangabookmarks.*",
  "harbor.mangalists.v1*",
  "harbor.manga.collections.v1",
  "harbor.manga.chaptersort.v1",
  "harbor.manga.chapterview",
  "harbor.manga.hiddenRows",
  "harbor.manga.langfilter.v1",
  "harbor.manga.reader.*",
  "harbor.manga.side.v1",
  // Chosen pictures
  "harbor.title-art.*",
  // Books
  "harbor.ebook.annotations.*",
  "harbor.ebook.bookmarks.*",
  "harbor.ebook.chapterview",
  "harbor.ebook.favorites.v1*",
  "harbor.ebook.library.v1*",
  "harbor.ebook.progress.*",
  "harbor.ebook.read-later.v1*",
  "harbor.ebook.reader.*",
  "harbor.ebook.resume.*",
  "harbor.novel.favorites.v1",
  "harbor.novel.library.v1",
  "harbor.novel.read-later.v1",
  // Sports
  "harbor.sports.favourites.v1*",
  "harbor.sports.follows.v1*",
  "harbor.sports.esports-teams.v1",
  "harbor.sports.drivers.v1",
  "harbor.sports.live-alerts.v1",
  "harbor.sports.close-games.v1",
  "harbor.sports.reminders.v1",
  "harbor.sports.team-reminders.v1",
  // Music and games
  "harbor.music.liked.v1",
  "harbor.music.liked-artists.v1*",
  "harbor.music.artist-blocks.v1*",
  "harbor.music.recents.v1",
  "harbor.music.tastes.v1",
  "harbor.music.volume.v1",
  "harbor.music.repeat.v1",
  "harbor.music.shuffle.v1",
  "harbor.games.collections.v1",
  "harbor.games.notes.v1",
  "harbor.games.saved.v1",
].map((name) => (name.endsWith("*") ? { start: name.slice(0, -1) } : { name }));

export const isListed = (key: string) =>
  ALLOWED.some(({ name, start }) => name === key || (start && key.startsWith(start)));

/** Lists that mean nothing without every address in them: they go whole or not at all. */
const WHOLE = ["harbor.pagecollrows.v1", "harbor.pinnedcatalogs.v1"];
export const isWhole = (key: string) => WHOLE.includes(key);

type Texts = {
  [K in keyof Settings]-?: Settings[K] extends boolean | number | null | undefined ? never : K;
}[keyof Settings];

// Switches and numbers always go. Of the rest only these: no key, no login, no server and
// nothing that somebody typed in for another program.
const SETTINGS = new Set<string>([
  "region",
  "preferredLanguages",
  "languagesSaid",
  "homeLanguages",
  "customPlaybackSpeeds",
  "customSleepMinutes",
  "harborAvatar",
  "harborColor",
  "streaming",
  "playerShellId",
  "playerAnime4kShaders",
  "playerAnime4kMode",
  "playerAnime4kTier",
  "preferredSubLangs",
  "preferredAudioLangs",
  "subFontColor",
  "subBorderColor",
  "subFontFamily",
  "customFonts",
  "subBoxColor",
  "subProvidersEnabled",
  "secondarySubLang",
  "trackBlockWords",
  "tmdbLanguage",
  "tmdbImageLangs",
  "nfoPosterSize",
  "nfoBackdropSize",
  "nfoLogoSize",
  "catalogsPinned",
  "catalogsHidden",
  "customHoverId",
  "cwSources",
  "defaultProfileId",
  "sportsLeagues",
  "sportsHiddenRows",
  "customLogoMark",
  "customLogoWordmark",
  "customAppIcon",
  "musicSpeedPresets",
  "metadataAddonOrder",
  "metadataSources",
  "startPage",
  "homeRows",
  "keptHomes",
  "navCustomization",
  "animeRows",
  "hotkeys",
  "playerHotkeyTooltipHidden",
  "animeFavoriteGenres",
  "animeExcludeOrigins",
  "animeAnilistRowsHidden",
  "animeMalRowsHidden",
  "streamPriority",
  "customStreamFilters",
  "activeStreamFilterId",
  "seekBarColor",
  "seekBarImage",
  "seekDotImage",
  "customCalendar",
  "studioRailFolded",
  "studioRailHidden",
  "libraryHiddenTabs",
  "cropMode",
  "customLists",
  "libraryGroups",
  "libraryGroupSections",
  // Choices out of a few words
  "spooktoberBanner",
  "christmasBanner",
  "seasonPick",
  "soundTheme",
  "animeCardRating",
  "qualityBadgeStyle",
  "posterEffect",
  "posterQuality",
  "top10RibbonSide",
  "cardAwardDisplay",
  "awardTabPosition",
  "controllerCursor",
  "trailerQuality",
  "autoplayTrailerQuality",
  "heroFeed",
  "bigPicturePlayerUi",
  "screensaverStyle",
  "contentAdvisoryTheme",
  "playerVolumeHudPosition",
  "playerSpeedHudPosition",
  "badgePlacement",
  "watchlistBadge",
  "episodeLayout",
  "episodeSort",
  "episodeOrderProvider",
  "tvdbSeasonType",
  "togetherDropPolicy",
  "playerEngine",
  "pipBehavior",
  "playerChromeTheme",
  "fullscreenMode",
  "playerDisplayPanel",
  "streamMode",
  "playerSmartLook",
  "playerSmartStrength",
  "mangaUpscaleQuality",
  "localSubtitleToastPosition",
  "subAlignX",
  "subAssOverride",
  "subStyle",
  "subOffsetIndicatorPosition",
  "subOffsetIndicatorSize",
  "subSecondaryPlacement",
  "localPlaybackMode",
  "playbackSourcePreference",
  "localScanMode",
  "hoverPreviewPlacement",
  "cardHoverStyle",
  "rowCardStyle",
  "tvCardLogoPos",
  "songIdProvider",
  "gameAgeRatingAgency",
  "gameArtworkSelection",
  "aiSearchProvider",
  "aiWebSource",
  "mpvQuality",
  "mpvHwdec",
  "mpvRenderer",
  "uiGraphicsBackend",
  "mpvBufferSize",
  "mpvDeinterlace",
  "svpScope",
  "svpTargetFps",
  "bigPictureSound",
  "playerHdrStage",
  "audioProfile",
  "endScreenOnZero",
  "profilePromptInterval",
  "songCardStyle",
  "homeMode",
  "classicCatalogSource",
  "nuvioAddonMode",
  "librarySort",
  "animeCwEnd",
  "fullscreenClockFormat",
  "fullscreenClockStyle",
  "topbarAppearance",
  "streamFilterLevel",
  "streamMinQuality",
  "streamMaxQuality",
  "streamSeasonPacks",
  "profileAudio",
  "syncIndicatorPosition",
  "pickerLayout",
  "streamSort",
  "sourceSort",
  "seekBarStyle",
  "seekDotShape",
  "calendarSource",
  "animeTitleLanguage",
  "calendarPosterSize",
  "iptvLiveContainer",
  "studioMenuStyle",
  "uiLanguage",
  "tvCardOptions",
  "simklGranularFilters",
  "playerSeparateDisplay",
  "playerSmartStepDown",
  "sublingTv",
  "subtitleMoonshineLanguage",
  "theme",
  "pickerModernSort",
  "hideContent",
  "secondaryPrivileges",
  "nuvioSecondaryPrivileges",
  "bigPictureDisplay",
  "songIdAiModel",
  "aiSearchModel",
] satisfies Texts[]);

/** Where pictures come from without anybody's key in their address. */
const PICTURES =
  /^https:\/\/(?:[\w-]+\.)*(?:tmdb\.org|metahub\.space|media-amazon\.com|thetvdb\.com|anilist\.co|myanimelist\.net|kitsu\.(?:app|io)|mangadex\.org|ytimg\.com|fanart\.tv|tvmaze\.com|wikimedia\.org|espncdn\.com|thesportsdb\.com|openlibrary\.org|gutenberg\.org|dzcdn\.net|igdb\.com|steamstatic\.com|simkl\.in)\/[^\s?#@"'()<>]*$/;
const SCHEME = /:\/\/|%3a%2f%2f|\b(?:magnet|javascript):/i;
// The same without "http://" in front: //tv.example, tv.example/live, tv:8080/live, name:word@tv.example
const BARE =
  /^\s*(?:\/|%2f){2}|(?:^|[^\w./\\-])(?:(?:[\w-]+\.)+[a-z]{2,}(?::\d+)?|(?:\d+\.){3}\d+(?::\d+)?|[a-z][\w-]*:\d{2,5}|localhost)(?:[/?]|%2f|%3f)\S|[^\s/@:]:[^\s/@]{1,300}@[\w-]{1,99}(?:[.:/]|$)/i;
/** A file on this computer, whose folders may look like that. */
const LOCAL_PATH = /^(?:\/(?!\/)|[a-z]:[\\/])/i;
const isAddress = (text: string) =>
  SCHEME.test(text) || (BARE.test(text) && !LOCAL_PATH.test(text));
const PICTURE_NAME =
  /poster|background|backdrop|logo|image|thumb|cover|avatar|icon|banner|still|photo|portrait|picture|artwork/i;
export const KEY_NAME =
  /token|passw(?!ordHash)|secret|api_?key|auth_?key|credential|cookie|passphrase|headers|client_?id/i;

export const LEAVE = Symbol();
export const isBag = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === "object" && !Array.isArray(value);

const isPlain = (value: unknown) =>
  value === null || typeof value === "boolean" || typeof value === "number";

/** Where something was left out: the names on the way there, with the id of an entry in a list. */
export type Gaps = Record<string, string[][]>;
type Trail = { path: string[]; gaps: string[][] };

/** One entry of an object: what of it may go, or LEAVE. */
export function harmlessEntry(name: string, held: unknown, whole: boolean, trail?: Trail): unknown {
  if (isAddress(name) || (KEY_NAME.test(name) && !!held && typeof held !== "boolean")) return LEAVE;
  return harmless(held, whole, trail && { ...trail, path: [...trail.path, name] });
}

/** `value` without addresses and keys; LEAVE when nothing of it may go, or not all of it can. */
export function harmless(value: unknown, whole: boolean, trail?: Trail): unknown {
  if (typeof value === "string")
    return value.startsWith("data:image/") || !isAddress(value) || PICTURES.test(value)
      ? value
      : LEAVE;
  if (Array.isArray(value)) {
    const items = value.map((item) => {
      const id = isBag(item) && typeof item.id === "string" && !isAddress(item.id) ? item.id : null;
      return harmless(
        item,
        whole,
        trail && id ? { ...trail, path: [...trail.path, id] } : undefined,
      );
    });
    if (whole && items.includes(LEAVE)) return LEAVE;
    return items.filter((item) => item !== LEAVE);
  }
  if (!isBag(value)) return value;
  const out: [string, unknown][] = [];
  for (const [name, held] of Object.entries(value)) {
    const kept = harmlessEntry(name, held, whole, trail);
    if (kept !== LEAVE) out.push([name, kept]);
    // Without its id nothing here can be found again.
    else if (name === "id" || (whole && !PICTURE_NAME.test(name))) return LEAVE;
    // Only the name of a field, never one that is itself something stored.
    else if (/^[a-z_]{1,30}$/i.test(name)) trail?.gaps.push([...trail.path, name]);
  }
  return Object.fromEntries(out);
}

const THEMES = "harbor.custom-themes.v1";
const COLOR = /^(?:#[0-9a-f]{3,8}|(?:rgba?|hsla?|oklch|oklab|color)\([\w\s.,%/+-]{1,80}\))$/i;

/**
 * An own theme, without a picture that is only an address. Its colors are called `tokens`, which anywhere else is the
 * name of a sign-in, so here they have to be colors and nothing more. A theme can hold a program
 * of its own as well, and one that speaks of keys stays here.
 */
function harmlessTheme(theme: unknown, gaps: string[][]): unknown {
  if (!isBag(theme) || typeof theme.id !== "string" || !isBag(theme.tokens)) return LEAVE;
  const { tokens, ...rest } = theme;
  const colors = Object.entries(tokens as Record<string, unknown>).every(
    ([name, value]) =>
      /^--color-[a-z-]{1,30}$/.test(name) && typeof value === "string" && COLOR.test(value.trim()),
  );
  const code = [rest.css, rest.js, rest.html].some(
    (text) => typeof text === "string" && KEY_NAME.test(text),
  );
  if (!colors || code) return LEAVE;
  const found: string[][] = [];
  const kept = harmless(rest, true, { path: [theme.id], gaps: found });
  if (kept === LEAVE) return LEAVE;
  gaps.push(...found);
  return { ...(kept as object), tokens };
}

/** A yes to torrents counts for the device it was given on. */
const STAYS = new Set(["torrentYes", "p2pAutoConsent"]);

/** The settings that may go, with the names of the others in `_leftOut`. */
function harmlessSettings(blob: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  // A file that is made narrower in a second go still says what the first one left out.
  const leftOut = Array.isArray(blob._leftOut) ? [...(blob._leftOut as string[])] : [];
  for (const [name, value] of Object.entries(blob)) {
    if (!/^\w+$/.test(name) || name === "_leftOut") continue;
    const kept =
      !STAYS.has(name) && (isPlain(value) || SETTINGS.has(name) || name === "_savedSource")
        ? harmless(value, true)
        : LEAVE;
    if (kept !== LEAVE) out[name] = kept;
    else leftOut.push(name);
  }
  return { ...out, _leftOut: leftOut };
}

const isSettings = (key: string) =>
  /^harbor\.settings(?:\.(?:shared|v1|default|p_[a-z0-9]+_[a-z0-9]+))?$/.test(key);

/** What else to do with a key: its text, null to leave it out, undefined for the usual way. */
export type SpecialKeys = (key: string, text: string, listed: boolean) => string | null | undefined;

/** Only what is known to hold no key, sign-in, or address that somebody could use. */
export function withoutKeys(
  data: Record<string, string>,
  gaps?: Gaps,
  special?: SpecialKeys,
): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [key, text] of Object.entries(data)) {
    const allowed = isListed(key);
    const own = isSettings(key) ? undefined : special?.(key, text, allowed);
    if (typeof own === "string") out[key] = own;
    if (own !== undefined || (!allowed && !isSettings(key))) continue;
    let value: unknown = text;
    try {
      value = JSON.parse(text);
    } catch {
      // Plain text, or damaged: then it is looked at as text.
    }
    if (isSettings(key)) {
      if (isBag(value)) out[key] = JSON.stringify(harmlessSettings(value));
      continue;
    }
    // However odd it is written, or not yet known, this is always the address of a channel.
    if (key.startsWith("harbor.iptv.favorites.") && Array.isArray(value))
      value = value.map((item) => (isBag(item) && "url" in item ? { ...item, url: "//" } : item));
    const found: string[][] = [];
    if (key === THEMES) {
      const themes = Array.isArray(value) ? value.map((one) => harmlessTheme(one, found)) : [];
      const kept = themes.filter((theme) => theme !== LEAVE);
      if (kept.length > 0) out[key] = JSON.stringify(kept);
      if (gaps && found.length > 0) gaps[key] = found;
      continue;
    }
    const kept = harmless(value, isWhole(key), { path: [], gaps: found });
    if (kept === LEAVE) continue;
    out[key] = typeof kept === "string" && kept === text ? text : JSON.stringify(kept);
    if (gaps && found.length > 0) gaps[key] = [...(gaps[key] ?? []), ...found];
  }
  return out;
}

function read(key: string): Record<string, unknown> {
  try {
    const value: unknown = JSON.parse(localStorage.getItem(key) ?? "");
    return isBag(value) ? value : {};
  } catch {
    return {};
  }
}

/**
 * A backup made without keys says nothing about the ones on this device: what it left out of
 * the settings stays as it is here.
 */
export function withOwnSettings(data: Record<string, string>): Record<string, string> {
  const out = { ...data };
  for (const [key, text] of Object.entries(data)) {
    if (!isSettings(key)) continue;
    let blob: unknown;
    try {
      blob = JSON.parse(text);
    } catch {
      continue;
    }
    if (!isBag(blob) || !Array.isArray(blob._leftOut)) continue;
    const { _leftOut: names, ...rest } = blob;
    const own = read(key);
    for (const [name, value] of Object.entries(rest))
      if (name in own) rest[name] = keepOwn(value, own[name], { whole: true });
    for (const name of names as string[]) if (name in own) rest[name] = own[name];
    // Settings made here since are not in the file at all.
    for (const [name, value] of Object.entries(own))
      if (!(name in rest) && !SETTINGS.has(name) && !isPlain(value)) rest[name] = value;
    out[key] = JSON.stringify(rest);
  }
  return out;
}
