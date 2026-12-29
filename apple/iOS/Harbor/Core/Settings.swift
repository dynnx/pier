import Foundation
import Observation
import SwiftUI

/// Accent presets. `amber` is Harbor's stock accent (oklch 0.78 0.13 60).
enum AccentPreset: String, CaseIterable, Identifiable, Codable {
    case amber, coral, rose, violet, ocean, teal, mint, lime
    var id: String { rawValue }
    var hue: Double {
        switch self {
        case .amber: 60
        case .coral: 35
        case .rose: 5
        case .violet: 300
        case .ocean: 250
        case .teal: 200
        case .mint: 165
        case .lime: 125
        }
    }
    var title: String { rawValue.capitalized }
    var color: Color { Color.oklch(0.78, 0.13, hue) }
}

enum QualityCap: String, CaseIterable, Identifiable, Codable {
    case any, uhd, p1080, p720
    var id: String { rawValue }
    var title: String {
        switch self {
        case .any: "No limit"
        case .uhd: "4K"
        case .p1080: "1080p"
        case .p720: "720p"
        }
    }
}

/// App-wide user settings, persisted in UserDefaults. Read from anywhere via `AppSettings.shared`.
@MainActor
@Observable
final class AppSettings {
    private(set) static var shared = AppSettings()
    static func useActiveProfile() { shared = AppSettings() }
    @ObservationIgnored private let space = ProfileSpace.current
    @ObservationIgnored private let d = ProfileSpace.current.defaults

    // Appearance
    var accent: AccentPreset { didSet { d.set(accent.rawValue, forKey: "accent") } }
    var amoledBlack: Bool { didSet { d.set(amoledBlack, forKey: "amoledBlack") } }
    var showRatingsOnPosters: Bool { didSet { d.set(showRatingsOnPosters, forKey: "showRatingsOnPosters") } }
    /// Studio's Home leaves badges and scores off its posters; this brings them back.
    /// "Hide titles under posters", one choice on every Pier.
    /// "Catch me up" after a long break, on a show's page and when it goes on.
    var recapOffers: Bool { didSet { d.set(recapOffers, forKey: "recapOffers") } }
    var animeMainVoice: MainVoice { didSet { d.set(animeMainVoice.rawValue, forKey: "animeMainVoice") } }
    var hidePosterTitles: Bool { didSet { d.set(hidePosterTitles, forKey: "hidePosterTitles") } }
    var studioCardLabels: Bool { didSet { d.set(studioCardLabels, forKey: "studioCardLabels") } }
    /// The Library's layout from before Studio, kept while the rest of the app is Studio.
    var classicLibrary: Bool { didSet { d.set(classicLibrary, forKey: "classicLibrary") } }
    /// The web apps' "live channels in Continue Watching" (`set|web|cwLiveTv`). This app's Continue Watching has no
    /// channels: kept only so the choice travels on to the devices that have them.
    var cwLiveTv: Bool { didSet { d.set(cwLiveTv, forKey: "cwLiveTv") } }

    // Metadata
    var tmdbKey: String { didSet { d.set(tmdbKey, forKey: "tmdbKey") } }
    var hideAdult: Bool { didSet { d.set(hideAdult, forKey: "hideAdult") } }

    // Streams
    var streamingServerURL: String {
        didSet {
            d.set(streamingServerURL, forKey: "streamingServerURL")
            if streamingServerURL.hasServerKey, streamingServerNeedsKey { streamingServerNeedsKey = false }
        }
    }
    /// A restored backup had a streaming server whose key it leaves out, and no address with a key was saved here since.
    var streamingServerNeedsKey: Bool { didSet { d.set(streamingServerNeedsKey, forKey: "streamingServerURL.needsKey") } }
    var qualityCap: QualityCap { didSet { d.set(qualityCap.rawValue, forKey: "qualityCap") } }
    var maxSizeGB: Double { didSet { d.set(maxSizeGB, forKey: "maxSizeGB") } }          // 0 = no limit
    var hideCamRips: Bool { didSet { d.set(hideCamRips, forKey: "hideCamRips") } }
    var strictTrust: Bool { didSet { d.set(strictTrust, forKey: "strictTrust") } }      // filter fakes / mismatches
    /// "Languages I understand" as chosen by hand, ISO 639-1; nil until then. Only this is kept and told to other devices.
    var chosenLanguages: [String]? {
        didSet { if let chosenLanguages { d.set(chosenLanguages, forKey: "preferredLanguages") } else { d.removeObject(forKey: "preferredLanguages") } }
    }
    /// What counts: what was chosen, or else the device's language as it is now.
    var preferredLanguages: [String] {
        get { chosenLanguages ?? [Self.deviceLanguage] }
        set { chosenLanguages = newValue }
    }
    var respectAddonOrder: Bool { didSet { d.set(respectAddonOrder, forKey: "respectAddonOrder") } }
    var autoPlayBestStream: Bool { didSet { d.set(autoPlayBestStream, forKey: "autoPlayBestStream") } }
    var preferHDR: Bool { didSet { d.set(preferHDR, forKey: "preferHDR") } }

