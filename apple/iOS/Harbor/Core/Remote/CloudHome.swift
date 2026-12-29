import Foundation

extension CloudSync {
    static let shared = CloudSync(PhoneCloudHome.shared)
}

/// What the Harbor account keeps in sync on this phone. How it is done is in `CloudSync`.
@MainActor
final class PhoneCloudHome: CloudHome {
    static let shared = PhoneCloudHome()
    private var store: ProfileStore { .shared }
    /// Tests bring their own.
    var ownSync: CloudSync?
    var sync: CloudSync { ownSync ?? .shared }

    let firstID = ProfileSpace.firstID
    let ages = KidsGate.ages
    /// The first profile holds what the phone had before there were profiles.
    let firstCanBeKid = false
    let isSettling = false
    var asksWho: Bool {
        get { store.asksAtLaunch }
        set { store.asksAtLaunch = newValue }
    }
    var activeID: String { store.activeID }
    var profiles: [CloudProfile] {
        store.profiles.map { CloudProfile(id: $0.id, name: $0.name, color: abs($0.colorIndex) % CloudProfile.colors.count, avatar: $0.avatar, age: store.sharedAge(of: $0, account: sync.account?.login)) }
    }

    func add(_ profile: CloudProfile) -> String? { add(profile, locked: false) }
    func add(_ profile: CloudProfile, locked: Bool) -> String? { add(profile, locked: locked, isProven: true) }
    func isUnproven(_ id: String) -> Bool { store.unproven[id] != nil }
    var unproven: [String] { store.asking.map(\.id) }
    func prove(_ ids: [String]) { ids.forEach(store.isProven) }
    func add(_ profile: CloudProfile, locked: Bool, isProven: Bool) -> String? {
        var kid = profile.age == nil ? nil : KidSettings()
        if let age = profile.age { kid?.age = age }
        let new = store.addArrived(Profile(id: "", name: profile.name, colorIndex: profile.color, avatar: profile.avatar, kid: kid), locked: locked, isProven: isProven)
        if new.isKid { store.noteChildArrived() }
        return new.id
    }
    func update(_ profile: CloudProfile) { update(profile, isAllowed: false) }
    func update(_ profile: CloudProfile, isAllowed: Bool) {
        guard var held = store.profiles.first(where: { $0.id == profile.id }) else { return }
        (held.name, held.colorIndex, held.avatar) = (profile.name, profile.color, profile.avatar)
        store.arrived(held, age: profile.age, account: sync.account?.login, isAllowed: isAllowed)
    }
    func remove(_ id: String) { store.delete(id) }
    func keepsRemoved(_ id: String) -> Bool { store.keepsDeleted(id) }

    var deviceName: String { HarborCastHost.deviceName }
    func countsAsChild(_ profile: CloudProfile) -> Bool { store.profiles.first { $0.id == profile.id }?.isKid ?? (profile.age != nil) }
    func keepsChild(_ id: String) -> Bool { store.hasGrownUpPin }
    func holdsPin(of id: String) -> Bool { store.hasPin(id) }
    func checksPin(of id: String) -> Bool { store.checksPin(of: id) }
    func isArrivedLocked(_ id: String) -> Bool { store.arrivedLocked[id] != nil }
    func lockArrived(_ id: String, wasHere: Bool) { store.lockArrived(id, wasHere: wasHere) }
    func unlockArrived(_ id: String) { store.openArrived(id) }
    func waitsAfterLoss(for id: String) { store.waitsAfterLoss(for: id) }
    func unlockOwn() { store.openOwn() }
    func pinStamp(of id: String) -> String? { store.pinStamp(of: id) }

    func openChoices() -> (book: LinkBook, table: LinkTable, allowed: (String) -> Bool)? {
        guard store.kid == nil, LinkCenter.shared.isReady else { return nil }
        if !ThemeStore.shared.followsOthersWasSet { ThemeStore.shared.followsOthers = true }
        return LinkCenter.shared.openForCloud()
    }
    func closeChoices(news: Bool) { LinkCenter.shared.closeForCloud(news: news) }
    func openSealed() -> (book: LinkBook, table: LinkTable)? {
        guard store.kid == nil, LinkCenter.shared.isReady else { return nil }
        return LinkCenter.shared.openSealedForCloud()
    }
    /// Nobody can tell which titles are adult, so with the adult filter locked the manga stays apart.
    func openLibrary() -> (any LibraryShelf)? { store.kid == nil && Storage.isUnlocked && !ParentalStore.shared.locksAdult ? MangaShelf.shared : nil }
    func openTicks() -> WatchedTicks.Shelf? { store.kid == nil && Storage.isUnlocked && !ParentalStore.shared.locksAdult ? LibraryStore.shared.openTicks() : nil }
    func closeTicks(_ ticks: WatchedTicks.Shelf) { LibraryStore.shared.adoptTicks(ticks) }
    /// Which stations suit a child is asked of each one, so a child's own list never travels.
    func openStations() -> StationBook? { store.kid == nil && Storage.isUnlocked ? RadioStore.shared.openForCloud() : nil }
    func closeStations(_ stations: StationBook) -> Bool { RadioStore.shared.set(stations) }
    func closeSealed(news: Bool) { LinkCenter.shared.closeForCloud(news: news) }
}

