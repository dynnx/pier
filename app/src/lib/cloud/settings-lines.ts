import { DEFAULT } from "@/lib/settings/defaults";
import type { Settings } from "@/lib/settings/types";
import { canonical, one, type Json, type SyncLine } from "@/lib/tv-link/sync";

const PREFIX = "set|web|";

/**
 * The settings that are the same on every Harbor made from this code: the Mac, Google TV and
 * the server. Written out by hand on purpose. Never add a key, a sign-in, an address, a folder,
 * code that runs, or something that depends on the screen, the window or the graphics of one
 * device. What the iPhone and Apple TV understand too has a line of its own in sync-lines.ts.
 */
const NAMES =
  `festiveSnow festiveCountdown festivePalette seasonPick livingColor soundTheme blurComments blurEpisodes
  region preferredLanguages requirePreferredLanguage tmdbLanguage tmdbImageLangs uiLanguage
  translateTitles translateDescriptions animeTitleLanguage feedLocaleBias weekStartsMonday
  tvCardOptions showImdbBadge showSubtitleIndicator showTmdbBadge showRtBadge showMalBadge
  animeCardRating showMetacriticBadge showLetterboxdBadge showMdblistBadge showTraktBadge
  showDetailRatings showImdbDetail showTmdbDetail showMalDetail showRtDetail showRtAudienceDetail
  showLetterboxdDetail showMetacriticDetail showTraktDetail showMdblistDetail showTraktComments
  showSimklBadge showSimklDetail showDubBadge showPopcornBadge cardBadgeLimit showQualityBadge
  qualityBadgeStyle showCardBadges badgePlacement watchlistBadge top10Ribbon top10RibbonSide
  cardAwardDisplay awardTabPosition showWatchedButton showLocalLibraryBadge showWatchedBadge
  homeLanguages posterRadius hidePosterTitles hoverPreviewEnabled hoverPreviewPlacement
  cardHoverStyle rowCardStyle tvCardLogoPos cardHoverShine showPosterFriendRatings
  playerTitleSeriesFirst playerTitleLogo
  heroFeed heroFull heroFullStudio heroShadow heroTrailers heroTrailerAudio heroBackdropCarousel
  detailTrailerAutoplay detailTrailerAudio scrollUpTrailer
  homeMode homeRows animeRows navCustomization homeShowAllAddonRows homeNewEpisodes startPage
  classicCatalogSource catalogsPinned catalogsHidden streaming libraryBookmarkedOnly librarySort
  libraryHiddenTabs libraryHero showPlaylistsTab showSimklCard showLetterboxdCard
  externalContinueWatching cwSources cwAdvanceNext cwHideCaughtUp cwPlayUnreleased cwLiveTv animeCwEnd
  cwPreferEpisodeStill animeOnlyInAnimeRoom hideWatchedInCatalogs hideWatchedInHero
  hideWatchedInMoreLikeThis moreLikeThisOnAiringSeries hideUnreleased hideContent
  addonOnlyMetadata metadataSourceLabels searchTmdbTopMatch cinemetaEnabled
  spoilerHideThumbnails spoilerHideTitles spoilerHideDescriptions spoilerSkipNext
  episodeLayout showEpisodeJumper episodeSort episodeAutoScroll showEpisodeRating
  showEpisodeDescription episodeHiding hdEpisodeImages episodeArcGroups episodeOrderProvider
  tvdbSeasonType tvdbOrderPanel tvdbSeasonExplorer
  resumePrompt resumePlayback animeWatchedThreshold nonAnimeWatchedThreshold
  contentAdvisoryToast contentAdvisoryTheme contentAdvisoryShowIgnore
  customPlaybackSpeeds customSleepMinutes defaultPlaybackSpeed
  playerShellId playerChromeTheme playerMenuBlack playerVolumeHud playerVolumeHudPosition
  playerSpeedHud playerSpeedHudPosition seekBackStepSec seekForwardStepSec seekBackStepShortSec
  seekForwardStepShortSec seekBackStepLongSec seekForwardStepLongSec halfSpeedRate speedDownStep
  speedUpStep seekBarStyle seekBarHeight seekBarColor seekBarFill seekBarChapters
  seekBarFillOpacity seekDotShape seekDotHover seekDotSize
  autoSkipAd showSkipButton skipButtonHideSec nextEpisodeLeadSec endScreenLeadSec
  endScreenCountdownSec endScreenOnZero stillWatching stillWatchingAfter keyboardPauseShowsControls
  instantPlay autoNextStreamOnStall autoNextStreamOnStallSec seasonSourceLock
  streamFilterLevel streamMinQuality streamMaxQuality streamHideCinema streamSeasonPacks
  streamMaxSizeGb streamPreferHdr animePreferImdbStreams streamSort sourceSort streamPriority
  fullStreamDescription pickerLayout pickerModernSort pickerModernBackdrop pickerShowFilename
  customStreamFilters activeStreamFilterId addonTimeoutSec
  subFontSize subFontColor subBorderColor subBorderSize subMarginY subAlignX subAssOverride
  subAssNormalizeSize subStyle subBold subBoxOpacity subBoxColor subOpacity subLineSpacing
  subProvidersEnabled subOffsetIndicatorEnabled subOffsetIndicatorPosition subOffsetIndicatorSize
  subLiftAboveControls subHideSdh secondarySubLang subSecondaryPlacement subSecondaryScale
  subtitleAutoSync preferEmbeddedSubs subtitleAutoUpgrade subtitlePreselect trackBlockWords
  forcedSubsWhenNativeAudio sublingInPlayer sublingKeysFirst sublingSoundMatch
  anilistAutoSync malAutoSync anilistCountRewatches malCountRewatches anilistBlurComments
  showAnilistComments anilistSyncIndicator malSyncIndicator syncIndicatorPosition
  simklEnableUserRatings simklGranularFilters simklHomeRailsEnabled simklUpNextRailEnabled
  simklTrendingRailEnabled simklScrobbleEnabled publicmetadbScrobbleEnabled
  pauseListStatusOnPause animeFavoriteGenres animeExcludeOrigins animeHideWatchedPicks
  animeAnilistRowsHidden animeMalRowsHidden calendarSource calendarPosterSize customCalendar
  sportsShowOdds sportsMainSports sportsHideScores sportsTeamReminders
  sportsScoreAlerts
  sportsCloseGameAlerts sportsScoreStrip
  mangaEnabled mangaChapterAlerts gameAgeRatingAgency gameArtworkSelection gameArtworkScreenshots
  gameArtworkCoverIcon songCardStyle songCardDetails musicSeekThumb musicSeekThumbHover
  musicSpeedPresets togetherShareCursors togetherGuestsPick togetherHostOnlyControls
  togetherDropPolicy bigPictureMosaic bigPictureBackdropZoom screensaver screensaverDelayMin
  wrappedButton navIconAnimations`
    .split(/\s+/)
    // Every app syncs both cwLiveTv and sportsScoreAlerts (Tauri parity round, 2026-12-20).
    .filter(Boolean) as Array<keyof Settings>;