    // Player
    var seekStep: Int { didSet { d.set(seekStep, forKey: "seekStep") } }                // seconds
    var autoPlayNext: Bool { didSet { d.set(autoPlayNext, forKey: "autoPlayNext") } }
    var autoSkipIntro: Bool { didSet { d.set(autoSkipIntro, forKey: "autoSkipIntro") } }
    var showSkipButton: Bool { didSet { d.set(showSkipButton, forKey: "showSkipButton") } }
    var audioLanguage: String { didSet { d.set(audioLanguage, forKey: "audioLanguage") } }       // ISO 639-1
    var subtitleLanguage: String { didSet { d.set(subtitleLanguage, forKey: "subtitleLanguage") } } // "" = off
    /// Without a subtitle language: subtitles only come on over sound in a language they don't understand. So it starts; "Off" by hand is off.
    var subtitlesWhenNeeded: Bool { didSet { d.set(subtitlesWhenNeeded, forKey: "subtitlesWhenNeeded") } }
    static let subtitlesWhenNeededTag = "needed"
    static var deviceLanguage: String { Locale.current.language.languageCode?.identifier ?? "en" }
    /// Both as one choice.
    var subtitleChoice: String {
        get { subtitleLanguage.isEmpty && subtitlesWhenNeeded ? Self.subtitlesWhenNeededTag : subtitleLanguage }
        set {
            subtitlesWhenNeeded = newValue == Self.subtitlesWhenNeededTag
            subtitleLanguage = newValue == Self.subtitlesWhenNeededTag ? "" : newValue
        }
    }
    /// The sound goes by "Languages I understand" as long as it is the first of them, and so do the subtitles.
    var soundFollows: Bool { followed.first.map { LanguageBook.base($0) == LanguageBook.base(audioLanguage) } ?? false }
    var subtitlesFollow: Bool { !subtitleLanguage.isEmpty && followed.first.map { LanguageBook.base($0) == LanguageBook.base(subtitleLanguage) } ?? false }
    /// With every language taken off, what goes by the list still goes by it as it last was, so the next one takes it along.
    private var followed: [String] { preferredLanguages.isEmpty ? d.stringArray(forKey: "languagesBefore") ?? [] : preferredLanguages }
    /// What the player looks for, best first.
    var soundLanguages: [String] { soundFollows && !preferredLanguages.isEmpty ? MyLanguages.audio(for: preferredLanguages) : [audioLanguage] }
    /// What the sources are put in order by: a sound language set by hand decides.
    var sourceLanguages: [String] {
        soundFollows || d.object(forKey: "audioLanguage") == nil ? preferredLanguages : MyLanguages.sound([audioLanguage], preferredLanguages)
    }
    var shownSubtitleLanguages: [String] { subtitlesFollow && !preferredLanguages.isEmpty ? preferredLanguages : subtitleLanguage.isEmpty ? [] : [subtitleLanguage] }
    /// Changed by hand here: what goes by the list goes along. Not when it came from another device, which sends its own sound and subtitles.
    func setMyLanguages(_ new: [String]) {
        let (sound, subtitles) = (soundFollows, subtitlesFollow)
        if new.isEmpty, !preferredLanguages.isEmpty { d.set(preferredLanguages, forKey: "languagesBefore") }
        preferredLanguages = new
        guard let first = new.first.map(LanguageBook.base) else { return }
        if sound, audioLanguage != first { audioLanguage = first }
        if subtitles, subtitleLanguage != first { subtitleLanguage = first }
    }
    var subtitleScale: Double { didSet { d.set(subtitleScale, forKey: "subtitleScale") } }   // 0.6 ... 2.0
    var subtitleBackground: Bool { didSet { d.set(subtitleBackground, forKey: "subtitleBackground") } }
    var hardwareDecoding: Bool { didSet { d.set(hardwareDecoding, forKey: "hardwareDecoding") } }
    var hdrPassthrough: Bool { didSet { d.set(hdrPassthrough, forKey: "hdrPassthrough") } }
    var gestureControls: Bool { didSet { d.set(gestureControls, forKey: "gestureControls") } }
    var defaultSpeed: Double { didSet { d.set(defaultSpeed, forKey: "defaultSpeed") } }
    var backgroundAudio: Bool { didSet { d.set(backgroundAudio, forKey: "backgroundAudio") } }