/// Settings only Harbor for iPhone has, as `set|ios|<name>`. This is the whole list: a key, a login, an address or
/// something that depends on the phone (video decoding, sound, connection speed) must never be added. What both the phone
/// and the screens know is in `LinkSyncTable`.
@MainActor
enum CloudSettings {
    static var lines: [LinkLine] {
        let device = Locale.current
        return [
            .one("set|ios|accent", start: .string(AccentPreset.amber.rawValue), read: { ThemeStore.shared.followsOthers ? .string(ThemeStore.shared.pickedAccent) : nil },
                 write: { if ThemeStore.shared.followsOthers { ThemeStore.shared.pickedAccent = $0.string ?? AccentPreset.amber.rawValue } }),
            setting("amoledBlack", \.amoledBlack, start: false),
            setting("showRatingsOnPosters", \.showRatingsOnPosters, start: true),
            MainVoice.line(read: { AppSettings.shared.animeMainVoice }, write: { AppSettings.shared.animeMainVoice = $0 }),
            .toggle("set|web|recapOffers", start: true, read: { AppSettings.shared.recapOffers },
                    write: { if AppSettings.shared.recapOffers != $0 { AppSettings.shared.recapOffers = $0 } }),
            .toggle("set|web|hidePosterTitles", start: false, read: { AppSettings.shared.hidePosterTitles },
                    write: { if AppSettings.shared.hidePosterTitles != $0 { AppSettings.shared.hidePosterTitles = $0 } }),
            setting("studioCardLabels", \.studioCardLabels, start: true),
            setting("startTab", \.startTab, start: "home"),
            setting("haptics", \.haptics, start: true),
            setting("showContinueWatching", \.showContinueWatching, start: true),
            // Sources
            setting("maxSizeGB", \.maxSizeGB, start: 0) { (0...1000).contains($0) },
            setting("strictTrust", \.strictTrust, start: true),
            // By English names for the computers and the Apple TV, by codes for older iPhones.
            MyLanguages.line(read: { AppSettings.shared.chosenLanguages }, write: heardLanguages).twin("set|ios|preferredLanguages"),
            MyLanguages.olderLine(read: { AppSettings.shared.chosenLanguages }, write: heardLanguages),
            setting("requirePreferredLanguage", \.requirePreferredLanguage, start: false),
            setting("respectAddonOrder", \.respectAddonOrder, start: false),
            setting("autoPlayBestStream", \.autoPlayBestStream, start: true),
            setting("preferHDR", \.preferHDR, start: true),
            setting("allowSeasonPacks", \.allowSeasonPacks, start: true),
            setting("cachedOnly", \.cachedOnly, start: false),
            setting("addonTimeout", \.addonTimeout, start: 25) { (1...300).contains($0) },
            setting("streamFilters", \.streamFilters, start: []) { $0.count <= 50 },
            setting("activeStreamFilter", \.activeStreamFilter, start: ""),
            // The player
            setting("seekStep", \.seekStep, start: 10) { (1...600).contains($0) },
            setting("seekBackStep", \.seekBackStep, start: 0) { (0...600).contains($0) },
            setting("showSkipButton", \.showSkipButton, start: true),
            setting("autoSkipRecap", \.autoSkipRecap, start: false),
            setting("autoSkipCredits", \.autoSkipCredits, start: false),
            setting("gestureControls", \.gestureControls, start: true),
            setting("defaultSpeed", \.defaultSpeed, start: 1) { (0.25...4).contains($0) },
            setting("backgroundAudio", \.backgroundAudio, start: true),
            setting("resumePlayback", \.resumePlayback, start: true),
            setting("nextEpisodeCountdown", \.nextEpisodeCountdown, start: 10) { (0...120).contains($0) },
            setting("tryNextSourceOnFail", \.tryNextSourceOnFail, start: true),
            setting("autoNextOnStall", \.autoNextOnStall, start: true),
            setting("stallSeconds", \.stallSeconds, start: 15) { (1...600).contains($0) },
            setting("startInLandscape", \.startInLandscape, start: true),
            setting("defaultAspect", \.defaultAspect, start: "fit"),
            setting("finishedPercent", \.finishedPercent, start: 92) { (70...98).contains($0) },
            // Subtitles
            setting("subtitleScale", \.subtitleScale, start: 1) { (0.6...2).contains($0) },
            setting("subtitleBackground", \.subtitleBackground, start: false),
            setting("subtitleColor", \.subtitleColor, start: "white"),
            setting("subtitleBold", \.subtitleBold, start: false),
            setting("subtitlePosition", \.subtitlePosition, start: 100) { (0...150).contains($0) },
            setting("subtitleOutline", \.subtitleOutline, start: 3) { (0...20).contains($0) },
            setting("subtitleAssOverride", \.subtitleAssOverride, start: "scale") { ["no", "scale", "force"].contains($0) },
            setting("secondSubtitleLanguage", \.secondSubtitleLanguage, start: ""),
            setting("preferSDH", \.preferSDH, start: false),
            setting("hideSDH", \.hideSDH, start: false),
            setting("sublingEnabled", \.sublingEnabled, start: false),
            // Home
            home("classicHome", \.classicHome, start: false),
            home("showStreamingRails", \.showStreamingRails, start: true),
            home("region", \.region, start: device.region.map(\.identifier).flatMap { HomeRailsStore.regions.contains($0) ? $0 : nil } ?? "US") { $0.count == 2 },
            home("animeGenres", \.animeGenres, start: []) { $0.count <= 100 },
            home("showContinueReading", \.showContinueReading, start: true),
            home("showNewEpisodes", \.showNewEpisodes, start: false),
            line("enabledServices", start: StreamingService.usual.sorted(), read: { rails.enabledServices.sorted() }, write: { rails.enabledServices = Set($0) }),
            line("homeLayout", start: HomeRailsStore.Layout(), read: { shared(rails.layout) }, write: { rails.layout = joined($0, rails.layout) }),
            line("menu", start: MenuStore.Layout(), read: { MenuStore.shared.layout }, write: { MenuStore.shared.layout = $0 }, fits: \.isSensible),
            line("reduceMotion", start: false, read: { ProfileSpace.current.defaults.bool(forKey: "reduceMotion") },
                 write: { ProfileSpace.current.defaults.set($0, forKey: "reduceMotion") }),
            // Manga
            line("usesMangaDex", start: true, read: { MangaStore.shared.usesMangaDex }, write: { MangaStore.shared.usesMangaDex = $0 }),
            .one("set|ios|mangaReader", start: reader(MangaReaderPrefs()), read: { reader(MangaStore.shared.prefs) }, write: { value in
                let wanted = value.isNull ? reader(MangaReaderPrefs()) : value
                guard let wanted = wanted.object, let held = LinkValue(MangaStore.shared.prefs)?.object,
                      let prefs = LinkValue.object(held.merging(wanted.filter { !readerOwn.contains($0.key) }) { $1 }).decoded(MangaReaderPrefs.self), prefs != MangaStore.shared.prefs else { return }
                MangaStore.shared.prefs = prefs
            }),
        ]
    }

