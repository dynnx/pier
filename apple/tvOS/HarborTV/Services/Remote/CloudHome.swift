import Foundation

extension CloudSync {
    static let shared = CloudSync(TVCloudHome.shared)
}

/// What the Harbor account keeps in sync on this Apple TV. How it is done is in `CloudSync`.
@MainActor
final class TVCloudHome: CloudHome {
    static let shared = TVCloudHome()
    private var settings: AppSettings { .shared }
    /// Tests bring their own.
    var ownSync: CloudSync?
    var sync: CloudSync { ownSync ?? .shared }

    let ages = [3, 5, 7, 9, 12]
    let firstCanBeKid = true
    var asksWho: Bool {
        get { settings[.askWhoAtLaunch] }
        set { settings[.askWhoAtLaunch] = newValue }
    }
    var firstID: String { settings.profiles.contains { $0.id == "default" } ? "default" : settings.profiles[0].id }
    var activeID: String { settings.activeProfileID }
    var isSettling: Bool { RemoteSync.shared.isSettling }
    var profiles: [CloudProfile] {
        settings.profiles.map {
            CloudProfile(id: $0.id, name: $0.name, color: abs($0.colorIndex) % CloudProfile.colors.count, avatar: $0.avatar, age: LastPin.sharedAge(of: $0, account: sync.account?.login))
        }
    }

    /// It starts like any new profile here, not with the settings of whoever is watching.
    func add(_ profile: CloudProfile) -> String? { add(profile, locked: false) }
    func add(_ profile: CloudProfile, locked: Bool) -> String? { add(profile, locked: locked, isProven: true) }
    func isUnproven(_ id: String) -> Bool { settings.unproven[id] != nil }
    var unproven: [String] { settings.asking.map(\.id) }
    func prove(_ ids: [String]) { ids.forEach(settings.isProven) }
    func add(_ profile: CloudProfile, locked: Bool, isProven: Bool) -> String? {
        var made = settings.addProfile(name: profile.name, isKid: profile.age != nil, avatar: profile.avatar, locked: locked, isProven: isProven)
        made.colorIndex = profile.color
        settings.updateProfile(made)
        if let age = profile.age { settings.set(.kidsAgeBand, age, of: made.id) }
        return made.id
    }
    func update(_ profile: CloudProfile) {
        guard var held = settings.profiles.first(where: { $0.id == profile.id }) else { return }
        (held.name, held.colorIndex, held.avatar) = (profile.name, profile.color, profile.avatar)
        // A grown-up made a child's profile there: with the last PIN gone that way, nothing would keep the limits on (BUG 684).
        if let age = profile.age, LastPin.waits(held.id, age: age, account: sync.account?.login) { return settings.updateProfile(held) }
        held.isKid = profile.age != nil
        LastPin.forgetWaiting(held.id)
        settings.updateProfile(held)
        if let age = profile.age, settings.value(.kidsAgeBand, of: held.id) != age { settings.set(.kidsAgeBand, age, of: held.id) }
    }
    func remove(_ id: String) { settings.deleteProfile(id: id) }
    func keepsRemoved(_ id: String) -> Bool { LastPin.keepsGone(id) }

    var deviceName: String { HarborCastHost.deviceName }
    func countsAsChild(_ profile: CloudProfile) -> Bool { settings.profiles.first { $0.id == profile.id }?.isKid ?? (profile.age != nil) }
    func keepsChild(_ id: String) -> Bool { !SettingsLock.grownUpPINs.isEmpty || !settings.arrivedLocked.isEmpty }
    func holdsPin(of id: String) -> Bool { settings.isShut(id) || settings.profiles.contains { $0.id == id && !$0.pin.isEmpty } }
    func checksPin(of id: String) -> Bool {
        settings.profiles.first { $0.id == id }.map { $0.isKid ? !SettingsLock.grownUpPINs.isEmpty : $0.countsPin } ?? false
    }
    func isArrivedLocked(_ id: String) -> Bool { settings.arrivedLocked[id] != nil }
    func lockArrived(_ id: String, wasHere: Bool) { settings.lockArrived(id, wasHere: wasHere) }
    func unlockArrived(_ id: String) { settings.openArrived(id) }
    func waitsAfterLoss(for id: String) { settings.waitsAfterLoss(for: id) }
    func unlockOwn() { settings.openOwn() }
    func pinStamp(of id: String) -> String? { settings.pinStamp(of: id) }