    // More playback, source and interface options
    var resumePlayback: Bool { didSet { d.set(resumePlayback, forKey: "resumePlayback") } }
    var nextEpisodeCountdown: Int { didSet { d.set(nextEpisodeCountdown, forKey: "nextEpisodeCountdown") } }
    var keepSameSource: Bool { didSet { d.set(keepSameSource, forKey: "keepSameSource") } }
    var tryNextSourceOnFail: Bool { didSet { d.set(tryNextSourceOnFail, forKey: "tryNextSourceOnFail") } }
    var holdSpeed: Double { didSet { d.set(holdSpeed, forKey: "holdSpeed") } }
    var startInLandscape: Bool { didSet { d.set(startInLandscape, forKey: "startInLandscape") } }
    var defaultAspect: String { didSet { d.set(defaultAspect, forKey: "defaultAspect") } }
    var bufferSize: String { didSet { d.set(bufferSize, forKey: "bufferSize") } }
    var subtitleColor: String { didSet { d.set(subtitleColor, forKey: "subtitleColor") } }
    var subtitleBold: Bool { didSet { d.set(subtitleBold, forKey: "subtitleBold") } }
    var subtitlePosition: Double { didSet { d.set(subtitlePosition, forKey: "subtitlePosition") } }
    var minQuality: String { didSet { d.set(minQuality, forKey: "minQuality") } }
    var requirePreferredLanguage: Bool { didSet { d.set(requirePreferredLanguage, forKey: "requirePreferredLanguage") } }
    var allowSeasonPacks: Bool { didSet { d.set(allowSeasonPacks, forKey: "allowSeasonPacks") } }
    var cachedOnly: Bool { didSet { d.set(cachedOnly, forKey: "cachedOnly") } }
    var addonTimeout: Int { didSet { d.set(addonTimeout, forKey: "addonTimeout") } }
    var blurUnwatchedEpisodes: Bool { didSet { d.set(blurUnwatchedEpisodes, forKey: "blurUnwatchedEpisodes") } }
    /// With `blurUnwatchedEpisodes` on: their names and what happens in them as well.
    var hideUnwatchedNames: Bool { didSet { d.set(hideUnwatchedNames, forKey: "hideUnwatchedNames") } }
    var hideUnwatchedStories: Bool { didSet { d.set(hideUnwatchedStories, forKey: "hideUnwatchedStories") } }
    var spoilers: SpoilerRule { SpoilerRule(isOn: blurUnwatchedEpisodes, names: hideUnwatchedNames, stories: hideUnwatchedStories) }
    /// The colours of the title in front behind the page (Studio only).
    var livingColor: Bool { didSet { d.set(livingColor, forKey: "livingColor") } }
    var showContinueWatching: Bool { didSet { d.set(showContinueWatching, forKey: "showContinueWatching") } }
    var finishedPercent: Int {
        didSet {
            d.set(finishedPercent, forKey: "finishedPercent")
            guard finishedPercent != oldValue else { return }
            finishedBefore = (max(oldValue, finishedBefore?.percent ?? 0), Date())
            d.set(finishedBefore?.percent, forKey: "finishedPercent.before")
            d.set(finishedBefore?.until, forKey: "finishedPercent.since")
        }
    }
    /// The highest `finishedPercent` there was before today's, and until when. A place from that time is measured by it.
    @ObservationIgnored private(set) var finishedBefore: (percent: Int, until: Date)?
    var startTab: String { didSet { d.set(startTab, forKey: "startTab") } }
    var haptics: Bool { didSet { d.set(haptics, forKey: "haptics") } }