    private static func line<V: Codable & Equatable>(_ name: String, start: V, read: @escaping () -> V, write: @escaping (V) -> Void,
                                                     fits: @escaping (V) -> Bool = { _ in true }) -> LinkLine {
        .one("set|ios|" + name, start: LinkValue(start) ?? .null, read: { LinkValue(read()) }, write: { value in
            guard let new = value.isNull ? start : value.decoded(V.self), fits(new), new != read() else { return }
            write(new)
        })
    }
    private static func setting<V: Codable & Equatable>(_ name: String, _ path: ReferenceWritableKeyPath<AppSettings, V>, start: V, fits: @escaping (V) -> Bool = { _ in true }) -> LinkLine {
        line(name, start: start, read: { AppSettings.shared[keyPath: path] }, write: { AppSettings.shared[keyPath: path] = $0 }, fits: fits)
    }
    private static func heardLanguages(_ new: [String]?) { if AppSettings.shared.chosenLanguages != new { AppSettings.shared.chosenLanguages = new } }
    private static var rails: HomeRailsStore { .shared }
    private static func home<V: Codable & Equatable>(_ name: String, _ path: ReferenceWritableKeyPath<HomeRailsStore, V>, start: V, fits: @escaping (V) -> Bool = { _ in true }) -> LinkLine {
        line(name, start: start, read: { rails[keyPath: path] }, write: { rails[keyPath: path] = $0 }, fits: fits)
    }

    /// The link carries the first four itself; what is kept on the phone is the phone's own choice.
    private static let readerOwn: Set<String> = ["rtl", "autoNextChapter", "language", "dataSaver", "keepSaved", "deleteRead"]
    private static func reader(_ prefs: MangaReaderPrefs) -> LinkValue { .object((LinkValue(prefs)?.object ?? [:]).filter { !readerOwn.contains($0.key) }) }

    /// How Home is arranged, without the rows of addons: their names hold the addon's address, and that can hold a key.
    private static func shared(_ layout: HomeRailsStore.Layout) -> HomeRailsStore.Layout {
        .init(order: layout.order.filter(CloudRows.isShared), hidden: layout.hidden.filter(CloudRows.isShared), names: layout.names.filter { CloudRows.isShared($0.key) },
              ranked: layout.ranked.filter(CloudRows.isShared), plain: layout.plain.filter(CloudRows.isShared))
    }
    private static func joined(_ new: HomeRailsStore.Layout, _ held: HomeRailsStore.Layout) -> HomeRailsStore.Layout {
        .init(order: CloudRows.joined(new.order, held.order), hidden: CloudRows.joined(new.hidden, held.hidden), names: CloudRows.joined(new.names, held.names),
              ranked: CloudRows.joined(new.ranked, held.ranked), plain: CloudRows.joined(new.plain, held.plain))
    }
}