export const SHARED_SETTINGS: readonly (keyof Settings)[] = NAMES;

/** "Languages I understand" has a line of its own (my-languages/lines.ts). */
const HERE: readonly (keyof Settings)[] = NAMES.filter((name) => name !== "preferredLanguages");

type Rows = Settings["homeRows"];

/**
 * Own collections can hold the address of an add-on, and that can hold a key. They and the tiles
 * travel sealed, under the names every app knows (cloud/home-extra.ts).
 */
function outward(name: keyof Settings, value: unknown): Json {
  if (name !== "homeRows") return (value ?? null) as Json;
  const { customSources: _sources, tiles: _tiles, tilesOn: _on, ...rest } = value as Rows;
  return rest as unknown as Json;
}

function inward(name: keyof Settings, value: Json, settings: Settings): unknown {
  if (name !== "homeRows") return value;
  const { customSources, tiles, tilesOn } = settings.homeRows;
  return { ...(value as object), customSources, tiles, tilesOn };
}

const kind = (value: unknown): string =>
  value === null ? "null" : Array.isArray(value) ? "list" : typeof value;

/** A second look at what leaves this device, whatever the list above says. */
const hasAddress = (value: Json): boolean => /:\/\//.test(JSON.stringify(value) ?? "");

/**
 * One line for all of them: what is as it started is simply not there. `keepHidden` gets the
 * "Hide anime" and "Hide adult content" switches, because the open profile keeps them too and
 * puts its own back at the next start.
 */