    var autoNextOnStall: Bool { didSet { d.set(autoNextOnStall, forKey: "autoNextOnStall") } }
    var stallSeconds: Int { didSet { d.set(stallSeconds, forKey: "stallSeconds") } }
    var subtitleOutline: Double { didSet { d.set(subtitleOutline, forKey: "subtitleOutline") } }
    var subtitlesOffByDefault: Bool { didSet { d.set(subtitlesOffByDefault, forKey: "subtitlesOffByDefault") } }
    var secondSubtitleLanguage: String { didSet { d.set(secondSubtitleLanguage, forKey: "secondSubtitleLanguage") } }

    // Subling (language-learning subtitles over the player; Harbor/Subling). Off unless turned on.
    var sublingEnabled: Bool { didSet { d.set(sublingEnabled, forKey: "sublingEnabled") } }
    /// Subtitles are moved to fit the sound now and then while they show (SubtitleSoundSync). On unless turned off.
    var sublingSoundMatch: Bool { didSet { d.set(sublingSoundMatch, forKey: "sublingSoundMatch") } }

    var autoSkipRecap: Bool { didSet { d.set(autoSkipRecap, forKey: "autoSkipRecap") } }
    var skipFiller: Bool { didSet { d.set(skipFiller, forKey: SkipFiller.key) } }
    var autoSkipCredits: Bool { didSet { d.set(autoSkipCredits, forKey: "autoSkipCredits") } }
    /// 0 = the same as `seekStep`.
    var seekBackStep: Int { didSet { d.set(seekBackStep, forKey: "seekBackStep") } }
    /// How mpv treats styled (ASS) subtitles: "no", "scale" or "force".
    var subtitleAssOverride: String { didSet { d.set(subtitleAssOverride, forKey: "subtitleAssOverride") } }
    var preferSDH: Bool { didSet { d.set(preferSDH, forKey: "preferSDH") } }
    var hideSDH: Bool { didSet { d.set(hideSDH, forKey: "hideSDH") } }
    var stereoDownmix: Bool { didSet { d.set(stereoDownmix, forKey: "stereoDownmix") } }
    /// mpv's name for the HDR to SDR curve, or "auto".
    var toneMapping: String { didSet { d.set(toneMapping, forKey: "toneMapping") } }
    /// Connection speed streams should fit in; 0 = no limit.
    var bandwidthMbps: Double { didSet { d.set(bandwidthMbps, forKey: "bandwidthMbps") } }
    var streamFilters: [StreamCustomFilter] { didSet { d.set(try? JSONEncoder().encode(streamFilters), forKey: "streamFilters") } }
    var activeStreamFilter: String { didSet { d.set(activeStreamFilter, forKey: "activeStreamFilter") } }

    // Onboarding
    var hasOnboarded: Bool { didSet { d.set(hasOnboarded, forKey: "hasOnboarded") } }