    func openChoices() -> (book: LinkBook, table: LinkTable, allowed: (String) -> Bool)? {
        guard !ParentalGate.isActive, !isSettling else { return nil }
        if !ThemeStore.followsOthersWasSet { ThemeStore.shared.followsOthers = true }
        let held = RemoteSync.shared.openForCloud()
        return (held.book, held.table, { _ in true })
    }
    func closeChoices(news: Bool) { RemoteSync.shared.closeForCloud() }
    /// Never for a kids profile.
    func openSealed() -> (book: LinkBook, table: LinkTable)? {
        guard !ParentalGate.isActive, !isSettling else { return nil }
        return RemoteSync.shared.openSealedForCloud()
    }
    /// Nobody can tell which titles suit a child.
    func openLibrary() -> (any LibraryShelf)? { ParentalGate.isActive || isSettling ? nil : MangaShelf.shared }
    func openTicks() -> WatchedTicks.Shelf? { ParentalGate.isActive || isSettling ? nil : LibraryStore.shared.openTicks() }
    func closeTicks(_ ticks: WatchedTicks.Shelf) { LibraryStore.shared.closeTicks(ticks) }
    /// Which stations suit a child is asked of each one, so a child's own list never travels.
    func openStations() -> StationBook? { ParentalGate.isActive || isSettling ? nil : RadioShelf.book }
    func closeStations(_ stations: StationBook) -> Bool { RadioShelf.book = stations; return true }
    func closeSealed(news: Bool) { RemoteSync.shared.closeForCloud() }
}

/// Settings only Harbor for Apple TV has, as `set|tvos|<name>`. This is the whole list: a key, a login, an address or
/// something that depends on the television (picture, sound, connection speed) must never be added. What both the Apple TV
/// and the iPhone know is in `LinkSyncTable`.
@MainActor
enum CloudSettings {
    static var lines: [LinkLine] {
        [
            setting(.accentID), setting(.reduceMotion), setting(.pureBlack), setting(.livingColor), setting(.hiddenRooms), setting(.roomOrder), setting(.startRoom),
            setting(.region) { $0.count == 2 }, setting(.metadataLanguage) { $0.count <= 12 },
            // Home
            MainVoice.line(read: { AppSettings.shared[.animeMainVoice] }, write: { AppSettings.shared[.animeMainVoice] = $0 }).fed(by: .animeMainVoice),
            .toggle("set|web|recapOffers", start: true, read: { AppSettings.shared[.recapOffers] },
                    write: { if AppSettings.shared[.recapOffers] != $0 { AppSettings.shared[.recapOffers] = $0 } }).fed(by: .recapOffers),
            .toggle("set|web|hidePosterTitles", start: false, read: { AppSettings.shared[.hidePosterTitles] },
                    write: { if AppSettings.shared[.hidePosterTitles] != $0 { AppSettings.shared[.hidePosterTitles] = $0 } }).fed(by: .hidePosterTitles),
            setting(.homeClassicMode), setting(.homeNewEpisodes), setting(.homeShowAllAddonRows),
            rows(.homeRowOrder), rows(.homeHiddenRows), rows(.homeExtraRows), rows(.homeRowNames), rows(.homeNumberedRows),
            setting(.calendarWeekStartsMonday),
            setting(.festiveTheme), setting(.festiveSnow), setting(.festiveHome), setting(.spooktoberHome),
            // The player
            setting(.playMode), setting(.playAutoCountdownSec) { (0...120).contains($0) },
            setting(.playerResume), setting(.playerForcedSubsWhenNativeAudio), setting(.playerPreferSDH), setting(.playerAutoNextStream),
            setting(.playerShowClock), setting(.playerSubtitlesAboveControls), setting(.playerShowSkipButton),
            setting(.playerSeekStep) { (1...600).contains($0) }, setting(.playerSeekBackStep) { (0...600).contains($0) },
            setting(.playerSkipButtonSeconds) { (0...600).contains($0) }, setting(.playerStillWatchingAfter) { (0...100).contains($0) },
            setting(.playerSleepCustomMinutes) { (1...1440).contains($0) },
            limit(.playerWatchedThreshold), limit(.playerAnimeWatchedThreshold),
            setting(.playerNextEpisodeLead) { (-1...3600).contains($0) }, setting(.playerStallWait) { (0...600).contains($0) },
            setting(.playerStallSwitchWait) { (0...600).contains($0) }, setting(.playerDefaultSpeed) { (0.25...4).contains($0) },
            setting(.playerSubtitleDelayStep) { (0.01...10).contains($0) },
            setting(.playerSubtitleStyle), setting(.playerAspectMode), setting(.playerSeekPreviews),
            setting(.playerSecondSubtitlePlacement), setting(.playerSecondSubtitleLanguage),
            // Sources
            setting(.streamSeasonPacks), setting(.streamActiveFilterID), setting(.streamFilterLevel), setting(.streamSort), setting(.streamMode),
            setting(.streamRequirePreferredLanguage), setting(.streamTorrentsDisabled), setting(.neverWithoutDebrid), setting(.streamCachedOnly), setting(.streamHideCinemaRecordings),
            setting(.streamPreferHDR), setting(.streamAddonTimeoutSec) { (1...300).contains($0) }, setting(.streamMaxSizeGB) { (0...1000).contains($0) },
            setting(.streamCustomFilters) { $0.count <= 50 },
            setting(.subtitlesUseAddons), setting(.subtitlesUseOpenSubtitles), setting(.subtitlesUseWyzie),
            setting(.skipUseAniSkip), setting(.skipUseIntroDBApp), setting(.skipUseSkipDB), setting(.skipUseTheIntroDB),
            setting(.trackerWatchedPercent) { (1...100).contains($0) },
            // Titles and anime
            setting(.metadataTranslateTitles), setting(.metadataTranslateDescriptions), setting(.metadataRatedPosters), setting(.metadataImageLanguages),
            setting(.streamingServicesEnabled),
            setting(.animeFavoriteGenres), setting(.animeExcludeOrigins), setting(.animeHideWatchedPicks), setting(.aniListOnHome),
            // Subling
            setting(.sublingOn), setting(.sublingTranslation), setting(.sublingReadings), setting(.sublingUnderlines), setting(.sublingTarget),
            setting(.sublingNative), setting(.sublingMeanings), setting(.sublingPresets) { $0.count <= 50 },
            setting(.sportsShowsOdds), setting(.sportsShowsMarketOdds),
            // Manga
            setting(.mangaUsesMangaDex), setting(.mangaNewestFirst), setting(.mangaReaderMode), setting(.mangaAutoLayout), setting(.mangaSmartSpreads),
            setting(.mangaSingleCover), setting(.mangaCropMargins), setting(.mangaPageGap), setting(.mangaDim), setting(.mangaWarmth),
            setting(.mangaScrollSpeed), setting(.mangaBackground), setting(.mangaInvert), setting(.mangaNightOnly),
            setting(.mangaNightStart) { (0...24).contains($0) }, setting(.mangaNightEnd) { (0...24).contains($0) },
        ]
    }