export function settingsLine(
  settings: () => Settings,
  update: (patch: Partial<Settings>) => void,
  keepHidden?: (hideContent: Settings["hideContent"]) => void,
): SyncLine {
  const own = (name: keyof Settings): Json => outward(name, settings()[name]);
  // Subling is off here only because nobody chose it yet: no news for the other devices.
  const notChosen = (name: keyof Settings): boolean =>
    name === "sublingInPlayer" && settings().sublingAway === "new";
  const withheld = (key: string): boolean => {
    const name = key.slice(PREFIX.length) as keyof Settings;
    return !HERE.includes(name) || hasAddress(own(name)) || notChosen(name);
  };
  return {
    key: PREFIX,
    read: () => {
      const held: Record<string, Json> = {};
      for (const name of HERE) {
        const value = own(name);
        if (hasAddress(value) || notChosen(name)) continue;
        if (canonical(value) !== canonical(outward(name, DEFAULT[name])))
          held[PREFIX + name] = value;
      }
      return held;
    },
    away: withheld,
    write: (changes) => {
      const patch: Record<string, unknown> = {};
      for (const [key, value] of Object.entries(changes)) {
        const name = key.slice(PREFIX.length) as keyof Settings;
        if (!HERE.includes(name)) continue;
        const start = DEFAULT[name];
        if (value === null) patch[name] = inward(name, outward(name, start), settings());
        // A setting without a value of its own at the start says nothing about its kind.
        else if (start == null || kind(value) === kind(start))
          patch[name] = inward(name, value, settings());
      }
      if (Object.keys(patch).length > 0) update(patch as Partial<Settings>);
      if (patch.hideContent) keepHidden?.(patch.hideContent as Settings["hideContent"]);
    },
  };
}

/**
 * A setting that came after the list above has a line of its own: a version from before it keeps
 * what it is handed, and gives it to this line once it is updated.
 */
function choiceLine<K extends "christmasBanner" | "recapOffers" | "animeMainVoice">(
  name: K,
  choices: readonly unknown[],
  settings: () => Settings,
  update: (patch: Partial<Settings>) => void,
): SyncLine {
  const start = DEFAULT[name] ?? null;
  return one(
    PREFIX + name,
    start,
    () => settings()[name] ?? start,
    (value) => {
      const next = value ?? start;
      if (choices.includes(next)) update({ [name]: next } as Partial<Settings>);
    },
  );
}

export const christmasLine = (
  settings: () => Settings,
  update: (patch: Partial<Settings>) => void,
): SyncLine => choiceLine("christmasBanner", ["disabled", "small", "below-hero"], settings, update);

export const recapLine = (
  settings: () => Settings,
  update: (patch: Partial<Settings>) => void,
): SyncLine => choiceLine("recapOffers", [true, false], settings, update);

/** "I mainly watch", for anime: the words MainVoice.swift has. One of a newer Pier changes nothing. */
export const voiceLine = (
  settings: () => Settings,
  update: (patch: Partial<Settings>) => void,
): SyncLine => choiceLine("animeMainVoice", ["none", "sub", "dub"], settings, update);

/**
 * "Open titles as": pop-out or full screen. Two lines, because Pop-out was the start until
 * 2026-12-26 and a Pier from before can't say whether it was chosen. The first carries what
 * somebody chose; one from before only passes it on. The second is the one those know, where
 * nothing means Pop-out. It comes last: only a choice made on one of them changes it alone.
 */
export const openTitlesLines = (
  settings: () => Settings,
  update: (patch: Partial<Settings>) => void,
): SyncLine[] => {
  const choose = (way: Json) => {
    if (way === "popout" || way === "page") update({ openTitlesAs: way, openTitlesSaid: way });
  };
  return [
    one(PREFIX + "openTitlesSaid", null, () => settings().openTitlesSaid, choose),
    one(
      PREFIX + "openTitlesAs",
      "popout",
      () => (settings().openTitlesSaid === "page" ? "page" : "popout"),
      (value) => choose(value ?? "popout"),
    ),
  ];
};