    /// Not private for the tests: another one is what a new start finds.
    init() {
        let d = ProfileSpace.current.defaults
        accent = AccentPreset(rawValue: d.string(forKey: "accent") ?? "") ?? .amber
        amoledBlack = d.bool(forKey: "amoledBlack")
        showRatingsOnPosters = d.object(forKey: "showRatingsOnPosters") as? Bool ?? true
        classicLibrary = LibraryLook.settled(d, isKid: ThemeStore.activeIsKid)
        hidePosterTitles = d.bool(forKey: "hidePosterTitles")
        recapOffers = d.object(forKey: "recapOffers") as? Bool ?? true
        studioCardLabels = d.object(forKey: "studioCardLabels") as? Bool ?? true
        animeMainVoice = d.string(forKey: "animeMainVoice").flatMap(MainVoice.init) ?? .none
        cwLiveTv = d.object(forKey: "cwLiveTv") as? Bool ?? true
        // Keys and the server belong to the phone: a profile without its own uses the first one's.
        tmdbKey = d.string(forKey: "tmdbKey") ?? UserDefaults.standard.string(forKey: "tmdbKey") ?? ""
        hideAdult = d.object(forKey: "hideAdult") as? Bool ?? true
        streamingServerURL = d.string(forKey: "streamingServerURL") ?? UserDefaults.standard.string(forKey: "streamingServerURL") ?? ""
        streamingServerNeedsKey = d.bool(forKey: "streamingServerURL.needsKey")
        qualityCap = QualityCap(rawValue: d.string(forKey: "qualityCap") ?? "") ?? .any
        maxSizeGB = d.double(forKey: "maxSizeGB")
        hideCamRips = d.object(forKey: "hideCamRips") as? Bool ?? true
        strictTrust = d.object(forKey: "strictTrust") as? Bool ?? true
        chosenLanguages = d.stringArray(forKey: "preferredLanguages")
        respectAddonOrder = d.bool(forKey: "respectAddonOrder")
        autoPlayBestStream = d.object(forKey: "autoPlayBestStream") as? Bool ?? true
        preferHDR = d.object(forKey: "preferHDR") as? Bool ?? true
        seekStep = d.object(forKey: "seekStep") as? Int ?? 10
        autoPlayNext = d.object(forKey: "autoPlayNext") as? Bool ?? true
        autoSkipIntro = d.bool(forKey: "autoSkipIntro")
        showSkipButton = d.object(forKey: "showSkipButton") as? Bool ?? true
        audioLanguage = d.string(forKey: "audioLanguage") ?? (Locale.current.language.languageCode?.identifier ?? "en")
        subtitleLanguage = d.string(forKey: "subtitleLanguage") ?? ""
        // Kept at once: a subtitle language that comes in later must not look like a choice of "Off". An older version's list was only for
        // the sources: whoever put another language than the device's first there never asked for subtitles in it.
        let isOwnList = d.stringArray(forKey: "preferredLanguages").map { $0.first.map(LanguageBook.base) != LanguageBook.base(Self.deviceLanguage) } ?? false
        let whenNeeded = d.object(forKey: "subtitlesWhenNeeded") as? Bool ?? (d.object(forKey: "subtitleLanguage") == nil && !isOwnList)
        subtitlesWhenNeeded = whenNeeded
        d.set(whenNeeded, forKey: "subtitlesWhenNeeded")
        sublingEnabled = d.bool(forKey: "sublingEnabled")
        sublingSoundMatch = d.object(forKey: "sublingSoundMatch") as? Bool ?? true
        subtitleScale = d.object(forKey: "subtitleScale") as? Double ?? 1.0
        subtitleBackground = d.bool(forKey: "subtitleBackground")
        hardwareDecoding = d.object(forKey: "hardwareDecoding") as? Bool ?? true
        hdrPassthrough = d.object(forKey: "hdrPassthrough") as? Bool ?? true
        gestureControls = d.object(forKey: "gestureControls") as? Bool ?? true
        defaultSpeed = d.object(forKey: "defaultSpeed") as? Double ?? 1.0
        // On unless turned off: with it off, locking the phone paused the video and left nothing on the lock screen.
        backgroundAudio = d.object(forKey: "backgroundAudio") as? Bool ?? true
        resumePlayback = d.object(forKey: "resumePlayback") as? Bool ?? true
        nextEpisodeCountdown = d.object(forKey: "nextEpisodeCountdown") as? Int ?? 10
        keepSameSource = d.object(forKey: "keepSameSource") as? Bool ?? true
        tryNextSourceOnFail = d.object(forKey: "tryNextSourceOnFail") as? Bool ?? true
        holdSpeed = d.object(forKey: "holdSpeed") as? Double ?? 2.0
        startInLandscape = d.object(forKey: "startInLandscape") as? Bool ?? true
        defaultAspect = d.object(forKey: "defaultAspect") as? String ?? "fit"
        bufferSize = d.object(forKey: "bufferSize") as? String ?? "normal"
        subtitleColor = d.object(forKey: "subtitleColor") as? String ?? "white"
        subtitleBold = d.object(forKey: "subtitleBold") as? Bool ?? false
        subtitlePosition = d.object(forKey: "subtitlePosition") as? Double ?? 100.0
        minQuality = d.object(forKey: "minQuality") as? String ?? "any"
        requirePreferredLanguage = d.object(forKey: "requirePreferredLanguage") as? Bool ?? false
        allowSeasonPacks = d.object(forKey: "allowSeasonPacks") as? Bool ?? true
        cachedOnly = d.object(forKey: "cachedOnly") as? Bool ?? false
        addonTimeout = d.object(forKey: "addonTimeout") as? Int ?? 25
        blurUnwatchedEpisodes = d.object(forKey: "blurUnwatchedEpisodes") as? Bool ?? false
        hideUnwatchedNames = d.bool(forKey: "hideUnwatchedNames")
        hideUnwatchedStories = d.bool(forKey: "hideUnwatchedStories")
        livingColor = d.bool(forKey: "livingColor")
        showContinueWatching = d.object(forKey: "showContinueWatching") as? Bool ?? true
        finishedPercent = min(max(d.object(forKey: "finishedPercent") as? Int ?? 92, 70), 98)
        if let percent = d.object(forKey: "finishedPercent.before") as? Int, let until = d.object(forKey: "finishedPercent.since") as? Date {
            finishedBefore = (percent, until)
        }
        startTab = d.object(forKey: "startTab") as? String ?? "home"
        haptics = d.object(forKey: "haptics") as? Bool ?? true
        autoNextOnStall = d.object(forKey: "autoNextOnStall") as? Bool ?? true
        stallSeconds = d.object(forKey: "stallSeconds") as? Int ?? 15
        subtitleOutline = d.object(forKey: "subtitleOutline") as? Double ?? 3.0
        subtitlesOffByDefault = d.object(forKey: "subtitlesOffByDefault") as? Bool ?? false
        secondSubtitleLanguage = d.object(forKey: "secondSubtitleLanguage") as? String ?? ""
        autoSkipRecap = d.object(forKey: "autoSkipRecap") as? Bool ?? d.bool(forKey: "autoSkipIntro")
        skipFiller = d.bool(forKey: SkipFiller.key)
        autoSkipCredits = d.bool(forKey: "autoSkipCredits")
        seekBackStep = d.integer(forKey: "seekBackStep")
        subtitleAssOverride = d.string(forKey: "subtitleAssOverride") ?? "scale"
        preferSDH = d.bool(forKey: "preferSDH")
        hideSDH = d.bool(forKey: "hideSDH")
        stereoDownmix = d.bool(forKey: "stereoDownmix")
        toneMapping = d.string(forKey: "toneMapping") ?? "auto"
        bandwidthMbps = d.double(forKey: "bandwidthMbps")
        streamFilters = d.data(forKey: "streamFilters").flatMap { try? JSONDecoder().decode([StreamCustomFilter].self, from: $0) } ?? []
        activeStreamFilter = d.string(forKey: "activeStreamFilter") ?? ""
        hasOnboarded = d.bool(forKey: "hasOnboarded")
    }