    private static func line<V: Codable>(_ key: SettingKey<V>, read: @escaping (V) -> V, join: @escaping (V, V) -> V, fits: @escaping (V) -> Bool) -> LinkLine {
        .one("set|tvos|" + key.name, start: LinkValue(key.defaultValue) ?? .null, read: { LinkValue(read(AppSettings.shared[key])) }, write: { value in
            guard let new = value.isNull ? key.defaultValue : value.decoded(V.self), fits(new) else { return }
            let held = AppSettings.shared[key], joined = join(new, held)
            if LinkValue(joined) != LinkValue(held) { AppSettings.shared[key] = joined }
        }).fed(by: key)
    }
    private static func setting<V: Codable>(_ key: SettingKey<V>, fits: @escaping (V) -> Bool = { _ in true }) -> LinkLine {
        line(key, read: { $0 }, join: { new, _ in new }, fits: fits)
    }
    /// "Mark as watched at", where never chosen is not the same as the standard number chosen by hand. The plain number stays the word
    /// for "Standard", as versions before this one send it; the same number chosen by hand goes as text, which they leave alone.
    private static func limit(_ key: SettingKey<Int>) -> LinkLine {
        let standard = LinkValue.number(Double(key.defaultValue)), settings = AppSettings.shared
        return .one("set|tvos|" + key.name, start: standard, read: {
            guard settings.isChosen(key) else { return standard }
            return settings[key] == key.defaultValue ? .string("\(key.defaultValue)") : .number(Double(settings[key]))
        }, write: { value in
            if value.isNull || value == standard {
                if settings.isChosen(key) { settings.reset(key) }
                return
            }
            let new: Int? = if case .string(let text) = value { Int(text) } else { value.decoded(Int.self) }
            guard let new, (1...100).contains(new), !settings.isChosen(key) || settings[key] != new else { return }
            settings[key] = new
        }).fed(by: key)
    }
    /// How Home is arranged, without the rows of addons: their names hold the addon's address, and that can hold a key.
    private static func rows(_ key: SettingKey<[String]>) -> LinkLine {
        line(key, read: { $0.filter(CloudRows.isShared) }, join: CloudRows.joined, fits: { $0.count <= 500 })
    }
    private static func rows<V: Codable>(_ key: SettingKey<[String: V]>) -> LinkLine {
        line(key, read: { $0.filter { CloudRows.isShared($0.key) } }, join: CloudRows.joined, fits: { $0.count <= 500 })
    }
}