    var hasTMDB: Bool { !tmdbKey.trimmingCharacters(in: .whitespaces).isEmpty }
    /// The same for a profile that isn't open: its own key, or the first profile's as long as it has none. Nil: one still to be added.
    static func hasTMDB(in profile: String?) -> Bool {
        let own = profile.flatMap { ProfileSpace(id: $0).defaults.string(forKey: "tmdbKey") }
        return !(own ?? UserDefaults.standard.string(forKey: "tmdbKey") ?? "").trimmingCharacters(in: .whitespaces).isEmpty
    }
    var streamingServerBase: String? {
        var s = streamingServerURL.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !s.isEmpty else { return nil }
        if !s.contains("://") { s = "http://" + s }
        while s.hasSuffix("/") { s.removeLast() }
        return s
    }
}

/// Until December 2026 only the two Studio themes had the newer Library. Whoever wore another theme then keeps the Library they
/// know: looked at once for each person on this device, never sent on, and the switch in Settings changes it any time.
enum LibraryLook {
    static let key = "libraryLookSettled"

    static func settled(_ d: UserDefaults, isKid: Bool) -> Bool {
        let chosen = d.object(forKey: "classicLibrary") as? Bool
        // A child has the classic one anyway. It is decided when they are a child no more.
        guard !isKid, !d.bool(forKey: key) else { return chosen ?? false }
        d.set(true, forKey: key)
        if let chosen { return chosen }
        let preset = d.string(forKey: "themePreset").flatMap(ThemePreset.init(rawValue:))
        // Pier classic from before Studio came isn't a choice: `ThemeStore` puts Studio on in its place.
        let wasOther = preset.map { !$0.isStudio && ($0 != .harbor || d.bool(forKey: "themeStudioMoved")) } ?? false
        guard wasOther || d.string(forKey: "themeCustom") != nil else { return false }
        d.set(true, forKey: "classicLibrary")
        return true
    }
}
